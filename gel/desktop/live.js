// The animated wallpaper: one borderless window per screen, tucked behind the desktop icons.
// Each window shows the picture Gel made plus moving particles, a slow glow and an optional clock
// (src/desktop/live.html). If Explorer restarts or a screen is added, Gel puts them back.

const path = require('path');
const { pathToFileURL } = require('url');

function hwndOf(win) {
  const buf = win.getNativeWindowHandle();
  return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
}

const overlaps = (a, r) => !!r && a.x < r.right && a.x + a.width > r.left && a.y < r.bottom && a.y + a.height > r.top
  && Math.min(a.x + a.width, r.right) - Math.max(a.x, r.left) >= a.width * 0.9
  && Math.min(a.y + a.height, r.bottom) - Math.max(a.y, r.top) >= a.height * 0.9;

function createLive({ BrowserWindow, screen, helper, appDir, attachHow = '', onChange = () => {}, log = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const page = path.join(appDir, 'src', 'desktop', 'live.html');
  let wins = [];
  let config = null;
  let wanted = false;
  let building = null;
  let mode = null;
  let error = null;
  let manualPause = false;
  let failures = 0;
  let retryTimer = null;
  let pollTimer = null;
  let displayTimer = null;
  let polling = false;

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
    const entry = { win, display: display.id, rect: screen.dipToScreenRect ? screen.dipToScreenRect(null, b) : b, purposely: false, covered: false };
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.on('closed', () => {
      if (entry.purposely) return;
      wins = wins.filter(x => x !== entry);
      log('animated wallpaper window closed by Windows (Explorer may have restarted)');
      changed();
      scheduleRetry('the desktop restarted');
    });
    await win.loadFile(page, { hash });
    return entry;
  }

  async function build() {
    if (building) return building;
    building = (async () => {
      closeAll();
      if (!wanted || !config) { changed(); return; }
      const hash = encodeURIComponent(JSON.stringify(Object.assign({}, config, { img: pathToFileURL(config.image).href + '?v=' + Date.now() })));
      try {
        const made = [];
        for (const d of screen.getAllDisplays()) {
          const entry = await makeWindow(d, hash);
          made.push(entry);
          wins.push(entry);
          const r = entry.rect;
          mode = await helper.call('attach', { hwnd: hwndOf(entry.win), x: r.x, y: r.y, w: r.width, h: r.height, how: attachHow });
          entry.win.showInactive();
        }
        error = null;
        failures = 0;
        if (wanted) startPolling();
        else closeAll();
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

  async function stop() {
    const wasRunning = wins.length > 0;
    wanted = false;
    if (retryTimer) { clearTimer(retryTimer); retryTimer = null; }
    if (building) { try { await building; } catch (_) { /* ignore */ } }
    stopPolling();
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
      let cover = { full: false, rect: null };
      if (!manualPause && config && config.pauseCovered) cover = await helper.call('covered', {}, { timeout: 8000 });
      for (const w of wins) setPaused(w, manualPause || !!cover.full || overlaps(w.rect, cover.rect));
    } catch (_) { /* try again next time */ }
    polling = false;
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(poll, 2500);
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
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

  return { start, stop, pause, state, wanted: () => wanted, rebuild: build };
}

module.exports = { createLive, overlaps };
