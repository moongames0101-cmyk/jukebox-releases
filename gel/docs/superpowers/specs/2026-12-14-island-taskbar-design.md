# The island as your taskbar

Asked for by the owner on 14 Dec 2026:
- "I don't wanna hide the taskbar, I wanna fully remove it from my screen and use the island as my taskbar instead."
- "Make it so it still uses the Windows button to open the apps for the island, so I can see the apps I have pinned right now."
- The owner left the look to me. I chose a small pill that opens into a full dock on hover.

## Intent
Windows' taskbar disappears from every screen, and the island at the top does its job:
- a Start button that opens the normal Start menu;
- the apps pinned to the taskbar, in the same order;
- the open apps;
- the clock;
- Windows' quick settings and notifications;
- show desktop;
- music.

## Goals
- A new switch in the Island tab: **Use the island as my taskbar**. It's off by default and only shows on Windows 11.
- While it's on:
  - Windows' taskbar is gone from all screens. Auto-hide is turned on underneath so windows get the full screen, and the taskbar windows are hidden so nothing peeks up.
  - If Windows shows the taskbar again (Explorer restarting, some notifications), Gel hides it again within 2 seconds.
- The island at rest shows the time on the left. While music plays it also shows the cover and moving bars.
- Hovering opens the dock:
  - Start (the Windows logo), then the pinned apps in taskbar order, then other open apps.
  - Running apps get a dot, and the app in front is highlighted.
  - Clicking a pinned app that isn't running opens it.
  - Clicking a running app brings it to the front.
  - Clicking the app already in front minimises it, like the taskbar does.
  - A bottom row has the time and date, Quick settings (Win+A), Notifications (Win+N), Show desktop, Show taskbar for a moment (10 s), and the music controls when something's playing.
- The taskbar always comes back:
  - when the switch is turned off;
  - when the island is turned off;
  - when Gel quits;
  - when Gel crashes or is killed. A small detached watcher waits for Gel's process to end and puts it back.
- Windows' own auto-hide setting is saved first and put back exactly.

## Non-goals
- Other apps' tray icons by the clock (Discord, Steam). Windows keeps those inside the real taskbar; "Show taskbar for a moment" reaches them.
- Jump lists, drag and drop onto icons, and window previews on hover.
- Pinning or unpinning from the island. Pins come from Windows' taskbar.

## Anti-goals
- Never leave someone without a taskbar when Gel isn't running.
- Never take focus from the app being used, apart from bringing an app forward when its icon is clicked.
- Never change anything system-wide beyond the user's own taskbar auto-hide setting and the taskbar windows' visibility.

## Approaches
1. **Hide the taskbar windows and turn on auto-hide underneath (chosen).** Both are documented and reversible (ShowWindow and SHAppBarMessage ABM_SETSTATE). Auto-hide gives windows the full screen, and hiding stops it peeking up.
2. **Make the taskbar fully transparent** (what some scripts do). It still takes space and clicks, so it isn't "removed".
3. **Replace Explorer's shell.** Far too invasive, and it would break the animated wallpaper and the desktop.

## Design notes
- Helper commands (PowerShell):
  - `taskbar-state`: auto-hide state, and which taskbar windows are visible.
  - `taskbar-hide {hide, autohide}`: hides or shows every Shell_TrayWnd / Shell_SecondaryTrayWnd, and sets auto-hide.
  - `pins`: the taskbar's pinned apps in order, from the Taskband "Favorites" value. Shortcuts come from User Pinned\TaskBar; Store apps come by app ID, with names from Get-StartApps.
  - `windows`: open app windows, picked the way Alt+Tab picks them.
  - `focus {hwnd}`: restore and bring a window to the front.
  - `minimize {hwnd}`.
  - `keys {combo}` for Start, Win+A, Win+N and Win+D, from a fixed list only.
  - `launch {aumid}` for Store apps.
- Main process (`desktop/taskbar.js`):
  - turns it on and off, keeping the original state in `original.json`;
  - re-hides it every 2 s;
  - starts the detached watcher, which restores the taskbar when Gel's PID is gone;
  - builds the dock list (pins plus open windows, with icons from Electron's `app.getFileIcon`, `shell.readShortcutLink`, and Store app logos);
  - opens shortcuts with `shell.openPath`.
- Island page: a `dock` state. The island window widens to 900 so the dock fits. Clicks still go through everything except the pill.
