// cadence-agent: the program an AI client starts to reach the running Cadence app.
//
//   cadence-agent mcp <client file>    carry MCP messages between stdin/stdout and the app
//   cadence-agent cli <client file> …  hand one `cadence` command to the app and print its answer
//   cadence-agent selftest             check the cryptography against fixed values
//
// It only carries bytes. It never opens Cadence's data, and it knows nothing about tools, lists or permissions:
// the app decides all of that. The wire protocol is described in ../protocol.cjs; keep the two in step.

import CryptoKit
import Darwin
import Foundation

let protocolVersion = 1
let nonceBytes = 32
let tagBytes = 16
let maxHandshakeFrame = 1024
let maxChunk = 64 * 1024
let maxFrame = maxChunk + tagBytes

struct AgentError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("cadence-agent: " + message + "\n").utf8))
    exit(1)
}

// MARK: - Cryptography

func hmac(_ key: Data, _ parts: [Data]) -> Data {
    var mac = HMAC<SHA256>(key: SymmetricKey(data: key))
    for part in parts { mac.update(data: part) }
    return Data(mac.finalize())
}

/// HKDF-SHA256 for a single 32-byte block.
func deriveKey(_ secret: Data, _ salt: Data, _ info: String) -> Data {
    return hmac(hmac(salt, [secret]), [Data(info.utf8), Data([1])])
}

struct Session {
    let serverProof: Data
    let clientProof: Data
    let toAppKey: Data
    let toHelperKey: Data

    init(secret: Data, clientId: String, helperNonce: Data, appNonce: Data) {
        let transcript = Data(clientId.utf8) + Data([0]) + helperNonce + appNonce
        let salt = helperNonce + appNonce
        serverProof = hmac(secret, [Data("cadence-agent/1 server proof".utf8), transcript])
        clientProof = hmac(secret, [Data("cadence-agent/1 client proof".utf8), transcript])
        toAppKey = deriveKey(secret, salt, "cadence-agent/1 helper to app")
        toHelperKey = deriveKey(secret, salt, "cadence-agent/1 app to helper")
    }
}

/// Seals or opens the frames of one direction, in order.
final class FrameCipher {
    private let key: SymmetricKey
    private var counter: UInt64 = 0

    init(key: Data) { self.key = SymmetricKey(data: key) }

    private func nextNonce() throws -> AES.GCM.Nonce {
        var bytes = Data(count: 4)
        for shift in stride(from: 56, through: 0, by: -8) {
            bytes.append(UInt8((counter >> UInt64(shift)) & 0xff))
        }
        counter += 1
        return try AES.GCM.Nonce(data: bytes)
    }

    func seal(_ plain: Data) throws -> Data {
        let box = try AES.GCM.seal(plain, using: key, nonce: try nextNonce())
        return box.ciphertext + box.tag
    }

    func open(_ sealed: Data) throws -> Data {
        guard sealed.count >= tagBytes else { throw AgentError("short frame") }
        let box = try AES.GCM.SealedBox(
            nonce: try nextNonce(),
            ciphertext: sealed.prefix(sealed.count - tagBytes),
            tag: sealed.suffix(tagBytes))
        return try AES.GCM.open(box, using: key)
    }
}

/// Compares two values without stopping at the first difference.
func sameBytes(_ a: Data, _ b: Data) -> Bool {
    guard a.count == b.count else { return false }
    var difference: UInt8 = 0
    for (x, y) in zip(a, b) { difference |= x ^ y }
    return difference == 0
}

// MARK: - Bytes in and out

func writeAll(_ fd: Int32, _ data: Data) throws {
    try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
        guard let base = raw.baseAddress else { return }
        var offset = 0
        while offset < raw.count {
            let written = Darwin.write(fd, base + offset, raw.count - offset)
            if written > 0 {
                offset += written
            } else if written < 0 && errno == EINTR {
                continue
            } else {
                throw AgentError("the connection closed")
            }
        }
    }
}

/// Whatever is available, up to `limit` bytes. Empty at the end of the stream.
func readSome(_ fd: Int32, _ limit: Int) throws -> Data {
    var buffer = [UInt8](repeating: 0, count: limit)
    while true {
        let count = Darwin.read(fd, &buffer, limit)
        if count >= 0 { return Data(buffer.prefix(count)) }
        if errno != EINTR { throw AgentError("the connection closed") }
    }
}

/// Exactly `length` bytes, or nil when the stream ends first.
func readExactly(_ fd: Int32, _ length: Int) throws -> Data? {
    var data = Data()
    while data.count < length {
        let part = try readSome(fd, length - data.count)
        if part.isEmpty { return nil }
        data.append(part)
    }
    return data
}

func readFrame(_ fd: Int32, limit: Int) throws -> Data? {
    guard let head = try readExactly(fd, 4) else { return nil }
    let length = head.reduce(0) { ($0 << 8) | Int($1) }
    guard length > 0 && length <= limit else { throw AgentError("unexpected data from the app") }
    return try readExactly(fd, length)
}

func writeFrame(_ fd: Int32, _ payload: Data) throws {
    let length = UInt32(payload.count)
    let head = Data([UInt8(length >> 24), UInt8((length >> 16) & 0xff), UInt8((length >> 8) & 0xff), UInt8(length & 0xff)])
    try writeAll(fd, head + payload)
}

// MARK: - Connection

struct ClientFile: Decodable {
    let v: Int
    let client: String
    let secret: String
    let socket: String
}

struct Hello: Encodable {
    let v: Int
    let client: String
    let nonce: String
}

struct Answer: Decodable {
    let v: Int
    let nonce: String
    let proof: String
}

struct Finish: Encodable {
    let proof: String
}

func connectSocket(_ path: String) throws -> Int32 {
    var address = sockaddr_un()
    let bytes = Array(path.utf8)
    let capacity = MemoryLayout.size(ofValue: address.sun_path)
    guard !bytes.isEmpty && bytes.count < capacity else { throw AgentError("the socket path is not usable") }
    address.sun_family = sa_family_t(AF_UNIX)
    address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    withUnsafeMutableBytes(of: &address.sun_path) { target in
        target.copyBytes(from: bytes)
    }
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw AgentError("no socket available") }
    let result = withUnsafePointer(to: &address) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { generic in
            Darwin.connect(fd, generic, socklen_t(MemoryLayout<sockaddr_un>.size))
        }
    }
    guard result == 0 else {
        close(fd)
        throw AgentError("Cadence is not running, or agent access is off. Open Cadence and try again.")
    }
    return fd
}

func openSession(_ clientFilePath: String) throws -> (fd: Int32, toApp: FrameCipher, toHelper: FrameCipher) {
    guard let contents = FileManager.default.contents(atPath: clientFilePath),
        let file = try? JSONDecoder().decode(ClientFile.self, from: contents),
        file.v == protocolVersion,
        let secret = Data(base64Encoded: file.secret), secret.count == 32
    else {
        throw AgentError("this client is not connected to Cadence. Connect it again in Cadence.")
    }

    let fd = try connectSocket(file.socket)
    let nonce = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
    let hello = Hello(v: protocolVersion, client: file.client, nonce: nonce.base64EncodedString())
    try writeFrame(fd, try JSONEncoder().encode(hello))

    guard let frame = try readFrame(fd, limit: maxHandshakeFrame),
        let answer = try? JSONDecoder().decode(Answer.self, from: frame),
        answer.v == protocolVersion,
        let appNonce = Data(base64Encoded: answer.nonce), appNonce.count == nonceBytes,
        let proof = Data(base64Encoded: answer.proof)
    else {
        throw AgentError("Cadence refused this client. Connect it again in Cadence.")
    }
    let session = Session(secret: secret, clientId: file.client, helperNonce: nonce, appNonce: appNonce)
    guard sameBytes(proof, session.serverProof) else {
        throw AgentError("the program that answered is not Cadence")
    }
    try writeFrame(fd, try JSONEncoder().encode(Finish(proof: session.clientProof.base64EncodedString())))
    return (fd, FrameCipher(key: session.toAppKey), FrameCipher(key: session.toHelperKey))
}

func runMcp(_ clientFilePath: String) throws {
    let link = try openSession(clientFilePath)

    // App to client, on its own thread. It ends the program when the app closes the connection.
    Thread.detachNewThread {
        do {
            while let frame = try readFrame(link.fd, limit: maxFrame) {
                try writeAll(STDOUT_FILENO, try link.toHelper.open(frame))
            }
            exit(0)
        } catch {
            fail((error as? AgentError)?.message ?? "the connection failed")
        }
    }

    // Client to app. The client closes stdin when it is done.
    while true {
        let chunk = try readSome(STDIN_FILENO, maxChunk)
        if chunk.isEmpty { break }
        try writeFrame(link.fd, try link.toApp.seal(chunk))
    }
    exit(0)
}

// MARK: - One command

struct Command: Encodable {
    let v: Int
    let args: [String]
    let session: String?
    let terminal: Bool
}

struct CommandResult: Decodable {
    let exit: Int32
    let out: String
    let err: String
}

/// One line of JSON to the app, one back (../cli.cjs). The app parses the command and formats the answer.
func runCli(_ clientFilePath: String, _ words: [String]) throws -> Never {
    let link = try openSession(clientFilePath)
    let command = Command(
        v: 1,
        args: words,
        session: ProcessInfo.processInfo.environment["CADENCE_SESSION"],
        terminal: isatty(STDOUT_FILENO) == 1)
    let line = try JSONEncoder().encode(command) + Data([0x0a])
    var offset = 0
    while offset < line.count {
        let part = Data(line.dropFirst(offset).prefix(maxChunk))
        try writeFrame(link.fd, try link.toApp.seal(part))
        offset += part.count
    }

    var answer = Data()
    while answer.last != 0x0a {
        guard let frame = try readFrame(link.fd, limit: maxFrame) else {
            throw AgentError("Cadence closed the connection without an answer.")
        }
        answer.append(try link.toHelper.open(frame))
    }
    guard let result = try? JSONDecoder().decode(CommandResult.self, from: answer) else {
        throw AgentError("unexpected data from the app")
    }
    try writeAll(STDERR_FILENO, Data(result.err.utf8))
    try writeAll(STDOUT_FILENO, Data(result.out.utf8))
    exit(result.exit)
}

// MARK: - Self test

func hex(_ data: Data) -> String {
    return data.map { String(format: "%02x", $0) }.joined()
}

/// The same fixed values as `VECTOR` in ../protocol.cjs; protocol.test.ts holds the expected results.
func selfTest() throws {
    let session = Session(
        secret: Data(repeating: 0x11, count: 32),
        clientId: "claude-code",
        helperNonce: Data(repeating: 0x22, count: 32),
        appNonce: Data(repeating: 0x33, count: 32))
    let cipher = FrameCipher(key: session.toAppKey)
    let first = try cipher.seal(Data("cadence".utf8))
    let second = try cipher.seal(Data("cadence".utf8))
    let checks: [(String, String, String)] = [
        ("server proof", hex(session.serverProof), "8b2f8ce018cc9ca358bb48bff58b802b4234d5fc2965256e2e6df1c35d8b9919"),
        ("client proof", hex(session.clientProof), "50ba67d89d19f9bb50eb47fdef1adefe2e9daa1e94facc40d86c80c9a38d825c"),
        ("key to app", hex(session.toAppKey), "4fb22b7d9339b232413b21a46960e900e8cee3ab6258c8174e7c4b4e7f4c06b8"),
        ("key to helper", hex(session.toHelperKey), "1a7aa2dd22f3009d1d2f6d28fc451fa00ea0d4528211aa1022c51facd43f1da1"),
        ("first frame", hex(first), "768a88d8ab1a4418f6e104a97f7da0a62e8dd896fa7448"),
        ("second frame", hex(second), "c61964364e570980395c20a67d1304af4825af0203a6b4"),
    ]
    for (name, actual, expected) in checks where actual != expected {
        throw AgentError("self test failed: " + name)
    }
    let opener = FrameCipher(key: session.toAppKey)
    guard try opener.open(first) == Data("cadence".utf8), try opener.open(second) == Data("cadence".utf8) else {
        throw AgentError("self test failed: opening a frame")
    }
    print("cadence-agent: self test passed")
}

// A closed pipe is reported by write(), not by ending the program.
signal(SIGPIPE, SIG_IGN)

let arguments = CommandLine.arguments
do {
    if arguments.count == 2 && arguments[1] == "selftest" {
        try selfTest()
    } else if arguments.count == 3 && arguments[1] == "mcp" {
        try runMcp(arguments[2])
    } else if arguments.count >= 3 && arguments[1] == "cli" {
        try runCli(arguments[2], Array(arguments.dropFirst(3)))
    } else {
        fail("usage: cadence-agent mcp <client file> | cli <client file> [command]")
    }
} catch {
    fail((error as? AgentError)?.message ?? "unexpected error")
}
