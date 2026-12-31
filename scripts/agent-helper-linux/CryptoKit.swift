// Stands in for CryptoKit on Linux, for tests only (README.md): the few parts the helper uses, over OpenSSL.

import COpenSSL
import Foundation

public enum SymmetricKeySize { case bits256 }

public struct SymmetricKey {
    let bytes: Data

    public init(data: Data) { bytes = data }

    public init(size: SymmetricKeySize) {
        var random = SystemRandomNumberGenerator()
        bytes = Data((0..<32).map { _ in UInt8.random(in: 0...255, using: &random) })
    }

    public func withUnsafeBytes<R>(_ body: (UnsafeRawBufferPointer) throws -> R) rethrows -> R { return try bytes.withUnsafeBytes(body) }
}

public struct SHA256 {}

public struct HMAC<Hash> {
    private let key: [UInt8]
    private var message: [UInt8] = []

    public init(key: SymmetricKey) { self.key = [UInt8](key.bytes) }

    public mutating func update(data: Data) { message += data }

    public func finalize() -> [UInt8] {
        var out = [UInt8](repeating: 0, count: 32)
        var length: UInt32 = 0
        COpenSSL.HMAC(EVP_sha256(), key, Int32(key.count), message, message.count, &out, &length)
        return out
    }
}

public struct NotAuthentic: Error {}

public enum AES {
    public enum GCM {
        public struct Nonce {
            let bytes: [UInt8]
            public init(data: Data) throws { bytes = [UInt8](data) }
        }

        public struct SealedBox {
            public let nonce: Nonce
            public let ciphertext: Data
            public let tag: Data

            public init(nonce: Nonce, ciphertext: Data, tag: Data) throws {
                self.nonce = nonce
                self.ciphertext = Data(ciphertext)
                self.tag = Data(tag)
            }
        }

        public static func seal(_ plain: Data, using key: SymmetricKey, nonce: Nonce) throws -> SealedBox {
            let context = EVP_CIPHER_CTX_new()
            defer { EVP_CIPHER_CTX_free(context) }
            let input = [UInt8](plain)
            var out = [UInt8](repeating: 0, count: input.count + 16)
            var tag = [UInt8](repeating: 0, count: 16)
            var length: Int32 = 0
            var rest: Int32 = 0
            EVP_EncryptInit_ex(context, EVP_aes_256_gcm(), nil, [UInt8](key.bytes), nonce.bytes)
            EVP_EncryptUpdate(context, &out, &length, input, Int32(input.count))
            EVP_EncryptFinal_ex(context, &tag, &rest)
            EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_AEAD_GET_TAG, 16, &tag)
            return try SealedBox(nonce: nonce, ciphertext: Data(out.prefix(Int(length))), tag: Data(tag))
        }

        public static func open(_ box: SealedBox, using key: SymmetricKey) throws -> Data {
            let context = EVP_CIPHER_CTX_new()
            defer { EVP_CIPHER_CTX_free(context) }
            let input = [UInt8](box.ciphertext)
            var out = [UInt8](repeating: 0, count: input.count + 16)
            var tag = [UInt8](box.tag)
            var last = [UInt8](repeating: 0, count: 16)
            var length: Int32 = 0
            var rest: Int32 = 0
            EVP_DecryptInit_ex(context, EVP_aes_256_gcm(), nil, [UInt8](key.bytes), box.nonce.bytes)
            EVP_DecryptUpdate(context, &out, &length, input, Int32(input.count))
            EVP_CIPHER_CTX_ctrl(context, EVP_CTRL_AEAD_SET_TAG, 16, &tag)
            guard EVP_DecryptFinal_ex(context, &last, &rest) == 1 else { throw NotAuthentic() }
            return Data(out.prefix(Int(length)))
        }
    }
}
