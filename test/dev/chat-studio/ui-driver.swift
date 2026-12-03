import Foundation
import CoreGraphics
import AppKit
import ApplicationServices

let args = Array(CommandLine.arguments.dropFirst())
let cmd = args.first ?? "list"

func listWindows() {
    guard let infoList = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] else {
        print("[]")
        return
    }
    var out: [[String: Any]] = []
    for w in infoList {
        let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""
        if owner.contains("Character OS") {
            out.append([
                "id": (w[kCGWindowNumber as String] as? Int) ?? 0,
                "pid": (w[kCGWindowOwnerPID as String] as? Int) ?? 0,
                "owner": owner,
                "name": (w[kCGWindowName as String] as? String) ?? "",
                "layer": (w[kCGWindowLayer as String] as? Int) ?? 0,
                "onScreen": (w[kCGWindowIsOnscreen as String] as? Bool) ?? false,
                "bounds": (w[kCGWindowBounds as String] as? [String: Any]) ?? [:]
            ])
        }
    }
    if let data = try? JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted]),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
}

func postClick(x: Double, y: Double, right: Bool, doubleClick: Bool) {
    let pt = CGPoint(x: x, y: y)
    if let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
        move.post(tap: .cghidEventTap)
    }
    usleep(35_000)
    if right {
        CGEvent(mouseEventSource: nil, mouseType: .rightMouseDown, mouseCursorPosition: pt, mouseButton: .right)?.post(tap: .cghidEventTap)
        usleep(35_000)
        CGEvent(mouseEventSource: nil, mouseType: .rightMouseUp, mouseCursorPosition: pt, mouseButton: .right)?.post(tap: .cghidEventTap)
        return
    }
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(35_000)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    if doubleClick {
        usleep(50_000)
        if let d2 = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left),
           let u2 = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left) {
            d2.setIntegerValueField(.mouseEventClickState, value: 2)
            u2.setIntegerValueField(.mouseEventClickState, value: 2)
            d2.post(tap: .cghidEventTap)
            usleep(35_000)
            u2.post(tap: .cghidEventTap)
        }
    }
}

func postScroll(x: Double, y: Double, dy: Int32) {
    let pt = CGPoint(x: x, y: y)
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(30_000)
    if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: dy, wheel2: 0, wheel3: 0) {
        ev.post(tap: .cghidEventTap)
    }
}

func postKey(code: CGKeyCode, cmd: Bool, shift: Bool, ctrl: Bool) {
    var flags: CGEventFlags = []
    if cmd { flags.insert(.maskCommand) }
    if shift { flags.insert(.maskShift) }
    if ctrl { flags.insert(.maskControl) }
    if let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
       let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) {
        down.flags = flags
        up.flags = flags
        down.post(tap: .cghidEventTap)
        usleep(35_000)
        up.post(tap: .cghidEventTap)
    }
}

func pasteText(_ text: String) {
    let pb = NSPasteboard.general
    let prev = pb.string(forType: .string)
    pb.clearContents()
    pb.setString(text, forType: .string)
    usleep(40_000)
    postKey(code: 9, cmd: true, shift: false, ctrl: false) // Cmd+V
    usleep(120_000)
    if let p = prev {
        pb.clearContents()
        pb.setString(p, forType: .string)
    }
}

func resizeStudioWindow(pid: pid_t, x: Double, y: Double, w: Double, h: Double) {
    let appRef = AXUIElementCreateApplication(pid)
    var winsRef: CFTypeRef?
    guard AXUIElementCopyAttributeValue(appRef, kAXWindowsAttribute as CFString, &winsRef) == .success,
          let wins = winsRef as? [AXUIElement] else {
        print("AX_NO_WINDOWS")
        return
    }
    for win in wins {
        var titleRef: CFTypeRef?
        AXUIElementCopyAttributeValue(win, kAXTitleAttribute as CFString, &titleRef)
        let title = (titleRef as? String) ?? ""
        if title.contains("工作室") || title.contains("Studio") {
            var pos = CGPoint(x: x, y: y)
            var sz = CGSize(width: w, height: h)
            if let posVal = AXValueCreate(.cgPoint, &pos) {
                AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, posVal)
            }
            if let szVal = AXValueCreate(.cgSize, &sz) {
                AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, szVal)
            }
            print("AX_RESIZED", title)
            return
        }
    }
    print("AX_NOT_FOUND")
}

let requiredArguments = ["click": 3, "scroll": 4, "key": 2, "paste": 2]
if let minimum = requiredArguments[cmd], args.count < minimum {
    fputs("Missing arguments for \(cmd)\n", stderr)
    exit(2)
}

switch cmd {
case "list":
    listWindows()
case "click":
    let x = Double(args[1]) ?? 0
    let y = Double(args[2]) ?? 0
    postClick(x: x, y: y, right: args.contains("--right"), doubleClick: args.contains("--double"))
case "scroll":
    let x = Double(args[1]) ?? 0
    let y = Double(args[2]) ?? 0
    let dy = Int32(args[3]) ?? 0
    postScroll(x: x, y: y, dy: dy)
case "key":
    let code = CGKeyCode(Int(args[1]) ?? 0)
    postKey(code: code, cmd: args.contains("--cmd"), shift: args.contains("--shift"), ctrl: args.contains("--ctrl"))
case "paste":
    pasteText(args[1])
case "resize":
    guard args.count == 6, let pid = pid_t(args[1]),
          let x = Double(args[2]), let y = Double(args[3]),
          let width = Double(args[4]), let height = Double(args[5]),
          pid > 0, [x, y, width, height].allSatisfy({ $0.isFinite }),
          width > 0, height > 0 else {
        fputs("Usage: ui-driver resize PID X Y WIDTH HEIGHT\n", stderr)
        exit(2)
    }
    resizeStudioWindow(pid: pid, x: x, y: y, w: width, h: height)
default:
    break
}
