import AppKit
import Foundation

final class Fixture: NSObject, NSApplicationDelegate, NSTextFieldDelegate {
    let output = URL(fileURLWithPath: CommandLine.arguments[1])
    let label = NSTextField(labelWithString: "Fixture count: 0")
    let input = NSTextField(string: "")
    var count = 0
    var window: NSWindow!

    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 235),
                          styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Character OS Computer Use Fixture"
        window.center()
        let button = NSButton(title: "Increment fixture", target: self, action: #selector(increment))
        button.frame = NSRect(x: 25, y: 135, width: 180, height: 30)
        label.frame = NSRect(x: 25, y: 99, width: 320, height: 24)
        input.frame = NSRect(x: 25, y: 54, width: 400, height: 25)
        input.placeholderString = "Fixture input"
        input.setAccessibilityLabel("Fixture input")
        input.delegate = self
        for view in [button, label, input] { window.contentView?.addSubview(view) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        record()
    }

    @objc func increment() {
        count += 1
        label.stringValue = "Fixture count: \(count)"
        record()
    }

    func controlTextDidChange(_ notification: Notification) {
        record()
    }

    func record() {
        guard let data = try? JSONSerialization.data(withJSONObject: ["count": count, "text": input.stringValue]) else { return }
        try? data.write(to: output, options: .atomic)
    }
}

let application = NSApplication.shared
let fixture = Fixture()
application.setActivationPolicy(.regular)
application.delegate = fixture
application.run()
