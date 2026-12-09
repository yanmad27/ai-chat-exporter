// Optional, macOS only: regenerate assets/icons/icon-{16,32,48,128}.png from the SVG sources.
// Uses only the system Swift toolchain + AppKit (no project dependency):
//   swift scripts/make-icons.swift
// A transparent RGBA bitmap of the exact pixel size is created and the SVG is drawn into it.
import AppKit

let fm = FileManager.default
let root = URL(fileURLWithPath: fm.currentDirectoryPath)
for size in [16, 32, 48, 128] {
    var src = root.appendingPathComponent("assets/icon.svg")
    let small = root.appendingPathComponent("assets/icon-16.svg")
    if size == 16 && fm.fileExists(atPath: small.path) { src = small }
    guard let img = NSImage(contentsOf: src) else { fatalError("cannot load \(src.path)") }
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = NSSize(width: size, height: size)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGraphicsContext.current?.imageInterpolation = .high
    // Chrome Web Store guidance: the 128 icon is 96px art centred with 16px transparent padding.
    let pad = size == 128 ? 16 : 0
    img.draw(in: NSRect(x: pad, y: pad, width: size - 2 * pad, height: size - 2 * pad))
    NSGraphicsContext.restoreGraphicsState()
    let out = root.appendingPathComponent("assets/icons/icon-\(size).png")
    try! rep.representation(using: .png, properties: [:])!.write(to: out)
    print("wrote \(out.path)")
}
