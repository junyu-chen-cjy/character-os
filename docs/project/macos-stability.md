# Character OS macOS stability

## Electron diagnostic reports, November 29, 2026

The local user DiagnosticReports directory contained 26 matching Electron main-process aborts from 14:32:31 through 14:42:22 (UTC+08:00). They cluster around three full Node test runs. The reports name the bundle `com.github.Electron` and redact the home path. Their Electron Mach-O UUID matches `node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`. Sample report `Electron-2026-11-29-143519.ips` names `node` PID 40491 as the parent, ChatGPT as the responsible process, and PID 40511 as the crashing process. It executed for less than a second.

The exception is `EXC_CRASH (SIGABRT)` on thread 0, `com.apple.main-thread`. The backtrace reaches `HIServices ___RegisterApplication_block_invoke` from `NSApplication sharedApplication` during Electron startup. The failures occur before the fixtures run their application logic. Full-suite failures in the native Electron fixtures, including accessory motion, coincide with the reports. The sandboxed runner lacked usable GUI registration. No report in this batch identifies `ai.junyuchen.characteros`, a telemetry reader, a Koffi call, or an instance-lock failure.

The November 28 19:44 Electron report is separate. It shows `WorkerThread` aborting in `napi_fatal_error → Koffi DecodeNormalArray → PopOutArguments`. Commit `a656060d` replaced hard AX Worker termination on deadline with cooperative cancellation to protect in-flight native output arguments. No matching Koffi stack occurred in the November 29 test bursts. The earlier Electron Helper reports have different stacks and are outside this burst.

Local `npm test` leaves macOS GUI fixtures to an explicit `npm run test:mac-gui` from a logged-in desktop terminal. The GUI lane runs serially and its fixtures use isolated profiles. CI retains its native coverage. The deployment process matcher recognizes the installed app and the repository's regular development entry so a GUI fixture cannot be mistaken for a competing Character OS process.
