// What macOS itself says about a running app, for scripts/smoke/agentStart.mjs. Needs no permission, and is in no build.
//   appstate <pid>  →  {"front":123,"policy":0,"windows":1}
// policy 0: in the Dock, 1: not in the Dock. windows: ordinary windows on screen.
import AppKit

let pid = Int32(CommandLine.arguments.dropFirst().first ?? "") ?? 0
let listed = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let windows = listed.filter { $0[kCGWindowOwnerPID as String] as? Int32 == pid && $0[kCGWindowLayer as String] as? Int == 0 }
let app = NSRunningApplication(processIdentifier: pid)
print("{\"front\":\(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0),\"policy\":\(app?.activationPolicy.rawValue ?? -1),\"windows\":\(windows.count)}")
