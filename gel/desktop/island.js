// The island: a little pill at the top centre of one screen for your music and Gel (as the
// taskbar, one on every screen, since Windows' taskbar is gone from all of them).
// Each is a frameless, see-through window that's always on top and never takes focus. It's as big as
// the island's biggest state; the page morphs the pill inside it, and clicks go through
// everything except the pill. Gel itself tracks where the pointer is (the page says where the pill
// is): Windows' own enter/leave messages can't be trusted on a click-through window, it keeps
// saying the mouse left while it's still on the pill.
const path = require('path');

const ISLAND_W = 560;
const ISLAND_H = 240;
const ISLAND_TASKBAR_W = 900; // as the taskbar: room for Start, the pins and open apps
const ISLAND_TASKBAR_H = 330; // and for window previews under the apps
const MEDIA_MS = 1500;
const VOLUME_MS = 500;
const COVERED_MS = 2000;
const DISPLAY_MS = 500;
const HOVER_MS = 60;

// Each island's page is asked every 10 seconds whether it's there; one that hasn't answered for
// 25 seconds (or that Windows says isn't responding for 5) is replaced, on its own screen only
const PING_MS = 10000;
const STUCK_MS = 25000;
const UNRESPONSIVE_MS = 5000;
// A page that hasn't finished opening after 20 seconds is given up on and opened again
const OPEN_MS = 20000;
const RETRY_MS = 3000;
// The longest a button held down on the island keeps it clickable (dragging an app along the dock)
const PRESS_MS = 20000;

function createIsland({ BrowserWindow, screen, helper, appDir, preload, getSettings, log = () => {}, onHover = () => {}, onDrew = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  // One pane per screen it's on: { win, displayId, hidden, hitRect, inside }. The main one is on
  // the screen chosen in the Island tab: pop-ups and notifications show there.
  const panes = new Map();
  let mainId = null;
  let running = false;
  let starting = null;
  let known = '';
  let noVolume = false;
  let anyInside = false;
  const timers = { media: null, volume: null, covered: null, display: null, hover: null, ping: null, soon: null, retry: null };

  const alive = p => !!(p && p.win && !(p.win.isDestroyed && p.win.isDestroyed()));
  const live = () => [...panes.values()].filter(p => alive(p) && p.ready);
  const main = () => panes.get(mainId) || null;
  const sendTo = (p, ch, data) => { if (alive(p)) { try { p.win.webContents.send(ch, data); } catch (_) { /* window going */ } } };
  const broadcast = (ch, data) => { for (const p of live()) sendTo(p, ch, data); };
  const clear = name => { if (timers[name]) { clearTimer(timers[name]); timers[name] = null; } };
  const paneOf = sender => (sender ? [...panes.values()].find(p => alive(p) && p.win.webContents === sender) || null : main());

  function pickDisplay() {
    const all = screen.getAllDisplays();
    const want = String(getSettings().screen);
    return (want !== 'main' && all.find(d => String(d.id) === want)) || screen.getPrimaryDisplay();
  }
  // The chosen screen first; as the taskbar, every other screen too
  function wanted() {
    const m = pickDisplay();
    if (!getSettings().taskbar) return [m];
    return [m].concat(screen.getAllDisplays().filter(d => String(d.id) !== String(m.id)));
  }
  const widthFor = d => (getSettings().taskbar ? Math.min(ISLAND_TASKBAR_W, d.bounds.width) : ISLAND_W);
  const boundsFor = d => { const w = widthFor(d); return { x: Math.round(d.bounds.x + (d.bounds.width - w) / 2), y: d.bounds.y, width: w, height: getSettings().taskbar ? ISLAND_TASKBAR_H : ISLAND_H }; };

  // ---------- The windows ----------
  async function openPane(d) {
    const p = { win: null, displayId: String(d.id), hidden: false, hitRect: null, inside: false, pressedAt: 0, ready: false, lastPong: now(), stuck: null };
    panes.set(p.displayId, p);
    const w = new BrowserWindow(Object.assign(boundsFor(d), {
      frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, focusable: false, skipTaskbar: true, type: 'toolbar', alwaysOnTop: true, hasShadow: false, show: false,
      backgroundColor: '#00000000', title: 'Gel island',
      // Throttling is left on: without it, on a window that takes no focus, Electron loses every click
      // once it has been hidden and shown again or the screens have slept (electron/electron#56379)
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    }));
    p.win = w;
    w.on('closed', () => { if (panes.get(p.displayId) === p && p.win === w) panes.delete(p.displayId); });
    // Windows says the page isn't responding: a few seconds to recover, then a new one
    w.on('unresponsive', () => {
      if (p.stuck) return;
      p.stuck = setTimer(() => { p.stuck = null; replace(p, 'is not responding'); }, UNRESPONSIVE_MS);
    });
    w.on('responsive', () => { if (p.stuck) { clearTimer(p.stuck); p.stuck = null; } });
    if (w.webContents && w.webContents.on) {
      w.webContents.on('render-process-gone', () => {
        log('the island stopped; starting it again');
        closePane(p);
        setTimer(() => { if (running && getSettings().on) sync(); }, 2000);
      });
    }
    let slow = null;
    try {
      await Promise.race([w.loadFile(path.join(appDir, 'src', 'island', 'island.html')), new Promise((_r, no) => { slow = setTimer(() => no(new Error('its page took too long to open')), OPEN_MS); })]);
    } catch (err) {
      if (p.win !== w) return; // closed or replaced meanwhile
      log(`the island didn't open (${err.message}); trying again`);
      closePane(p);
      again();
      return;
    } finally { if (slow) clearTimer(slow); }
    if (!running || p.win !== w || !alive(p)) return;
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setIgnoreMouseEvents(true);
    const here = screen.getAllDisplays().find(x => String(x.id) === p.displayId) || d;
    w.setBounds(boundsFor(here));
    w.showInactive();
    p.ready = true;
    p.lastPong = now();
    sendTo(p, 'island:update', { settings: getSettings() });
    if (main() === p) sendVolume(p);
    known = ''; // so the next look at what's playing sends the cover to this one too
  }
  function closePane(p) {
    if (p.stuck) { clearTimer(p.stuck); p.stuck = null; }
    if (panes.get(p.displayId) === p) panes.delete(p.displayId);
    const w = p.win;
    p.win = null;
    if (p.inside) { p.inside = false; hoverChanged(); }
    if (w && !(w.isDestroyed && w.isDestroyed())) { try { w.destroy(); } catch (_) { /* gone */ } }
  }
  // An island is missing: another go in a few seconds
  function again() {
    if (timers.retry) return;
    timers.retry = setTimer(() => { timers.retry = null; if (running) return sync().catch(err => log(`island: ${err.message}`)); }, RETRY_MS);
  }
  // Make the windows match the screens: move or close the ones not wanted, open the missing ones
  async function sync() {
    if (!running) return;
    const want = wanted();
    mainId = String(want[0].id);
    const spare = [...panes.values()].filter(p => !want.some(d => String(d.id) === p.displayId));
    const opening = [];
    for (const d of want) {
      const id = String(d.id);
      let p = panes.get(id);
      if (!p && spare.length) {
        // Reuse a window from a screen that's gone (or no longer wanted) rather than open another
        p = spare.shift();
        panes.delete(p.displayId);
        p.displayId = id;
        panes.set(id, p);
      }
      if (p) { if (alive(p)) p.win.setBounds(boundsFor(d)); } else opening.push(openPane(d));
    }
    for (const p of spare) closePane(p);
    await Promise.all(opening);
  }

  // ---------- What's playing (every island shows it) ----------
  async function pollMedia() {
    timers.media = null;
    if (!running) return;
    let media;
    try {
      media = await helper.call('media', { known });
      if (!media || typeof media !== 'object') media = { state: 'none' };
    } catch (_) { media = { state: 'none' }; }
    known = media.key && media.state !== 'none' ? media.key : '';
    if (!running) return;
    broadcast('island:update', { media });
    timers.media = setTimer(pollMedia, MEDIA_MS);
  }

  // ---------- Volume (for its pop-up, on the main island) ----------
  // The helper watches the volume itself and says when it changes ('volume' news); a helper that
  // can't is asked every half a second instead
  const wantVolume = () => getSettings().popups.volume && !noVolume;
  let volumeWatch = 'off'; // 'off' | 'on' | 'failed'
  let lastVolume = null;
  const sendVolume = p => { if (lastVolume && lastVolume.ok) sendTo(p, 'island:update', { volume: { level: lastVolume.level, muted: !!lastVolume.muted } }); };
  if (helper.on) {
    helper.on('volume', v => {
      if (!running || volumeWatch !== 'on' || !getSettings().popups.volume || !v || typeof v !== 'object') return;
      lastVolume = v.ok && typeof v.level === 'number' ? v : null;
      sendVolume(main());
    });
  }
  async function pollVolume() {
    timers.volume = null;
    if (!running || !wantVolume()) return;
    let v = null;
    try { v = await helper.call('volume', {}); } catch (_) { v = null; }
    if (v && v.ok === false && v.reason === 'no-device') { noVolume = true; return; }
    if (v && v.ok) sendTo(main(), 'island:update', { volume: { level: v.level, muted: !!v.muted } });
    if (running && wantVolume()) timers.volume = setTimer(pollVolume, VOLUME_MS);
  }
  function startVolume() {
    clear('volume');
    const want = running && getSettings().popups.volume;
    if (helper.keep && helper.on && volumeWatch !== 'failed') {
      if (want === (volumeWatch === 'on')) return;
      volumeWatch = want ? 'on' : 'off';
      if (!want) lastVolume = null;
      helper.keep('volume-watch', { on: want }).catch(err => {
        log(`island: watching the volume: ${err.message}`);
        // A helper starting afresh is asked again by itself (it's kept on); one that doesn't
        // know how means asking every half a second instead
        if (!/Unknown request/.test(err.message)) return;
        volumeWatch = 'failed';
        startVolume();
      });
      return;
    }
    if (wantVolume() && running) timers.volume = setTimer(pollVolume, VOLUME_MS);
  }

  // ---------- Out of the way of full-screen games and videos (on their own screen) ----------
  const sameScreen = (a, b) => !!(a && b && a.left === b.x && a.top === b.y && a.right === b.x + b.width && a.bottom === b.y + b.height);
  // With news from Windows (a full-screen app opening or closing, windows changing) the check
  // runs at once, and the regular check only every 8 seconds instead of every 2
  const COVERED_WATCHING_MS = 8000;
  const coveredEvery = () => (helper.watching && helper.watching() ? COVERED_WATCHING_MS : COVERED_MS);
  let coveredBusy = false;
  let coveredAgain = false;
  function checkSoon() {
    if (!running || timers.soon) return;
    timers.soon = setTimer(() => { timers.soon = null; clear('covered'); return pollCovered(); }, 120);
  }
  if (helper.on) { helper.on('covered-maybe', checkSoon); helper.on('windows-changed', checkSoon); }
  async function pollCovered() {
    timers.covered = null;
    if (!running) return;
    if (coveredBusy) { coveredAgain = true; return; }
    coveredBusy = true;
    let c = null;
    try { c = await helper.call('covered', {}); } catch (_) { c = null; } finally { coveredBusy = false; }
    if (!running) return;
    const all = screen.getAllDisplays();
    for (const p of live()) {
      const d = all.find(x => String(x.id) === p.displayId);
      if (!d) continue;
      const mine = screen.dipToScreenRect ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
      // A maximised window isn't full screen, even when there's no taskbar and it fills the screen
      const hide = !!(c && sameScreen(c.screen, mine) && !c.zoomed && (c.whole || c.full));
      if (hide && !p.hidden) {
        log(`island on screen ${p.displayId} hidden: a full-screen window is in front`);
        p.hidden = true;
        setInside(p, false);
        p.win.hide();
      } else if (!hide) {
        if (p.hidden) { p.hidden = false; p.win.showInactive(); log(`island on screen ${p.displayId} back`); }
        p.win.setAlwaysOnTop(true, 'screen-saver');
        // Said again in case Windows lost track of it: clicks land here only while the pointer is on it
        p.win.setIgnoreMouseEvents(!p.inside);
      }
    }
    clear('covered');
    timers.covered = setTimer(pollCovered, coveredEvery());
    if (coveredAgain) { coveredAgain = false; checkSoon(); }
  }

  // ---------- Islands that fix themselves ----------
  function replace(p, why) {
    if (!alive(p)) return;
    log(`island on screen ${p.displayId} ${why}; starting it again`);
    closePane(p);
    setTimer(() => { if (running && getSettings().on) sync().catch(err => log(`island: ${err.message}`)); }, 1000);
  }
  function pingAll() {
    timers.ping = null;
    if (!running) return;
    const t = now();
    for (const p of live()) {
      if (t - p.lastPong > STUCK_MS) replace(p, 'stopped answering');
      else sendTo(p, 'island:ping', t);
    }
    timers.ping = setTimer(pingAll, PING_MS);
  }
  // A page answering (only from an island's own page)
  function pong(sender) {
    const p = sender ? [...panes.values()].find(x => alive(x) && x.win.webContents === sender) : null;
    if (p) p.lastPong = now();
  }

  // ---------- Where the pointer is ----------
  function hoverChanged() {
    const inside = [...panes.values()].some(p => p.inside);
    if (inside === anyInside) return;
    anyInside = inside;
    try { onHover(inside); } catch (_) { /* not important */ }
  }
  function setInside(p, now) {
    if (now === p.inside) return;
    p.inside = now;
    if (alive(p)) p.win.setIgnoreMouseEvents(!now);
    sendTo(p, 'island:hover', { inside: now });
    hoverChanged();
  }
  function pollHover() {
    timers.hover = null;
    if (!running) return;
    // Only asks where the pointer is while an island is showing
    const showing = live().filter(p => !p.hidden && p.hitRect);
    const pt = showing.length && screen.getCursorScreenPoint ? screen.getCursorScreenPoint() : null;
    for (const p of showing) {
      if (!pt) continue;
      const b = p.win.getBounds();
      const x = pt.x - b.x;
      const y = pt.y - b.y;
      const r = p.hitRect;
      const on = x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height;
      // While a button is held down on it, it stays clickable, or it would never hear it come up
      if (!on && p.pressedAt && now() - p.pressedAt < PRESS_MS) continue;
      if (!on) p.pressedAt = 0;
      setInside(p, on);
    }
    timers.hover = setTimer(pollHover, HOVER_MS);
  }
  // A page says where its pill is (and a little around it), in its window
  function hit(rect, sender) { const p = paneOf(sender); if (p) p.hitRect = rect; }

  // A page says a mouse button went down on it, or came up
  function press(on, sender) { const p = paneOf(sender); if (p) p.pressedAt = on ? now() : 0; }
  // A page says whether it got a new picture just now (see pulse.js); one that's hidden doesn't count
  function drew(ok, sender) {
    const p = sender ? [...panes.values()].find(x => alive(x) && x.win.webContents === sender) : null;
    if (p && p.ready && !p.hidden) onDrew(ok);
  }

  // ---------- Screens being added, removed or rearranged ----------
  function onDisplays() {
    clear('display');
    timers.display = setTimer(() => { timers.display = null; return sync(); }, DISPLAY_MS);
  }
  const SCREEN_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];

  async function start() {
    if (running || starting) return starting;
    starting = (async () => {
      running = true;
      known = '';
      noVolume = false;
      anyInside = false;
      for (const ev of SCREEN_EVENTS) screen.on(ev, onDisplays);
      timers.media = setTimer(pollMedia, MEDIA_MS);
      timers.covered = setTimer(pollCovered, COVERED_MS);
      timers.hover = setTimer(pollHover, HOVER_MS);
      timers.ping = setTimer(pingAll, PING_MS);
      startVolume();
      // (everything above runs whether or not a page opens, so a slow or failed one never leaves the others dead)
      try { await sync(); } catch (err) { log(`island: ${err.message}`); again(); }
    })().finally(() => { starting = null; });
    return starting;
  }

  // Right now, for quitting: Gel mustn't wait on the island
  function drop() {
    running = false;
    for (const name of Object.keys(timers)) clear(name);
    startVolume();
    for (const ev of SCREEN_EVENTS) screen.removeListener(ev, onDisplays);
    for (const p of [...panes.values()]) closePane(p);
    panes.clear();
    mainId = null;
    anyInside = false;
  }

  async function stop() { drop(); }

  // Settings changed: move (or add and remove islands), start asking about the volume again
  function refresh() {
    if (!running) return;
    noVolume = false;
    sync().catch(err => log(`island: ${err.message}`));
    startVolume();
    broadcast('island:update', { settings: getSettings() });
  }

  // Pop-ups and notifications on the main island; other news (the wallpaper, OLED care) on all
  function popup(kind, data) { sendTo(main(), 'island:popup', { kind, data: data || {} }); }
  function tell(data) {
    if (data && (data.note || data.attention)) sendTo(main(), 'island:update', data);
    else broadcast('island:update', data);
  }

  function state() {
    const p = main();
    const shown = alive(p);
    return { shown: shown && !p.hidden, hidden: shown ? p.hidden : false, bounds: shown ? p.win.getBounds() : null, screenId: shown ? p.displayId : null };
  }
  // The screen an island is on (for its dock to list that screen's windows first)
  function screenOf(sender) {
    const p = sender ? [...panes.values()].find(x => alive(x) && x.win.webContents === sender) : null;
    const d = p && screen.getAllDisplays().find(x => String(x.id) === p.displayId);
    return d ? d.bounds : null;
  }

  // Replying from the island: the one you're typing on takes the keyboard, then gives it back
  function typing(on, sender) {
    const p = paneOf(sender);
    if (!alive(p)) return false;
    try {
      p.win.setFocusable(!!on);
      if (on) { p.win.focus(); p.win.webContents.focus(); }
      // It has the keyboard now (or not any more); the mouse is still up to where the pointer is
      p.win.setIgnoreMouseEvents(!p.inside);
    } catch (_) { return false; }
    return true;
  }

  return { start, stop, drop, refresh, hit, press, drew, popup, tell, state, typing, screenOf, pong, count: () => live().length };
}

module.exports = { createIsland, ISLAND_W, ISLAND_H, ISLAND_TASKBAR_W, ISLAND_TASKBAR_H };
