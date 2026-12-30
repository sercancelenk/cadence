// Stands in for Darwin on Linux, for tests only (README.md).
@_exported import Glibc

public let SOCK_STREAM = Int32(Glibc.SOCK_STREAM.rawValue)
public let SHUT_RDWR = Int32(Glibc.SHUT_RDWR)

private func link(_ name: String, _ out: UnsafeMutablePointer<CChar>, _ size: Int) -> Int32 {
    let count = readlink(name, out, size - 1)
    if count > 0 { out[count] = 0 }
    return Int32(count)
}

public func _NSGetExecutablePath(_ out: UnsafeMutablePointer<CChar>, _ size: UnsafeMutablePointer<UInt32>) -> Int32 {
    return link("/proc/self/exe", out, Int(size.pointee)) > 0 ? 0 : -1
}

public func proc_pidpath(_ pid: Int32, _ out: UnsafeMutablePointer<CChar>, _ size: UInt32) -> Int32 {
    return link("/proc/\(pid)/exe", out, Int(size))
}
