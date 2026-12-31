// The animated wallpaper: one borderless window per screen, tucked behind the desktop icons.
// Each window shows the picture Gel made plus moving particles, a slow glow and an optional clock
// (src/desktop/live.html). If Explorer restarts or a screen is added, Gel puts them back.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

function hwndOf(win) {
  const buf = win.getNativeWindowHandle();
  return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
}

const overlaps = (a, r) => !!r && a.x < r.right && a.x + a.width > r.left && a.y < r.bottom && a.y + a.height > r.top
  && Math.min(a.x + a.width, r.right) - Math.max(a.x, r.left) >= a.width * 0.9
  && Math.min(a.y + a.height, r.bottom) - Math.max(a.y, r.top) >= a.height * 0.9;

const AWAY_S = 300;    // nobody there for this long: the wallpaper stands still until they're back
const OPEN_MS = 20000; // a wallpaper page that hasn't opened after this long is given up on

function createLive({ BrowserWindow, screen, helper, appDir, attachHow = '', onChange = () => {}, log = () => {}, nowId = String, idleSeconds = () => 0, setTimer = setTimeout, clearTimer = clearTimeout, exists = fs.existsSync, now = Date.now }) {
  const page = path.join(appDir, 'src', 'desktop', 'live.html');
  let wins = [];
  let config = null;
  let wanted = false;
  let building = null;
  let mode = null;
  let error = null;
  let manualPause = false;
  let resting = false, away = false;
  let failures = 0;
  let retryTimer = null;
  let pollTimer = null;
  let displayTimer = null;
  let polling = false;
  // What's playing, for the now-playing card
  let mediaTimer = null;
  let mediaBusy = false;
  let media = null;
  let cover = null;

  const state = () => ({
    on: wanted,
    running: wins.length > 0,
    screens: wins.length,
    mode,
    error,
    paused: manualPause,
  });
  const changed = () => { try { onChange(state()); } catch (_) { /* the window may be gone */ } };

  function closeAll() {
    const old = wins;
    wins = [];
    for (const w of old) {
      w.purposely = true;
      try { if (!w.win.isDestroyed()) w.win.destroy(); } catch (_) { /* already gone */ }
    }
  }

  function scheduleRetry(reason) {
    if (!wanted || retryTimer) return;
    failures += 1;
    if (failures > 6) {
      error = `Gel stopped trying to show the animated wallpaper: ${reason}`;
      log(error);
      changed();
      return;
    }
    const wait = Math.min(30000, 2500 * failures);
    log(`animated wallpaper: trying again in ${wait / 1000}s (${reason})`);
    retryTimer = setTimer(() => { retryTimer = null; return build(); }, wait);
  }

  async function makeWindow(display, hash) {
    const b = display.bounds;
    const win = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      show: false, frame: false, skipTaskbar: true, focusable: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false, enableLargerThanScreen: true,
      backgroundColor: '#' + (config.bg || '000000'), title: 'Gel animated wallpaper',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
    });
    const entry = { win, display: display.id, rect: screen.dipToScreenRect ? screen.dipToScreenRect(null, b) : b, purposely: false, covered: false, showMedia: !!display.showMedia, sentKey: null };
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.on('closed', () => {
      if (entry.purposely) return;
      wins = wins.filter(x => x !== entry);
      log('animated wallpaper window closed by Windows (Explorer may have restarted)');
      changed();
      scheduleRetry('the desktop restarted');
    });
    // Its page crashed: put back like one Windows closed
    win.webContents.on('render-process-gone', (_e, d) => {
      if (entry.purposely || (d && d.reason === 'clean-exit')) return;
      log(`animated wallpaper page stopped (${d && d.reason})`);
      scheduleRetry('its page stopped');
    });
    let slow = null;
    try {
      await Promise.race([win.loadFile(page, { hash }), new Promise((_r, no) => { slow = setTimer(() => no(new Error('its page took too long to open')), OPEN_MS); })]);
    } catch (err) {
      entry.purposely = true;
      if (!win.isDestroyed()) win.destroy();
      throw err;
    } finally { if (slow) clearTimer(slow); }
    return entry;
  }

  async function build() {
    if (building) return building;
    building = (async () => {
      closeAll();
      if (!wanted || !config) { changed(); return; }
      const stamp = Date.now();
      // Each screen has a picture painted for its shape; the main one stands in if it's missing
      const imageFor = d => {
        const mine = config.images || {}, id = String(d.id);
        const own = mine[id] || mine[Object.keys(mine).find(k => nowId(k) === id)];
        return pathToFileURL(own && exists(own) ? own : config.image).href + '?v=' + stamp;
      };
      try {
        const made = [];
        for (const d of mediaScreens(screen.getAllDisplays())) {
          if (!wanted) break;
          const hash = encodeURIComponent(JSON.stringify(Object.assign({}, config, { images: undefined, img: imageFor(d), showMedia: d.showMedia })));
          const entry = await makeWindow(d, hash);
          made.push(entry);
          wins.push(entry);
          const r = entry.rect;
          mode = await helper.call('attach', { hwnd: hwndOf(entry.win), x: r.x, y: r.y, w: r.width, h: r.height, how: attachHow });
          if (!wanted) break;
          entry.win.showInactive();
        }
        error = null;
        failures = 0;
        if (wanted) { startPolling(); startMedia(); } else closeAll();
        log(`animated wallpaper on ${made.length} screen(s), ${mode}`);
      } catch (err) {
        error = err.message;
        log(`animated wallpaper failed: ${err.message}`);
        closeAll();
        scheduleRetry(err.message);
      }
      changed();
    })();
    try { await building; } finally { building = null; }
    return state();
  }

  async function start(cfg) {
    config = cfg;
    wanted = true;
    failures = 0;
    manualPause = false;
    if (retryTimer) { clearTimer(retryTimer); retryTimer = null; }
    return build();
  }

  // Gel is quitting: take every wallpaper window down right now. Once a window is part of the
  // desktop Windows gives it no close button, and Electron calls off the whole quit when a window
  // won't close. Says whether the older desktop needs a repaint afterwards.
  function dropAll() {
    const wasRunning = wins.length > 0;
    wanted = false;
    if (retryTimer) { clearTimer(retryTimer); retryTimer = null; }
    if (displayTimer) { clearTimer(displayTimer); displayTimer = null; }
    stopPolling();
    stopMedia();
    closeAll();
    return { refresh: wasRunning && mode === 'classic' };
  }

  async function stop() {
    const wasRunning = wins.length > 0;
    wanted = false;
    if (retryTimer) { clearTimer(retryTimer); retryTimer = null; }
    if (building) { try { await building; } catch (_) { /* ignore */ } }
    stopPolling();
    stopMedia();
    closeAll();
    error = null;
    changed();
    // On older desktops the last frame stays on screen until the wallpaper repaints
    if (wasRunning && mode === 'classic') {
      try { await helper.call('refresh-wallpaper'); } catch (_) { /* not important */ }
    }
  }

  function setPaused(entry, paused) {
    if (entry.covered === paused || entry.win.isDestroyed()) return;
    entry.covered = paused;
    entry.win.webContents.executeJavaScript(`window.gelLive && window.gelLive.pause(${paused ? 'true' : 'false'})`).catch(() => {});
  }

  async function poll() {
    if (polling || !wins.length) return;
    polling = true;
    try {
      let hidden = { full: false, rect: null };
      try { away = Number(idleSeconds()) >= AWAY_S; } catch (_) { away = false; }
      if (!manualPause && !resting && !away && config && config.pauseCovered) hidden = await helper.call('covered', {}, { timeout: 8000 });
      const screens = Array.isArray(hidden.screens) ? hidden.screens : [];
      // A full-screen game or video in front of any screen has the graphics card to itself (a
      // maximised window fills its screen too, but the others are still being looked at)
      const all = manualPause || resting || away || !!hidden.full || (!!hidden.whole && !hidden.zoomed);
      for (const w of wins) setPaused(w, all || overlaps(w.rect, hidden.rect) || screens.some(r => overlaps(w.rect, r)));
      if (config && config.media && wins.some(w => w.showMedia && !w.covered && w.sentKey === null)) pollMedia(true);
    } catch (_) { /* try again next time */ }
    polling = false;
  }

  // With news from Windows (helper.ps1 'watch') a full-screen app pauses the wallpaper at once,
  // and the regular check only runs every 7.5 seconds instead of every 2.5
  let ticks = 0;
  function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => { if (away || !(helper.watching && helper.watching()) || ++ticks % 3 === 0) poll(); }, 2500);
  }
  if (helper && helper.on) {
    const soon = () => { if (pollTimer) setTimeout(poll, 150); };
    helper.on('covered-maybe', soon);
    helper.on('windows-changed', soon);
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  }

  // Which screens show the now-playing card: all of them, or the one you picked
  // (the main screen if the one you picked isn't plugged in).
  function mediaScreens(displays) {
    const want = config && config.media ? nowId(String(config.mediaScreen || 'all')) : 'none';
    const found = displays.some(d => String(d.id) === want);
    const primary = screen.getPrimaryDisplay ? screen.getPrimaryDisplay().id : displays[0] && displays[0].id;
    return displays.map(d => Object.assign({}, d, {
      showMedia: want === 'all' || (found ? String(d.id) === want : want !== 'none' && d.id === primary),
    }));
  }

  function pushMedia(entry) {
    if (entry.win.isDestroyed() || !entry.showMedia) return;
    const m = media || { state: 'none' };
    const withCover = entry.sentKey !== (m.key || '');
    const payload = Object.assign({}, m, { cover: withCover ? cover : undefined });
    entry.sentKey = m.key || '';
    entry.win.webContents.executeJavaScript(`window.gelLive && window.gelLive.media(${JSON.stringify(payload)})`).catch(() => {});
  }

  // A look at what's playing, from the card's own question or from the island's (the helpers
  // pass on each look, see helper.js onMedia): the card shows it
  let lookedAt = -Infinity;
  function takeMedia(m) {
    if (!wanted || !config || !config.media) return;
    lookedAt = now();
    const next = m && m.state && m.state !== 'none' ? Object.assign({}, m) : { state: 'none' };
    if (next.key && (!media || media.key !== next.key)) cover = next.cover ? `data:${next.cover.mime};base64,${next.cover.data}` : null;
    delete next.cover;
    media = next;
    const targets = wins.filter(w => w.showMedia && !w.win.isDestroyed());
    if (!targets.length || targets.every(w => w.covered)) return;
    for (const w of targets) pushMedia(w);
  }
  if (helper && helper.onMedia) helper.onMedia(takeMedia);
  async function pollMedia(force = false) {
    if (mediaBusy || !config || !config.media) return;
    // The island looked a moment ago: that's already on the card
    if (!force && now() - lookedAt < 1800) return;
    const targets = wins.filter(w => w.showMedia && !w.win.isDestroyed());
    if (!targets.length || targets.every(w => w.covered)) return;
    mediaBusy = true;
    const asked = now();
    try {
      const m = await helper.call('media', { known: media && media.key ? media.key : '' }, { timeout: 10000 });
      // (a new look reaches takeMedia by itself; an answer the helpers already had doesn't)
      if (!(helper.onMedia && lookedAt >= asked)) takeMedia(m);
    } catch (err) {
      log(`now playing: ${err.message}`);
    }
    mediaBusy = false;
  }
  function startMedia() {
    stopMedia();
    if (!config || !config.media) return;
    for (const w of wins) w.sentKey = null;
    pollMedia(true);
    const tick = () => { mediaTimer = setTimer(tick, 2000); return pollMedia(); };
    mediaTimer = setTimer(tick, 2000);
  }
  function stopMedia() {
    if (mediaTimer) clearTimer(mediaTimer);
    mediaTimer = null;
  }

  // The PC is locked or its screens are asleep: nothing to draw for
  function rest(on) {
    resting = !!on;
    if (resting) for (const w of wins) setPaused(w, true); else poll();
  }
  function pause(on) {
    manualPause = !!on;
    for (const w of wins) setPaused(w, manualPause);
    changed();
    if (!manualPause) poll();
  }

  // Screens added, removed or resized: rebuild once things settle
  function onDisplays() {
    if (!wanted) return;
    if (displayTimer) clearTimer(displayTimer);
    displayTimer = setTimer(() => { displayTimer = null; return build(); }, 1500);
  }
  if (screen && screen.on) {
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, onDisplays);
  }

  return { start, stop, dropAll, pause, rest, look: poll, state, wanted: () => wanted, rebuild: build, nowPlaying: () => media };
}

module.exports = { createLive, overlaps, hwndOf };
