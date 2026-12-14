# Gel Island: a Dynamic Island for Windows, inside Gel

Approved by the owner on 14 Dec 2026 ("make it, add it into Gel, but make sure when hovering over it it opens a bit and when you're not it closes").

## Intent
An Apple-style island at the top centre of the PC screen, for controlling music and Gel without opening Gel.
Gel is used by other people too, so it must be safe to ship to everyone.

## Goals
- A black pill at the top centre of one screen.
  - While music plays it shows the cover and moving bars.
  - When nothing plays it shrinks to a thin glowing line.
- Hover opens it a bit: a player with cover, title, artist and app, a progress bar, and previous, play/pause and next.
- Moving the mouse away closes it again, after a short grace period so it doesn't flicker.
- A Gel tab inside the open island:
  - flick through desktop themes (◀ ▶) and apply the one you stop on;
  - animated wallpaper on/off and pause;
  - Now playing on the wallpaper on/off;
  - Open Gel.
- Pop-ups that open it briefly by themselves:
  - the song changing;
  - the Windows volume changing (with a bar);
  - a Gel theme being applied;
  - a Gel update being ready (with Restart).
- Hidden while a full-screen game or video is in front. It stays visible over maximised windows.
- Settings in Gel's Desktop section, in a new Island tab:
  - on/off;
  - which screen;
  - when nothing's playing: thin line or hidden;
  - pop-ups on/off;
  - keyboard shortcut (Ctrl+Alt+G) on/off.
- Works when Gel's window is closed. If the island is on, Gel starts with Windows in the background, like the animated wallpaper.

## Non-goals (this version)
- Liking songs, lyrics and queue (these need Gel's Spotify add-on talking to Gel; a later version will try it).
- Other apps' notifications (Windows only lets Store-packaged apps read them).
- Showing on more than one screen at once.

## Anti-goals
- Never steal focus or keyboard input from the app you're using.
- Never block clicks outside the pill. The window's empty parts must let clicks through.
- Never stop Gel quitting or updating. It joins the quit-before-update path from 1.3.31.
- Never appear for other Gel users without them turning it on: off by default.

## Constraints
- Windows has no notch, so the island is a frameless, transparent, always-on-top Electron window that doesn't take focus.
- Media reading and control go through Windows' media controls (GSMTC) in the existing PowerShell helper.
  - Seek is offered only when the playing app says it supports it.
- Volume goes through Windows Core Audio (IAudioEndpointVolume) in the helper. A PC with no sound device has no volume pop-up.
- Full-screen detection reuses the helper's `covered` check, extended to tell a real full-screen window apart from a maximised one.

## Approaches
1. **One fixed-size transparent window with click-through outside the pill (chosen).**
   - The pill morphs with CSS inside a window big enough for its largest state.
   - The window ignores mouse events (forwarding moves) until the pointer is over the pill.
   - Smooth animations, and no window resizing.
2. **Resize the window to each state.** Simpler click-through, but resizing frameless transparent windows on Windows flickers and can't animate smoothly.
3. **A tray flyout instead of a top island.** Easy, but it isn't what was asked for.

## Design notes
- `desktop/island.js` (main process): creates and positions the window, handles click-through, hides it during full-screen, re-asserts always-on-top, follows screen changes, polls media and volume while shown, and runs pop-ups.
- `src/island/` (window): the pill, player, Gel tab and pop-ups.
  - Theme flicking paints and applies in this window through a shared `src/lib/desktop-apply.js`, also used by the Desktop section.
  - Themes and settings come from the same saved Gel state as the Desktop section, and Gel's window refreshes when the island applies a theme.
- Settings are saved in `userData/island.json` by the main process, so the island works at login without Gel's window.
- Helper commands:
  - `media-control` (toggle, play, pause, next, previous, seek);
  - `volume` (get/set);
  - `covered` gains a "whole screen" flag.
- Tests:
  - unit tests for island.js (fake Electron), settings validation and the helper argument checks;
  - Windows CI: media-control on the pretend song, volume (tolerating no sound device), the island window's place and always-on-top state, and Gel still quitting completely with the island and animated wallpaper on.
