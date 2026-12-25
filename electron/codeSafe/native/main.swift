// cadence-keysafe: keeps a small secret (the account recovery codes) on this Mac so that reading it back
// always takes Touch ID or the Mac password.
//
// How it holds: `seal` makes a private key inside the Secure Enclave whose access control is `.userPresence`
// ("biometry or passcode"). The secret is encrypted to that key's public half. `open` needs the private half,
// and the Secure Enclave uses it only after macOS itself has confirmed the person. No check in Cadence is
// involved, so a program that skips Cadence gets nothing without the same confirmation.
//
// What comes out of `seal` is useless on another Mac: only this Secure Enclave can use the key.
// Nothing here writes a file, and the secret travels over stdin/stdout, never as an argument.
import CryptoKit
import Foundation
import LocalAuthentication
import Security

struct SealRequest: Decodable { let secret: Data; let context: String }
struct Sealed: Codable { let key: Data; let epk: Data; let box: Data }
struct OpenRequest: Decodable { let key: Data; let epk: Data; let box: Data; let context: String; let reason: String }

enum Failure: Error { case unavailable, canceled, failed(String) }

func derive(_ shared: SharedSecret, epk: Data, recipient: Data, context: String) -> SymmetricKey {
  shared.hkdfDerivedSymmetricKey(
    using: SHA256.self, salt: epk + recipient, sharedInfo: Data(context.utf8), outputByteCount: 32)
}

/// Encrypts to `recipient`. Needs no private key, so it asks nobody anything.
func encrypt(_ secret: Data, to recipient: P256.KeyAgreement.PublicKey, context: String) throws -> (epk: Data, box: Data) {
  let ephemeral = P256.KeyAgreement.PrivateKey()
  let epk = ephemeral.publicKey.x963Representation
  let key = derive(
    try ephemeral.sharedSecretFromKeyAgreement(with: recipient),
    epk: epk, recipient: recipient.x963Representation, context: context)
  guard let box = try AES.GCM.seal(secret, using: key, authenticating: Data(context.utf8)).combined else {
    throw Failure.failed("could not encrypt")
  }
  return (epk, box)
}

func decrypt(
  epk: Data, box: Data, recipient: P256.KeyAgreement.PublicKey, context: String,
  agree: (P256.KeyAgreement.PublicKey) throws -> SharedSecret
) throws -> Data {
  let shared = try agree(P256.KeyAgreement.PublicKey(x963Representation: epk))
  let key = derive(shared, epk: epk, recipient: recipient.x963Representation, context: context)
  return try AES.GCM.open(AES.GCM.SealedBox(combined: box), using: key, authenticating: Data(context.utf8))
}

func seal(_ request: SealRequest) throws -> Sealed {
  guard SecureEnclave.isAvailable else { throw Failure.unavailable }
  var error: Unmanaged<CFError>?
  guard
    let access = SecAccessControlCreateWithFlags(
      nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], &error)
  else {
    throw Failure.failed(error.map { "\($0.takeRetainedValue())" } ?? "no access control")
  }
  let key = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access)
  let sealed = try encrypt(request.secret, to: key.publicKey, context: request.context)
  return Sealed(key: key.dataRepresentation, epk: sealed.epk, box: sealed.box)
}

func unseal(_ request: OpenRequest) throws -> Data {
  guard SecureEnclave.isAvailable else { throw Failure.unavailable }
  // A new context every time: an earlier confirmation is never reused.
  let presence = LAContext()
  presence.localizedReason = request.reason
  let key = try SecureEnclave.P256.KeyAgreement.PrivateKey(
    dataRepresentation: request.key, authenticationContext: presence)
  return try decrypt(epk: request.epk, box: request.box, recipient: key.publicKey, context: request.context) {
    try key.sharedSecretFromKeyAgreement(with: $0)  // macOS asks for Touch ID or the Mac password here.
  }
}

/// The encryption itself, with an ordinary key: runs on build machines that have no Secure Enclave.
func selfTest() throws {
  let key = P256.KeyAgreement.PrivateKey()
  let secret = Data("AAAA-BBBB".utf8)
  let sealed = try encrypt(secret, to: key.publicKey, context: "one")
  func reopen(_ context: String) throws -> Data {
    try decrypt(epk: sealed.epk, box: sealed.box, recipient: key.publicKey, context: context) {
      try key.sharedSecretFromKeyAgreement(with: $0)
    }
  }
  guard try reopen("one") == secret else { throw Failure.failed("self test: wrong plaintext") }
  if (try? reopen("two")) != nil { throw Failure.failed("self test: opened under another context") }
}

func isCancel(_ error: Error) -> Bool {
  var next: NSError? = error as NSError
  while let e = next {
    if e.domain == LAError.errorDomain,
      [LAError.userCancel, .systemCancel, .appCancel].map(\.rawValue).contains(e.code) { return true }
    next = e.userInfo[NSUnderlyingErrorKey] as? NSError
  }
  return false
}

func answer(_ fields: [String: Any]) {
  let data = (try? JSONSerialization.data(withJSONObject: fields)) ?? Data("{\"ok\":false}".utf8)
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func input<T: Decodable>(_ type: T.Type) throws -> T {
  try JSONDecoder().decode(type, from: FileHandle.standardInput.readDataToEndOfFile())
}

do {
  switch CommandLine.arguments.dropFirst().first {
  case "status":
    answer(["ok": true, "available": SecureEnclave.isAvailable])
  case "seal":
    let sealed = try seal(try input(SealRequest.self))
    answer([
      "ok": true, "key": sealed.key.base64EncodedString(), "epk": sealed.epk.base64EncodedString(),
      "box": sealed.box.base64EncodedString(),
    ])
  case "open":
    let secret = try unseal(try input(OpenRequest.self))
    answer(["ok": true, "secret": secret.base64EncodedString()])
  case "selftest":
    try selfTest()
    answer(["ok": true])
  default:
    throw Failure.failed("usage: cadence-keysafe status|seal|open|selftest")
  }
} catch Failure.unavailable {
  answer(["ok": false, "reason": "unavailable"])
  exit(1)
} catch {
  answer(["ok": false, "reason": isCancel(error) ? "canceled" : "failed", "error": "\(error)"])
  exit(1)
}
