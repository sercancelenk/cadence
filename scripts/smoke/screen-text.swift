// What a user would see, for scripts/smoke-desktop.mjs. Is in no build.
//   screen-text <png>                 the words in a picture of the screen
//   screen-text click <png> <words>   clicks on them (the picture shows the whole main screen)
//   screen-text red <png> <words>     how many red points lie right under them: the line of the spelling check
import AppKit
import Vision

let words = Array(CommandLine.arguments.dropFirst())
let find = words.count == 3
guard let path = find ? words[1] : words.first, let image = NSImage(contentsOfFile: path),
      let picture = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(1) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: picture).perform([request])
let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first }
if !find {
    for line in lines { print(line.string) }
    exit(0)
}
// The last one: the text of a note is further right and further down than its title in the list.
guard let (line, range) = lines.compactMap({ l in l.string.range(of: words[2]).map { (l, $0) } }).last,
      let box = try line.boundingBox(for: range)?.boundingBox else { print("not found"); exit(2) }
if words[0] == "click" {
    let screen = CGDisplayBounds(CGMainDisplayID())
    let at = CGPoint(x: box.midX * screen.width, y: (1 - box.midY) * screen.height)
    for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
        CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(60_000)
    }
    exit(0)
}
let bitmap = NSBitmapImageRep(cgImage: picture)
let (width, height) = (Double(picture.width), Double(picture.height))
let bottom = (1 - box.minY) * height
var red = 0
for y in Int(bottom - box.height * height * 0.25)..<min(Int(bottom + box.height * height * 0.5), picture.height) {
    for x in Int(box.minX * width)..<Int(box.maxX * width) {
        guard let c = bitmap.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
        if c.redComponent > 0.75 && c.greenComponent < 0.5 && c.blueComponent < 0.5 { red += 1 }
    }
}
print(red)
