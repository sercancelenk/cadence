// What macOS itself says about a running app, for scripts/smoke/agentStart.mjs. Needs no permission, and is in no build.
//   appstate <pid>          →  {"front":123,"name":"Finder","policy":0,"windows":1}
//   appstate watch <secs>   →  one line for each app that comes to the front: seconds, pid, name
// policy 0: in the Dock, 1: not in the Dock. windows: ordinary windows on screen.
import AppKit

let words = Array(CommandLine.arguments.dropFirst())
if words.first == "watch" {
    let start = Date()
    var last: pid_t = -1
    while Date().timeIntervalSince(start) < Double(words.last ?? "") ?? 5 {
        // The workspace learns of a change through the run loop.
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.05))
        let front = NSWorkspace.shared.frontmostApplication
        if let front = front, front.processIdentifier != last {
            last = front.processIdentifier
            print(String(format: "%.2f", Date().timeIntervalSince(start)), last, front.localizedName ?? "?")
        }
    }
    exit(0)
}
let pid = Int32(words.first ?? "") ?? 0
let listed = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let windows = listed.filter { $0[kCGWindowOwnerPID as String] as? Int32 == pid && $0[kCGWindowLayer as String] as? Int == 0 }
let app = NSRunningApplication(processIdentifier: pid)
let front = NSWorkspace.shared.frontmostApplication
print("{\"front\":\(front?.processIdentifier ?? 0),\"name\":\"\(front?.localizedName ?? "")\",\"policy\":\(app?.activationPolicy.rawValue ?? -1),\"windows\":\(windows.count)}")
