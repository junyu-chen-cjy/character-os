# Chat Studio development checks

Run these commands from the repository root.

```sh
node --test test/chat-studio.test.js test/phase-a-window-quota.test.js
node test/dev/chat-studio/smoke.cjs
```

The smoke check starts Mock SSE on a free loopback port and stops it on exit. It exercises the production chat provider and tool loop with stub tools. It does not use a key or write chat data.

For interactive checks, run `node test/dev/chat-studio/mock-openai-sse.js` and use the printed localhost URL in an isolated development profile. The mock advertises `gpt-5.2` and `gpt-5.2-mini`. Leave the API key blank. With tools enabled it requests a quota read and streams a response with math, code and a table. Include `[CONFIRM-DEMO]` to exercise a project-creation confirmation. Cancel that confirmation during the UI walkthrough. Stop the server with Ctrl+C.

On macOS, compile the Swift UI Driver to a temporary path and call `list` to inspect window bounds before issuing input commands.

```sh
swiftc -module-cache-path /tmp/character-studio-swift-cache test/dev/chat-studio/ui-driver.swift -o /tmp/character-studio-ui-driver
/tmp/character-studio-ui-driver list
```

The Swift driver accepts `click X Y`, `scroll X Y DELTA`, `key KEYCODE`, `paste TEXT` and `resize PID X Y WIDTH HEIGHT`. Paste uses the system clipboard and preserves its previous plain-text value. The Python driver uses PyObjC Quartz and also supports `capture WINDOW_ID OUTPUT_PATH`. macOS Accessibility permission is needed for input, and Screen Recording permission is needed for capture. Use synthetic text and a dedicated desktop session when posting input.

The packaging allowlist excludes these development tools and the compiled driver.

### macOS Computer Use fixture

`computer-use-fixture.swift` creates an isolated AppKit window with a counter and text field.
Compile it inside a temporary app bundle with identifier `ai.junyuchen.characteros.fixture` and set its executable to the compiled fixture. Launch that bundle with `open -n -a <fixture-app> --args <temporary-directory>/fixture.json`. The fixture uses this file for synthetic state assertions.

Run `ELECTRON_RUN_AS_NODE=1 "/Applications/Character OS.app/Contents/MacOS/Character OS" test/dev/chat-studio/computer-use-smoke.cjs <temporary-directory>` from the repo. The signed executable needs the existing Accessibility permission. The screenshot case additionally needs Screen Recording. The test checks the actual target window and uses the production ChatService and native worker against a local scripted SSE endpoint. The Node entry uses `sips` to check the captured JPEG dimensions. The optional `actions` argument runs only the approved action case. Restart the fixture before another run so the counter starts at zero.
