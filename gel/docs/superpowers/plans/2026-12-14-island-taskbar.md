# Island Taskbar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A switch that removes Windows' taskbar from every screen and turns the island into the taskbar: Start, pinned apps, open apps, clock, quick settings, notifications, show desktop, music.

**Architecture:**
- The PowerShell helper does the Windows work: hiding the taskbars and keeping them hidden from a timer inside the helper, auto-hide, pins, open windows, focus, keys and launching.
- `desktop/taskbar.js` (main) turns the mode on and off. It keeps the original state, runs a detached watcher that restores the taskbar if Gel dies, and builds the dock list with icons.
- The island page gets a `dock` state, and its resting pill shows the time.

**Tech Stack:** Electron 45, PowerShell 5.1 with C# (user32, shell32, dwmapi, kernel32), node:test.

**Spec:** `gel/docs/superpowers/specs/2026-12-14-island-taskbar-design.md`

## Global Constraints
- The switch is off by default. Turning it on turns the island on.
- The taskbar is always restored: on switch off, island off, quit, and crash or kill (the detached watcher).
- The original auto-hide setting is saved in `original.json` (`taskbarHide.autohide`) before the first change and put back exactly.
- The renderer never sends paths or window handles. It sends dock item ids that main maps itself, and key names from a fixed list: `start`, `quick`, `notifications`, `desktop`.
- Clicks still go through everything except the pill.
- Copy:
  - switch: "Use the island as my taskbar";
  - help: "Windows' taskbar disappears from all your screens and the island does its job: Start, your pinned and open apps, the clock and quick settings. It comes back whenever Gel isn't running.";
  - dock buttons: "Start", "Quick settings", "Notifications", "Show desktop", "Show taskbar for a moment".

## Review Focus
- Explorer restarts while the mode is on: the new taskbar must be hidden again within 1 s (helper timer test on Windows).
- Gel is killed: the taskbar comes back (Windows check: kill Gel, then the taskbar is visible within 5 s).
- No pinned-items value, or a broken one: fall back to the shortcut files, sorted (unit test on the parser).
- A window that closes between listing and clicking: no error, and the dock just refreshes (unit test).
- Store apps that are open but not pinned (Spotify) show once, with their name (merge test).

---

### Task 1: Helper commands
**Files:** `desktop/helper.ps1`, `test/windows/desktop-check.js`, `test/dt-helper.test.js`
- `taskbar-state` → `{ autohide, bars: n, visible: n }`.
- `taskbar-hide {hide: bool, autohide: 0|1|-1}` → state. Hiding starts the helper's keep-hidden timer (250 ms); showing stops it.
- `pins` → `[{ kind: 'lnk', name, path } | { kind: 'app', name, aumid, logo }]` in taskbar order (Taskband `Favorites`, decoded as UTF-16 and searched for `.lnk` names and AUMIDs). Falls back to the folder's `.lnk` files sorted by name.
- `windows` → `[{ hwnd, title, exe, aumid, minimized, front }]`, picked the Alt+Tab way: visible, not cloaked, no owner, not a tool window, has a title.
- `focus {hwnd}` and `minimize {hwnd}` → bool.
- `keys {name}`, from the fixed list.
- `launch {aumid}`, with the AUMID pattern checked.
- Windows checks:
  - hide then show, with bars counted and visible 0 after hiding;
  - re-hidden after showing one bar on purpose;
  - pins returns a list;
  - windows lists Gel's own check window;
  - a bad key and a bad AUMID are refused.
- Linux test: the helper knows each command.

### Task 2: `desktop/taskbar.js` (main)
**Test:** `test/taskbar.test.js` (fake helper, spawn and fs)
- `createTaskbar({ helper, shell, nativeImage, spawn, dataDir, gelPid, log, setTimer, clearTimer, getFileIcon, readShortcutLink })` → `{ enable(), disable(), on(), peek(ms), dock(), act(id, action), key(name) }`.
- Enable:
  - saves the original auto-hide once;
  - sends `taskbar-hide {hide: true, autohide: 1}`;
  - starts the watcher (detached PowerShell; arguments are the PID and the original auto-hide);
  - re-asserts every 5 s.
- Disable sends `taskbar-hide {hide: false, autohide: original}`, kills the watcher and forgets the saved state.
- Dock:
  - pins first, then open windows not matched to a pin;
  - matched by exe (a shortcut's target) or AUMID;
  - ids `p<n>` and `w<hwnd>`;
  - icons as data URLs, cached.
- `act`:
  - open (shortcut → `shell.openPath`; app → helper `launch`);
  - focus, or minimise when it's already in front;
  - an unknown id gives `{ok: false}`.

### Task 3: Wiring
**Files:** `desktop/island-settings.js` (`taskbar: false`), `desktop/ipc.js`, `preload-island.js`, `main.js`
- IPC:
  - `island:dock` → items;
  - `island:app {id, action}`;
  - `island:key {name}`;
  - `island:peek`.
- Turning on `taskbar` turns the island on too. Turning the island off also turns the taskbar mode off.
- The taskbar is restored in `shutdown()` before `helper.stop()`.
- On start, the mode is enabled again if saved on.
- The island window widens to 900 when the mode is on.

### Task 4: Island page and the Island tab
**Files:** `src/island/*`, `src/index.html`, `src/desktop.js`
- In taskbar mode:
  - the resting pill shows the time;
  - hover opens `dock` (Start, apps, a bottom row with time and date, music mini, Quick settings, Notifications, Show desktop, Show taskbar for a moment);
  - the dock list refreshes every 1.5 s while open.
- Island tab: the switch and its help text.
- Headless screenshots with a stand-in API.

### Task 5: Windows checks and release
- Island check: with the mode on, the taskbar is hidden; after Gel is killed it comes back within 5 s.
- Then push to main and update the owner's PC.
