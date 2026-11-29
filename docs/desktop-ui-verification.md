# Desktop UI verification

## Commands

```sh
npm run lint
npx tsc --noEmit
node --test tests/*.test.mjs
npm run test:ui
```

`test:ui` requires a graphical desktop and builds first. Its Electron entrypoint uses a temporary user-data directory and a mock preload; it never imports the application’s real IPC handlers. All HTTP(S) requests are denied. Generated screenshots use synthetic employee/company names and attendance records and are saved in `.cache/ui-review/`.

## Automated checks

- Light and dark system themes at 960×640, 1100×760 and 1440×900. Six calendar rows fit with the task collapsed and no page-level horizontal overflow.
- A dense month with anomalies and both clock times visible; four-, five- and six-row calendars.
- Theme override remains independent of the system theme, survives reload, and detail visibility survives reload.
- Keyboard date movement, selection retention on refresh, detail separator keyboard sizing, and 125% zoom at 1440×900.
- Rapid month/date requests cannot replace the latest selection with stale responses. Failed refresh leaves old data visible with an explicit retry action.
- Preview produces no submissions; repeated entry does not create another task. Collapsing/reopening preserves the task. Changing the displayed month during execution does not change its month or redirect the view on completion.
- Incomplete analysis blocks confirmation. Unit tests also cover empty results, partial submission failure, transport failure, and session invalidation during analysis/execution.
- Unified preferences, invalid time settings, account preset editing, password confirmation, Cookie empty state, and focus return after closing preferences.
- Selected-date approvals: loading, multiple flows, empty results, independent retry, partial failures, malformed responses, rejected requests, stale response protection, and escaped names. Flow completion is not labeled approval success. Light/dark and minimum-window screenshots cover the section.
- Clock times are omitted when display flags forbid them.

## Manual platform checks still required

The automated Electron run and screenshot review were performed on macOS. Native Windows and Linux window controls, OS scaling, and the live remote login page still require checks on those platforms. The offline harness deliberately does not exercise a real account or submit attendance requests.

For platform release validation, check native minimize/maximize/resize, WebView keyboard input and login prefill, system theme switching, long identity/error text, dialog keyboard navigation, and task visibility at the minimum window size. Existing credentials and saved check-in times should remain intact.
