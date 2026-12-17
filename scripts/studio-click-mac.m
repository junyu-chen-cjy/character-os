// Loaded only by the isolated Electron acceptance process. Never post global events.
#import <Cocoa/Cocoa.h>

int clickStudio(double x, double y, int width, int height) {
  NSWindow *window = NSApp.keyWindow;
  NSView *content = window.contentView;
  if (!window || ![NSThread isMainThread] || !window.visible) return 0;
  NSRect bounds = content.bounds;
  if (fabs(bounds.size.width-width)>1 || fabs(bounds.size.height-height)>1) return 0;
  NSPoint p = NSMakePoint(x, content.isFlipped ? y : bounds.size.height - y);
  if (!NSPointInRect(p, bounds)) return 0;
  NSPoint location = [content convertPoint:p toView:nil];
  NSEventType types[] = {NSEventTypeMouseMoved, NSEventTypeLeftMouseDown, NSEventTypeLeftMouseUp};
  for (int i=0; i<3; ++i) {
    NSEvent *event = [NSEvent mouseEventWithType:types[i] location:location modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber
      context:nil eventNumber:0 clickCount:i ? 1 : 0 pressure:i==1 ? 1 : 0];
    [NSApp postEvent:event atStart:NO];
  }
  return 1;
}
