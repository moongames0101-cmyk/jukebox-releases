# The island as a full taskbar

Asked for on 2026-12-17: "Make it so it fully works as a task bar too", then "Just build it i wanna
do everything my task bar can do".

## What it does now

- **Window previews.** Hovering an open app in the dock shows a picture of each of its windows
  under the apps row (Electron's window capture, matched to windows by handle in the main process;
  the page only gets each window's number in the app). Click one to go to it, × to close it.
- **Right-click menu.** New window (or Open), Pin to the island / Unpin, Close window or Close all
  N windows. Shown as a row of choices under the apps, since the island clips anything outside it.
- **Your own pins.** Windows' pins are the starting point; the first pin, unpin or move saves the
  list to `dock.json` in Gel's desktop data folder. Pinned apps can be dragged into a new order.
  "Use my Windows pins again" in the Island tab deletes `dock.json`.
- **Attention.** A shell hook window in the helper (`GelHook`) records a flash (on Windows 11 it arrives as a redraw, 6, with the title unchanged, rather than 0x8006) and
  forgets it on activation (4, 0x8004) or destruction (2). Such an app's tile pulses with an orange
  dot, and the island pops up once ("Wants your attention"); hovering it opens the dock.
- **Tray icons.** Windows hides the tray from UI Automation while the taskbar is hidden, so the
  Tray button brings Windows' real taskbar up over your windows (auto-hide, Win+B) and Gel hides it
  again once the pointer has been off the bottom of the screen for 2 s (at most a minute).
- **Search, Task view, calendar.** Buttons for Win+S and Win+Tab; clicking the time is Win+N.
- **Every screen.** As the taskbar there's an island on every screen. The one on the screen chosen
  in the Island tab gets the pop-ups and notifications; every island shows the music and the dock,
  with its own screen's windows first. A full-screen game hides only the island on its screen.

## Safety

- The page never sends a window handle or a path: apps are `p<n>`/`w<n>` ids and windows are
  numbers within an app, mapped in the main process.
- "Close window" posts WM_CLOSE (the app can still ask to save) and only to a window in Gel's own
  list of app windows; anything else is refused in the helper.
- Key presses come only from a fixed list in the helper.

## Checks

- Unit tests: taskbar.js (pins, actions, attention, reveal), ipc wiring, every-screen islands.
- Windows CI: `test/windows/dock-check.js` (attention, closing, Tray) and
  `test/windows/previews-check.js` (window pictures under `window:<handle>:`).
