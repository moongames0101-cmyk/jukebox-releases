// The island: a little pill at the top centre of one screen for your music and Gel.
// One frameless, see-through window that's always on top and never takes focus. It's as big as
// the island's biggest state; the page morphs the pill inside it, and clicks go through
// everything except the pill. Gel itself tracks where the pointer is (the page says where the pill
// is): Windows' own enter/leave messages can't be trusted on a click-through window, it keeps
// saying the mouse left while it's still on the pill.
const path = require('path');

const ISLAND_W = 560;
const ISLAND_H = 240;
const ISLAND_TASKBAR_W = 900; // as the taskbar: room for Start, the pins and open apps
const MEDIA_MS = 1500;
const VOLUME_MS = 500;
const COVERED_MS = 2000;
const DISPLAY_MS = 500;
const HOVER_MS = 60;

function createIsland({ BrowserWindow, screen, helper, appDir, preload, getSettings, log = () => {}, onHover = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let win = null;
  let hidden = false;
  let displayId = null;
  let known = '';
  let noVolume = false;
  let starting = null;
  let hitRect = null;
  let inside = false;
  const timers = { media: null, volume: null, covered: null, display: null, hover: null };

  const alive = () => !!(win && !(win.isDestroyed && win.isDestroyed()));
  const send = (ch, data) => { if (alive()) { try { win.webContents.send(ch, data); } catch (_) { /* window going */ } } };
  const clear = name => { if (timers[name]) { clearTimer(timers[name]); timers[name] = null; } };

  function pickDisplay() {
    const all = screen.getAllDisplays();
    const want = String(getSettings().screen);
    return (want !== 'main' && all.find(d => String(d.id) === want)) || screen.getPrimaryDisplay();
  }
  const widthFor = d => (getSettings().taskbar ? Math.min(ISLAND_TASKBAR_W, d.bounds.width) : ISLAND_W);
  const boundsFor = d => { const w = widthFor(d); return { x: Math.round(d.bounds.x + (d.bounds.width - w) / 2), y: d.bounds.y, width: w, height: ISLAND_H }; };
  function placeOn(d) {
    displayId = String(d.id);
    if (alive()) win.setBounds(boundsFor(d));
  }

  // ---------- What's playing ----------
  async function pollMedia() {
    timers.media = null;
    if (!alive()) return;
    let media;
    try {
      media = await helper.call('media', { known });
      if (!media || typeof media !== 'object') media = { state: 'none' };
    } catch (_) { media = { state: 'none' }; }
    known = media.key && media.state !== 'none' ? media.key : '';
    if (!alive()) return;
    send('island:update', { media });
    timers.media = setTimer(pollMedia, MEDIA_MS);
  }

  // ---------- Volume (for its pop-up) ----------
  const wantVolume = () => getSettings().popups.volume && !noVolume;
  async function pollVolume() {
    timers.volume = null;
    if (!alive() || !wantVolume()) return;
    let v = null;
    try { v = await helper.call('volume', {}); } catch (_) { v = null; }
    if (v && v.ok === false && v.reason === 'no-device') { noVolume = true; return; }
    if (v && v.ok) send('island:update', { volume: { level: v.level, muted: !!v.muted } });
    if (alive() && wantVolume()) timers.volume = setTimer(pollVolume, VOLUME_MS);
  }
  function startVolume() {
    clear('volume');
    if (wantVolume()) timers.volume = setTimer(pollVolume, VOLUME_MS);
  }

  // ---------- Out of the way of full-screen games and videos ----------
  const sameScreen = (a, b) => !!(a && b && a.left === b.x && a.top === b.y && a.right === b.x + b.width && a.bottom === b.y + b.height);
  async function pollCovered() {
    timers.covered = null;
    if (!alive()) return;
    let c = null;
    try { c = await helper.call('covered', {}); } catch (_) { c = null; }
    if (!alive()) return;
    const d = screen.getAllDisplays().find(x => String(x.id) === displayId) || screen.getPrimaryDisplay();
    const mine = screen.dipToScreenRect ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
    // A maximised window isn't full screen, even when there's no taskbar and it fills the screen
    const hide = !!(c && sameScreen(c.screen, mine) && !c.zoomed && (c.whole || c.full));
    if (hide && !hidden) {
      hidden = true;
      setInside(false);
      win.hide();
    } else if (!hide) {
      if (hidden) { hidden = false; win.showInactive(); }
      win.setAlwaysOnTop(true, 'screen-saver');
    }
    timers.covered = setTimer(pollCovered, COVERED_MS);
  }

  // ---------- Where the pointer is ----------
  function setInside(now) {
    if (now === inside) return;
    inside = now;
    if (alive()) win.setIgnoreMouseEvents(!now);
    send('island:hover', { inside: now });
    try { onHover(now); } catch (_) { /* not important */ }
  }
  function pollHover() {
    timers.hover = null;
    if (!alive()) return;
    if (!hidden && hitRect && screen.getCursorScreenPoint) {
      const p = screen.getCursorScreenPoint();
      const b = win.getBounds();
      const x = p.x - b.x;
      const y = p.y - b.y;
      setInside(x >= hitRect.x && y >= hitRect.y && x < hitRect.x + hitRect.width && y < hitRect.y + hitRect.height);
    }
    timers.hover = setTimer(pollHover, HOVER_MS);
  }
  // The page says where the pill is (and a little around it), in the window
  function hit(rect) { hitRect = rect; }

  // ---------- Screens being added, removed or rearranged ----------
  function onDisplays() {
    clear('display');
    timers.display = setTimer(() => { timers.display = null; if (alive()) placeOn(pickDisplay()); }, DISPLAY_MS);
  }
  const SCREEN_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];

  async function start() {
    if (alive() || starting) return starting;
    starting = (async () => {
      const d = pickDisplay();
      displayId = String(d.id);
      hidden = false;
      known = '';
      noVolume = false;
      inside = false;
      const w = new BrowserWindow(Object.assign(boundsFor(d), {
        frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
        fullscreenable: false, focusable: false, skipTaskbar: true, type: 'toolbar', alwaysOnTop: true, hasShadow: false, show: false,
        backgroundColor: '#00000000', title: 'Gel island',
        webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
      }));
      win = w;
      w.on('closed', () => { if (win === w) win = null; });
      if (w.webContents && w.webContents.on) {
        w.webContents.on('render-process-gone', () => {
          log('the island stopped; starting it again');
          if (win === w) { drop(); setTimer(() => { if (getSettings().on) start(); }, 2000); }
        });
      }
      await w.loadFile(path.join(appDir, 'src', 'island', 'island.html'));
      if (win !== w || !alive()) return;
      w.setAlwaysOnTop(true, 'screen-saver');
      w.setIgnoreMouseEvents(true);
      w.setBounds(boundsFor(d));
      w.showInactive();
      send('island:update', { settings: getSettings() });
      for (const ev of SCREEN_EVENTS) screen.on(ev, onDisplays);
      timers.media = setTimer(pollMedia, MEDIA_MS);
      timers.covered = setTimer(pollCovered, COVERED_MS);
      timers.hover = setTimer(pollHover, HOVER_MS);
      startVolume();
    })().finally(() => { starting = null; });
    return starting;
  }

  // Right now, for quitting: Gel mustn't wait on the island
  function drop() {
    for (const name of Object.keys(timers)) clear(name);
    for (const ev of SCREEN_EVENTS) screen.removeListener(ev, onDisplays);
    const w = win;
    win = null;
    hidden = false;
    displayId = null;
    inside = false;
    if (w && !(w.isDestroyed && w.isDestroyed())) { try { w.destroy(); } catch (_) { /* gone */ } }
  }

  async function stop() { drop(); }

  // Settings changed: move if the screen changed, start asking about the volume again
  function refresh() {
    if (!alive()) return;
    noVolume = false;
    placeOn(pickDisplay());
    startVolume();
    send('island:update', { settings: getSettings() });
  }

  function popup(kind, data) { send('island:popup', { kind, data: data || {} }); }
  function tell(data) { send('island:update', data); }

  function state() {
    return { shown: alive() && !hidden, hidden, bounds: alive() ? win.getBounds() : null, screenId: displayId };
  }

  // Replying from the island: it takes the keyboard while you type, then gives it back
  function typing(on) {
    if (!alive()) return false;
    try {
      win.setFocusable(!!on);
      if (on) { win.setIgnoreMouseEvents(false); win.focus(); win.webContents.focus(); }
    } catch (_) { return false; }
    return true;
  }

  return { start, stop, drop, refresh, hit, popup, tell, state, typing };
}

module.exports = { createIsland, ISLAND_W, ISLAND_H, ISLAND_TASKBAR_W };
