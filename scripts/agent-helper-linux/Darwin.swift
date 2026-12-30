// Stands in for Darwin on Linux, for tests only (README.md).
@_exported import Glibc

public let SOCK_STREAM = Int32(Glibc.SOCK_STREAM.rawValue)
public let SHUT_RDWR = Int32(Glibc.SHUT_RDWR)
