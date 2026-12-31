// Prints the words in a picture of the screen, for scripts/smoke-desktop.mjs. Is in no build.
import AppKit
import Vision

guard let path = CommandLine.arguments.dropFirst().first, let image = NSImage(contentsOfFile: path),
      let picture = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(1) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
try VNImageRequestHandler(cgImage: picture).perform([request])
for line in request.results ?? [] { print(line.topCandidates(1).first?.string ?? "") }
