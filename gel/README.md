# Gel

A Windows app that themes **Spotify**, **Roblox**, **YouTube** and your **Windows desktop**.

**Download:** [Gel-Setup.exe](https://gel.djspringy.co.uk/Gel-Setup.exe)

Install it once. Gel checks for new versions when it opens (and every few hours),
downloads them in the background and installs them when you restart it.

Windows may say "Windows protected your PC" the first time, because Gel isn't code-signed.
Choose **More info**, then **Run anyway**.

## Spotify

Gel writes a Spicetify theme (`color.ini`, `user.css` and, for animations, `theme.js`) into
`%APPDATA%\spicetify\Themes\Gel` and runs Spicetify to apply it.

1. Open Gel and go to **Setup**. Install Spicetify if Gel asks for it.
2. Pick a theme in **Themes**, or build your own in **Colours** and **Style**.
3. Press **Apply to Spotify**. Spotify closes and reopens with the new look.
4. **Back to normal Spotify** removes all changes (`spicetify restore`).

If Spotify updates itself and the theme disappears, press **Apply to Spotify** again.

Spicetify only partly supports the Microsoft Store version of Spotify. Either switch to
Spotify's own installer (Setup walks you through it) or keep the Store version and open
Spotify with the **Spotify (Gel)** desktop shortcut that Setup can create.

- 13 built-in themes, laid out as a swatch book
- Build a full 18-colour palette from 3 colours, or from a picture
- Fine-tune every Spicetify colour, with a live preview and a contrast check
- Fonts (Google Fonts or any font on your PC), roundness, glow on play buttons
- Background picture with dimming, see-through panels and frosted glass
- Animated backgrounds: falling petals, snow, fireflies (in front of or behind the panels)
- Your own logo, DJ artwork and layout options, your own CSS
- Save themes, export and import them as `.gel.json`

## Roblox

Switch to **Roblox** at the top of Gel. Gel changes the files the Roblox Player loads
when it starts, the same way launcher mods do:

- **Font** for menus, chat and the player list (6 built in, or your own `.ttf`/`.otf`)
- **Cursor** (5 built in, or your own picture)
- **Death sound** (5 built in, or your own Ogg Vorbis file)
- **Animated avatar background** behind your character on the Avatar page (6 to pick from)

Gel keeps a copy of every file it replaces, and **Back to normal Roblox** puts them back.
Roblox updates itself about once a week, which wipes changes from its folder: while Gel
is open it puts your theme back within a minute. If you use a launcher with a
`Modifications` folder (Bloxstrap and the like), Gel puts the theme there too.
Menu colours are built into Roblox itself, so those stay as they are.

## YouTube

Switch to **YouTube** at the top of Gel. Pick one of 19 animated themes, change its
colours, fonts, moving background, layout and logo, then press **Apply to YouTube**.

Gel themes youtube.com through a small browser extension that it writes to
`Documents\Gel\YouTube extension` (under OneDrive if your Documents folder is there).
Add it to your browser once:

1. Go to `opera://extensions` (or `chrome://extensions`, `edge://extensions`, `brave://extensions`)
2. Turn on **Developer mode**
3. Click **Load unpacked** and pick the **YouTube extension** folder itself, the one with
   `manifest.json` inside, not the `Gel` folder above it

After that, every theme you apply shows up on YouTube within a couple of seconds, with no
reload. The extension only runs on youtube.com and only reads files from its own folder.

**Ad blocking** (on by default, switch in **YouTube → Layout**): the extension takes ads out of
YouTube's video data before the player reads it, so video ads don't load, and it hides sponsored
videos, banners and overlays. If an ad still gets through, it is muted, covered and skipped.
Ads inside Shorts and sponsor segments that creators record into their videos aren't touched.
Now and then YouTube makes a video wait a few seconds before starting, which is how it treats
ad blockers. After a Gel update that changes the extension, press the reload arrow on
**Gel for YouTube** in `opera://extensions` once.

## Desktop

Switch to **Desktop** at the top of Gel. Pick one of 19 themes (glass, anime, neon and calm),
or **Match my Spotify theme**, then press **Apply to desktop**.

- **Wallpaper**: Gel paints a picture in the theme's colours at your screen's full size (each
  screen shape gets its own, so the whole scene fits; an upright screen shows the middle of a
  square one):
  glass panes, aurora, a neon horizon, blossom, starry hills, waves, Gel the jelly, speed
  lines, a soft glow, or your own picture tinted to match. Add particles, your own words,
  the theme's emblem or the jelly mascot.
  - **Still picture** stays even when Gel is closed.
  - **Animated** puts a moving version behind your desktop icons: drifting particles, a slow
    glow and an optional big clock. It pauses behind games and full-screen windows, and Gel
    can start with Windows to keep it going. A Gel jelly by the clock lets you pause it or
    turn it off.
  - **Now playing** (animated only): the song, artist and album cover from Spotify, or anything
    else Windows' media controls know about, in a glass card under the clock, with a progress
    bar and a glow taken from the cover. Pick **All screens** or one screen; **Which screen is
    which?** puts each screen's number on it.
- **Taskbar**: a glass taskbar tinted in the theme (frosted, blurred, clear or solid) through
  [TranslucentTB](https://github.com/TranslucentTB/TranslucentTB). On Windows 11 it comes with
  Gel (see below); on Windows 10 Gel opens the Microsoft Store for it. Either way, after you
  press **Agree** in TranslucentTB's welcome window, Gel writes its colours. If you already have
  TranslucentTB from the Store, Gel uses yours. Icons can sit on the left or in the middle
  (Windows 11).
- **Colours**: Windows' own dark or light mode and accent colour, optionally on Start, the
  taskbar and title bars.
- **Island**: a little black pill at the top centre of one screen (off until you turn it on).
- **Glass** (Desktop > Glass): a glass dock and top bar either side of the island, Search, a control centre, sound outputs and app volumes, a card when headphones connect, files from your phone over your own Wi-Fi, and five looks. Off until you turn it on. Code: `desktop/glass*.js`, `desktop/glass.ps1`, `desktop/win/`, `src/glass/`.
  - While music plays it shows the cover and moving bars. Otherwise it's a thin line, or
    nothing.
  - Hover over it and it opens a bit into a player: cover, song, progress (click to jump, if
    the app allows), previous, play/pause and next. A **Gel** tab flicks through desktop
    themes, pauses or turns the animated wallpaper on and off, and switches Now playing.
  - Move away and it closes.
  - It pops up by itself for a new song, the volume, a theme going on and an update being
    ready.
  - **Ctrl + Alt + G** opens it. It hides during full-screen games and videos on its screen.
  - It never takes the focus, and clicks go through everything except the pill.
  - Music and volume go through Windows' own media controls and Core Audio
    (`desktop/island.js`, `src/island/`).

Gel only changes your own settings (`HKEY_CURRENT_USER`), your wallpaper and TranslucentTB's
settings. Before its first change it saves how everything was, and **Back to my normal
desktop** puts it all back. The Windows work happens in `desktop/helper.ps1`, a hidden
PowerShell that refuses any registry value outside its short allow-list.

## What comes with Gel

Every Windows build of Gel includes the newest release of these two free, open-source programs,
unchanged, with their licences, in `resources\vendor` of Gel's install folder (the versions are
in `resources\vendor\vendor.json`):

- [Spicetify](https://github.com/spicetify/cli) (LGPL-2.1), which puts themes into Spotify. Gel
  uses it when you don't have Spicetify of your own, so there's nothing to download or install.
- [TranslucentTB](https://github.com/TranslucentTB/TranslucentTB) (GPL-3.0), portable version,
  for the glass taskbar on Windows 11. Gel copies it to `%LOCALAPPDATA%\Gel\TranslucentTB`,
  where it keeps its settings across Gel updates, and starts it with Windows through a
  "TranslucentTB (Gel)" shortcut in your Startup folder. Back to my normal desktop closes it
  and removes the shortcut.

Their source code is on their GitHub pages above. The YouTube extension is Gel's own and is
part of Gel too: Gel writes it to `Documents\Gel\YouTube extension`, the folder your browser
loads it from, so it keeps working across Gel updates.

## The website

`site/` is https://gel.djspringy.co.uk: one page (`index.html`) with its videos and pictures in
`site/media`. `scripts/serve.js` hands it out and fills in the version. Every "Build Gel" puts it
on the NAS too; **Update website.bat** puts up only the website, without a new Gel. Changing
`serve.js` itself also needs the `gel` app on the TrueNAS restarted.

The videos are Gel's own pages (`src/`) filmed in a browser with sample songs and apps.

## Developing

```
npm install
npm start            # run the app
npm test             # tests
npm run dist:win     # build the Windows installer
```

Pushing a change to `gel/` on `main` builds Gel on Windows (`.github/workflows/gel.yml`)
and publishes `Gel-Setup.exe` and `latest.yml` to the `gel` release as version
`1.3.<run number>`. Branches named `gel-check/...` run the same build and Windows checks
without publishing. The Windows checks drive the real desktop helper
(`test/windows/desktop-check.js`) and open the animated wallpaper behind the desktop icons,
reading screen pixels to make sure it shows (`test/windows/run-selftest.js`). Two more make
sure updates can always replace Gel: Gel has to close completely when it quits with the
animated wallpaper on (`test/windows/quit-check.js`), and the installer's clean-up has to
close the Gel that started the update (`test/windows/free-files-check.ps1`).

Some Roblox avatar-background tests need Roblox's own avatar scene file, which isn't kept
in this repository, so they only run on a developer's computer.
