# Gel Island Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an Apple-style island at the top of the PC screen. It controls music and Gel, opens a bit on hover and closes when the mouse leaves.

**Architecture:**
- A main-process controller (`desktop/island.js`) owns one frameless, transparent, always-on-top window that never takes focus.
- The window is click-through except over the pill.
- The controller polls the PowerShell helper for media, volume and full-screen state, and forwards them to the island page (`src/island/`).
- The island page draws the pill, player, Gel tab and pop-ups. It applies themes through a desktop-apply library shared with the Desktop section.

**Tech Stack:** Electron 45 (main + sandboxed preload), plain JS/CSS pages, PowerShell 5.1 helper with C# Add-Type and WinRT (GSMTC), Node's built-in test runner.

**Spec:** `gel/docs/superpowers/specs/2026-12-14-gel-island-design.md`

## Global Constraints
- Off by default for everyone: `ISLAND_DEFAULTS.on === false`.
- The island never takes focus: `focusable: false`, shown with `showInactive()`.
- Click-through outside the pill: `setIgnoreMouseEvents(true, { forward: true })` until the page reports the pointer is over the pill.
- Hover opens to the player; leaving closes after 350 ms. Pop-ups stay 3 s (the volume pop-up stays 1.5 s) and stay open while hovered.
- Hidden during full-screen (helper `covered` says `full`, or a window covers the island's whole screen). Never hidden for maximised windows.
- The shortcut is Ctrl+Alt+G (`Control+Alt+G`), with a setting to turn it off.
- Gel must still quit completely before updates. The island is destroyed in `before-quit` (see 1.3.31).
- The UI copy follows Gel's voice: plain verbs, sentence case.

## Review Focus
- No music app open, or the app closes mid-song. Expect the thin line (or hidden), no errors, and no stale cover. (Task 3: `media none collapses to the idle state`.)
- A screen is unplugged or rearranged while the island shows. Expect the island to move to the main screen, top centre. (Task 3: `moves to the main screen when its screen goes away`.)
- No sound device (CI machines, some PCs). Expect no volume pop-up and no repeated errors. (Task 1 Windows check; Task 3: `volume no-device stops asking`.)
- The island is turned on while the animated wallpaper is off, then Gel's window is closed. Expect Gel to keep running in the tray and start with Windows. (Task 4: `keeps running and starts with Windows when only the island is on`.)
- Turning the animated wallpaper off from anywhere must not remove the start-with-Windows entry while the island is on. (Task 4: same test, turning live off.)

---

### Task 1: Helper commands for music control, volume and real full-screen

**Files:**
- Modify: `desktop/helper.ps1`, `test/windows/desktop-check.js`
- Test: `test/dt-helper.test.js` (argument checks are exercised on Windows only; add a Linux-side test that `helper.ps1` contains the new command names so the switch can't silently lose them)

**Interfaces:**
- Produces, as helper commands (JSON in and out):
  - `media`: its result gains `can: { toggle: bool, next: bool, previous: bool, seek: bool }`, from `GetPlaybackInfo().Controls` (IsPlayPauseToggleEnabled, IsNextEnabled, IsPreviousEnabled, IsPlaybackPositionEnabled).
  - `media-control` `{ action: 'toggle'|'next'|'previous'|'seek', position?: number }` → `{ ok: bool }`.
    - It acts on the same session `media` picks: the first Playing one, otherwise the current one.
    - Seek uses TryChangePlaybackPositionAsync with ticks.
    - Unknown actions throw `Unknown music action`.
  - `volume` `{ level?: number(0..1), mute?: bool }` → `{ ok: true, level: number, muted: bool }`, or `{ ok: false, reason: 'no-device' }`.
    - Uses Core Audio (IMMDeviceEnumerator → default render endpoint → IAudioEndpointVolume) in C# added through Add-Type.
    - A level outside 0..1 throws.
  - `covered`: its result gains `whole: bool` and `screen: {left,top,right,bottom}` for the foreground window's monitor.
    - `whole` is true when the window's rect covers the entire monitor rect.
    - A maximised window covering only the work area is not whole.

- [ ] Step 1: Add the Windows checks to `desktop-check.js`:
  - With the pretend song playing, `media-control {action:'toggle'}` returns ok, and `media` then reports `paused` within 3 s.
  - `media.can` is an object.
  - `volume {}` returns either `{ok:true, level 0..1}` or `{ok:false, reason:'no-device'}`.
  - `covered` returns a boolean `whole`.
  - `media-control {action:'dance'}` is refused.
- [ ] Step 2: Add the Linux test (`helper knows the island's commands`), run `npm test` and expect it to fail.
- [ ] Step 3: Implement the three helper changes.
- [ ] Step 4: Run `npm test` and expect it to pass. The Windows part is verified by CI in Task 8.
- [ ] Step 5: Commit.

### Task 2: Island settings

**Files:**
- Create: `desktop/island-settings.js`
- Test: `test/island-settings.test.js`

**Interfaces:**
- Produces:
  - `ISLAND_DEFAULTS = { on: false, screen: 'main', idle: 'line', popups: { song: true, volume: true, gel: true }, shortcut: true }`
  - `sanitizeIsland(input) -> settings`:
    - `screen` is `'main'` or matches `/^-?\d{1,20}$/`;
    - `idle` is `'line'` or `'hide'`;
    - anything else falls back to the default.
  - `loadIsland(file) -> settings` (a missing or broken file gives the defaults) and `saveIsland(file, patch) -> settings` (merges a patch, sanitises and writes).

- [ ] Step 1: Write tests:
  - `defaults are off`;
  - `odd values fall back` (screen `'x'`, idle `'blink'`, popups `'yes'`);
  - `a patch merges and saves`;
  - `a broken file gives defaults`.
- [ ] Step 2: Run `node --test test/island-settings.test.js` and expect it to fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run it again and expect it to pass.
- [ ] Step 5: Commit.

### Task 3: The island controller (main process)

**Files:**
- Create: `desktop/island.js`
- Test: `test/island.test.js` (fake BrowserWindow, screen and helper in the style of `test/dt-helper.test.js`)

**Interfaces:**
- Consumes: the helper commands `media`, `volume` and `covered` (Task 1), and the settings shape (Task 2).
- Produces:
  - `createIsland({ BrowserWindow, screen, helper, appDir, preload, getSettings, log, setTimer, clearTimer })`, which returns `{ start(), stop(), drop(), refresh(), mouse(inside), popup(kind, data), openGel(), state() }`.
    - `drop()` is synchronous: it destroys the window for quitting.
    - `state()` returns `{ shown: bool, hidden: bool, bounds, screenId }`.
  - Constants: `ISLAND_W = 560` and `ISLAND_H = 240` (DIP).
    - Position: `x = round(display.bounds.x + (display.bounds.width - ISLAND_W) / 2)`, `y = display.bounds.y`.
    - The display is the one whose `id` equals `settings.screen`, otherwise the primary.
  - Window options:
    - `frame:false, transparent:true, resizable:false, movable:false, focusable:false, skipTaskbar:true, alwaysOnTop:true, hasShadow:false, show:false, backgroundColor:'#00000000'`;
    - webPreferences: preload, `contextIsolation:true`, `sandbox:true`;
    - loads `src/island/island.html`.
  - After loading: `setAlwaysOnTop(true,'screen-saver')`, `setIgnoreMouseEvents(true,{forward:true})`, `showInactive()`.
  - Channels to the page:
    - `island:update` `{ media, volume, settings }`, sent every 1500 ms for media, and every 500 ms for volume when `popups.volume`;
    - `island:popup` `{ kind: 'theme'|'update'|'open', data }`.
  - Every 2000 ms: `covered`. The window hides when `full`, or when `whole` and its screen matches the island's display in physical pixels. Otherwise it shows inactive and re-asserts always-on-top.
  - `mouse(inside)` calls `setIgnoreMouseEvents(!inside, {forward:true})`.
  - Screen add, remove and metrics changes reposition the window, debounced by 500 ms.
  - `volume` answering `no-device` stops volume polling until `refresh()`.

- [ ] Step 1: Write tests:
  - `opens at the top centre of the main screen without taking focus`: bounds `{x: 680, y: 0, width: 560, height: 240}` on a 1920×1080 primary at (0,0); the window was created with `focusable:false`; `showInactive` was called and `show` wasn't; ignore-mouse is on with forward.
  - `follows the chosen screen` (screen id `'2'` at x 1920).
  - `moves to the main screen when its screen goes away`.
  - `lets clicks through until the pointer is over the pill` (`mouse(true)`, then `mouse(false)`).
  - `hides for full-screen but not for maximised windows` (covered `{full:false, whole:false, rect:{...}}` stays shown; `{full:true}` hides; `{whole:true, screen: the island's screen}` hides; whole on another screen stays shown).
  - `media none collapses to the idle state` (the update carries `media.state === 'none'`).
  - `volume no-device stops asking`.
  - `drop destroys the window at once and stop clears every timer`.
- [ ] Step 2: Run `node --test test/island.test.js` and expect it to fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run it again and expect it to pass.
- [ ] Step 5: Commit.

### Task 4: Wiring into Gel (IPC, start-up, quitting, tray, shortcut, update pop-up)

**Files:**
- Modify: `desktop/ipc.js`, `main.js`, `preload.js`
- Create: `preload-island.js`
- Test: `test/dt-ipc.test.js`

**Interfaces:**
- Consumes: `createIsland` (Task 3); `loadIsland`, `saveIsland` and `ISLAND_DEFAULTS` (Task 2); the helper commands (Task 1).
- Produces:
  - IPC handlers in `registerDesktop`:
    - `island:settings` `{ action: 'get'|'set', patch }` → `{ ok, settings }`. Setting starts or stops the island and syncs start-with-Windows.
    - `island:mouse` (send) `{ inside: bool }`.
    - `island:control` `{ action, position }` → the helper `media-control`.
    - `island:volume` `{ level?, mute? }` → the helper `volume`.
    - `island:gel` `{ action: 'live-pause'|'live-off'|'open-gel'|'restart-update' }` → `{ ok, state: liveState() }`.
    - `island:ready` → `{ settings, live: liveState(), update }`.
  - `registerDesktop` options gain `onOpenGel()`, `onRestartUpdate()` and `getUpdate()`. The returned object gains `islandPopup(kind, data)`, and `keepsRunning()` becomes `live on || island on`.
  - `syncStartup()` (internal): Gel starts with Windows when (live on and its own start-up choice) or the island is on. `turnOffLive` and `desktop:startup` go through it.
  - `beforeQuit()` also calls `island.drop()`.
  - `start()` returns `{ liveOn, islandOn }`. main.js: `if (BACKGROUND && !liveOn && !islandOn) app.quit()`.
  - main.js:
    - on `update-downloaded`, call `desktop.islandPopup('update', { version })`;
    - register `globalShortcut` `Control+Alt+G` when the island is on and `shortcut` is set; it calls `desktop.islandPopup('open')`;
    - unregister it on will-quit.
  - preload.js `desktopApi` gains `island: (action, patch) => invoke('island:settings', {action, patch})`.
  - `preload-island.js` exposes:
    - `islandApi = { ready, mouse, control, volume, gel, onUpdate, onPopup }`;
    - `desktopApi` subset `{ displays, apply, photoData, setStartup, live }` for theme flicking.
  - The Desktop window gets `desktop:event {type:'theme-changed'}` after the island applies a theme.
- [ ] Step 1: Write tests:
  - `island settings save and start the island`.
  - `keeps running and starts with Windows when only the island is on`: the island is on and the animated wallpaper is off, so `keepsRunning()` is true and the login item is on; after `island:gel live-off`, the login item is still on.
  - `quitting drops the island at once`.
  - `music buttons go to the helper` (`island:control {action:'next'}` produces a helper call named `media-control`).
- [ ] Step 2: Run `node --test test/dt-ipc.test.js` and expect it to fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run `npm test` and expect it to pass.
- [ ] Step 5: Commit.

### Task 5: Shared desktop-apply library

**Files:**
- Create: `src/lib/desktop-apply.js` (UMD like the other libs: `root.Gel.desktopApply`, plus `module.exports`)
- Modify: `src/desktop.js` (its `buildPayload` uses the library; it listens for `desktop:event` `theme-changed` and reloads `gel.dt.current` and `gel.dt.saved` from localStorage and re-renders), `src/index.html` (script tag)
- Test: `test/desktop-apply.test.js`

**Interfaces:**
- Produces:
  - `buildPayload({ D, theme, settings, displays, photo, render }) -> Promise<payload>`;
    - `render(width, height, particles) -> Promise<Uint8Array>` is supplied by the caller;
    - the payload is the same shape the Desktop section sends today (name, taskbar, windows, wallpaper with still, base, screens and live).
  - `themeList({ D, saved }) -> theme[]`: built-in themes through `D.fromPreset`, then the saved ones.
  - `stepTheme(list, current, dir) -> theme`, where `dir` is +1 or −1. It wraps around and matches on `savedId`, then on `presetId`.
- [ ] Step 1: Write tests:
  - `paints one picture per screen shape` (records the render calls for three displays: 1920×1080 primary, 1366×768, 1080×1920; expects renders 1920×1080 still, 1920×1080 base, 1920×1920 base, and `screens[0].ids == ['3']`);
  - `a still wallpaper has no moving pictures`;
  - `steps through themes and wraps`.
- [ ] Step 2: Run `node --test test/desktop-apply.test.js` and expect it to fail.
- [ ] Step 3: Implement. Switch `src/desktop.js` to the library.
- [ ] Step 4: Run `npm test` and expect it to pass.
- [ ] Step 5: Commit.

### Task 6: The island page

**Files:**
- Create: `src/island/island.html`, `src/island/island.css`, `src/island/island.js`
- Test: a visual check in headless Chrome (a scratch script, not committed). Screenshot each state against a mock `islandApi`.

**Interfaces:**
- Consumes: `islandApi` and the `desktopApi` subset (Task 4); `Gel.desktopApply` (Task 5); `Gel.desktop`, `Gel.scenes`, `Gel.color` and `Gel.glyphs` (existing libs, loaded with script tags).
- States (CSS classes on `#island`):
  - `idle-line`: 120×6 glowing line; `idle-hide`: hidden.
  - `pill`: 200×36, with the cover and four bars that animate while playing.
  - `open`: 460×150 player with cover, title, artist·app, a progress bar interpolated between updates, ⏮ ⏯ ⏭, and a "Gel" chip.
  - `gel`: 460×190 Gel tab with the theme name and ◀ ▶; the animated wallpaper's Pause, and Turn off (or Turn on, which applies the current theme as animated); Now playing on the wallpaper on/off (saves the Desktop setting and re-applies); and Open Gel.
  - `pop-song`, `pop-volume`, `pop-theme`, `pop-update`: compact pop-up layouts.
- Behaviour:
  - Pointer enter sends `mouse(true)` and opens. Pointer leave sends `mouse(false)` and closes after 350 ms.
  - A song change (`media.key` differs while playing) shows `pop-song` for 3 s, if `popups.song`.
  - A volume level change of ≥ 0.01, or a mute change, shows `pop-volume` for 1.5 s, if `popups.volume`.
  - ◀ ▶ step through `themeList`, show the name at once, and apply 1200 ms after the last press (Painting…, then Applied ✓, and `pop-theme`).
  - Seek is only offered when `media.can.seek`.
  - The `open` popup (shortcut) shows the `gel` state until the pointer leaves, or for 5 s.
  - Transitions: width, height and border-radius at 320 ms with `cubic-bezier(.2,.9,.25,1.15)`. With `prefers-reduced-motion`, there are no bounces.
- [ ] Step 1: Build the page.
- [ ] Step 2: Screenshot idle, pill, open, gel, pop-song and pop-volume with a mock API. Check the layout, and that text isn't clipped with long titles.
- [ ] Step 3: Commit.

### Task 7: The Island tab in the Desktop section

**Files:**
- Modify: `src/index.html` (a tab button `data-tab="dt-island"` and its panel), `src/desktop.js` (render and handlers), `src/styles.css` (only if existing switch and pill classes don't cover it)

**Interfaces:**
- Consumes: `desktopApi.island('get'|'set', patch)` (Task 4) and `desktopApi.displays()`.
- Panel copy:
  - Title: "Island".
  - Description: "A little island at the top of your screen for your music and Gel. Hover over it to open it."
  - Controls:
    - switch "Show the island";
    - screen chips (reusing the Now playing screen chips' markup, with "Main screen" first);
    - "When nothing's playing": "Thin line" / "Hide it";
    - "Pop up when": "The song changes", "The volume changes", "Gel changes something";
    - switch "Ctrl + Alt + G opens it".
- [ ] Step 1: Build it.
- [ ] Step 2: Screenshot it in headless Chrome with a mock API.
- [ ] Step 3: Commit.

### Task 8: Windows checks, docs and release

**Files:**
- Modify: `main.js` (`QUIT_CHECK` notes `island <state json>` before quitting), `test/windows/quit-check.js` (it writes `%APPDATA%\Gel\desktop\island.json` with `{on:true}` and asserts the island was shown at top centre of the primary screen and Gel still closed within 15 s), `README.md`, `.github/workflows/gel.yml` (no new step needed if the quit check covers it)
- [ ] Step 1: Extend the quit check, then push to main. CI must pass every blocking step, including the Task 1 checks.
- [ ] Step 2: Read the CI annotations. Expect the quit check to show `island {"shown":true,...}` and the helper checks to pass.
- [ ] Step 3: Update the project doc.
