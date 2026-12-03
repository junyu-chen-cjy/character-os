#!/usr/bin/env python3
import sys
import json
import time
import subprocess
import Quartz

def list_character_windows():
    wins = Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionAll, Quartz.kCGNullWindowID)
    out = []
    for w in wins:
        owner = w.get("kCGWindowOwnerName", "")
        if "Character OS" in owner or "Electron" in owner:
            out.append({
                "id": w.get("kCGWindowNumber"),
                "pid": w.get("kCGWindowOwnerPID"),
                "owner": owner,
                "name": w.get("kCGWindowName", ""),
                "layer": w.get("kCGWindowLayer"),
                "onScreen": bool(w.get("kCGWindowIsOnscreen", False)),
                "alpha": w.get("kCGWindowAlpha", 1.0),
                "bounds": w.get("kCGWindowBounds", {}),
            })
    return out

def click(x, y, right=False, double=False):
    pt = Quartz.CGPointMake(float(x), float(y))
    if right:
        down = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventRightMouseDown, pt, Quartz.kCGMouseButtonRight)
        up = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventRightMouseUp, pt, Quartz.kCGMouseButtonRight)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, down)
        time.sleep(0.04)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, up)
        return
    move = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventMouseMoved, pt, Quartz.kCGMouseButtonLeft)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, move)
    time.sleep(0.04)
    down = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventLeftMouseDown, pt, Quartz.kCGMouseButtonLeft)
    up = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventLeftMouseUp, pt, Quartz.kCGMouseButtonLeft)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, down)
    time.sleep(0.04)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, up)
    if double:
        time.sleep(0.06)
        down2 = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventLeftMouseDown, pt, Quartz.kCGMouseButtonLeft)
        Quartz.CGEventSetIntegerValueField(down2, Quartz.kCGMouseEventClickState, 2)
        up2 = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventLeftMouseUp, pt, Quartz.kCGMouseButtonLeft)
        Quartz.CGEventSetIntegerValueField(up2, Quartz.kCGMouseEventClickState, 2)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, down2)
        time.sleep(0.04)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, up2)

def scroll(x, y, dy):
    pt = Quartz.CGPointMake(float(x), float(y))
    move = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventMouseMoved, pt, Quartz.kCGMouseButtonLeft)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, move)
    time.sleep(0.03)
    ev = Quartz.CGEventCreateScrollWheelEvent(None, Quartz.kCGScrollEventUnitPixel, 1, int(dy))
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)

def key_combo(keycode, cmd=False, shift=False, ctrl=False):
    flags = 0
    if cmd:
        flags |= Quartz.kCGEventFlagMaskCommand
    if shift:
        flags |= Quartz.kCGEventFlagMaskShift
    if ctrl:
        flags |= Quartz.kCGEventFlagMaskControl
    down = Quartz.CGEventCreateKeyboardEvent(None, int(keycode), True)
    up = Quartz.CGEventCreateKeyboardEvent(None, int(keycode), False)
    Quartz.CGEventSetFlags(down, flags)
    Quartz.CGEventSetFlags(up, flags)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, down)
    time.sleep(0.04)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, up)

def capture_window(wid, out_path):
    subprocess.run(["screencapture", "-x", "-o", "-l", str(wid), out_path], check=True)

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    if cmd == "list":
        print(json.dumps(list_character_windows(), ensure_ascii=False, indent=2))
    elif cmd == "click":
        click(float(sys.argv[2]), float(sys.argv[3]), right=("--right" in sys.argv), double=("--double" in sys.argv))
    elif cmd == "scroll":
        scroll(float(sys.argv[2]), float(sys.argv[3]), int(sys.argv[4]))
    elif cmd == "key":
        key_combo(int(sys.argv[2]), cmd=("--cmd" in sys.argv), shift=("--shift" in sys.argv), ctrl=("--ctrl" in sys.argv))
    elif cmd == "capture":
        capture_window(int(sys.argv[2]), sys.argv[3])
