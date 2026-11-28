// Rasterises an SVG to a transparent PNG with WebKit (faithful rendering).
// Usage: swift scripts/render-svg.swift <in.svg> <out.png> <pixels>
import AppKit
import WebKit

let a = CommandLine.arguments
let svg = try! String(contentsOfFile: a[1], encoding: .utf8)
let out = a[2]
let px = CGFloat(Double(a[3])!)
let scale = NSScreen.main?.backingScaleFactor ?? 2
let pt = px / scale

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

class D: NSObject, WKNavigationDelegate {
  func webView(_ wv: WKWebView, didFinish _: WKNavigation!) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
      let cfg = WKSnapshotConfiguration()
      cfg.snapshotWidth = NSNumber(value: Double(pt))
      wv.takeSnapshot(with: cfg) { img, _ in
        guard let img else { exit(1) }
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(px), pixelsHigh: Int(px), bitsPerSample: 8,
                                   samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                   bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        img.draw(in: NSRect(x: 0, y: 0, width: px, height: px))
        NSGraphicsContext.restoreGraphicsState()
        try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
        exit(0)
      }
    }
  }
}
let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: pt, height: pt), styleMask: [.borderless], backing: .buffered, defer: false)
let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: pt, height: pt))
wv.setValue(false, forKey: "drawsBackground")
let d = D(); wv.navigationDelegate = d
win.contentView!.addSubview(wv)
let html = "<html><body style='margin:0;background:transparent'>" +
  svg.replacingOccurrences(of: "width=\"1024\" height=\"1024\"", with: "width=\"\(Int(pt))\" height=\"\(Int(pt))\"") +
  "</body></html>"
wv.loadHTMLString(html, baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 15) { exit(2) }
app.run()
