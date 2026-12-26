// Yui on the desktop: a small see-through window that sits on the taskbar's top edge, always on
// top and never taking focus. The window is only as big as she is, so nothing else is covered;
// clicks go through it everywhere except on her own shape. The page (src/companion) plays her
// pictures and decides what she does; this file knows where she is: it carries her when you drag
// her, lets her drop, flies her to another spot and keeps her on the screen.
const path = require('path');
const { VIEW } = require('../src/companion/frames.js');

const HEADROOM = 70;         // pixels above her for what she says
const HOVER_MS = 60;         // where the pointer is: this often while you're using the PC
const HOVER_IDLE_MS = 150;   // and this often while you aren't
const COVERED_MS = 2000;
const COVERED_WATCHING_MS = 8000;
const DISPLAY_MS = 500;
const TICK_MS = 16;
const AWAY_S = 240;          // without you for this long, she dozes off
const NEAR = 700;            // pixels: she looks towards the mouse when it's this close
const GRAVITY = 2800;        // pixels a second a second
// The page is asked every 10 seconds whether it's there; one that hasn't answered for 25 seconds
// (or that Windows says isn't responding for 5) is replaced
const PING_MS = 10000;
const STUCK_MS = 25000;
const UNRESPONSIVE_MS = 5000;
const OPEN_MS = 20000;       // a page that hasn't opened after this long is given up on and opened again
const PRESS_MS = 20000;      // the longest a button held down on her keeps her clickable

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function createCompanion({ BrowserWindow, screen, helper, appDir, preload, getSettings, saveSpot = () => {}, idleSeconds = () => 0, log = () => {}, onDrew = () => {}, random = Math.random, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  let win = null, ready = false, running = false, starting = null;
  let hidden = false, inside = false, away = false, lastPong = 0, stuck = null;
  let at = null;             // { x, y }: the middle of her and the floor under her, on the desktop
  let doing = 'sit';         // 'sit' | 'held' | 'fall' | 'fly'
  let move = null, mouse = null, pressedAt = 0, resting = false;
  const timers = { hover: null, covered: null, display: null, tick: null, ping: null, soon: null, retry: null };

  const alive = () => !!(win && !(win.isDestroyed && win.isDestroyed()));
  const send = (ch, data) => { if (alive() && ready) { try { win.webContents.send(ch, data); } catch (_) { /* window going */ } } };
  const clear = name => { if (timers[name]) { clearTimer(timers[name]); timers[name] = null; } };
  const mine = sender => alive() && (!sender || win.webContents === sender);

  // ---------- Where she is ----------
  const scale = () => getSettings().size / VIEW.sit;
  const size = () => ({ width: Math.ceil(VIEW.w * scale()), height: Math.ceil(VIEW.h * scale()) + HEADROOM });
  const half = () => VIEW.body / 2 * scale(); // half of her width, without the wings and tail
  function display() {
    const all = screen.getAllDisplays(), want = String(getSettings().screen);
    return (want !== 'main' && all.find(d => String(d.id) === want)) || screen.getPrimaryDisplay();
  }
  const area = d => d.workArea || d.bounds;
  const floorOf = d => area(d).y + area(d).height;
  function span(d) { const a = area(d), h = Math.min(half() + 8, a.width / 2); return { lo: a.x + h, hi: a.x + a.width - h }; }
  function put(p) {
    at = p;
    if (!alive()) return;
    const s = size();
    win.setBounds({ x: Math.round(p.x - VIEW.cx * scale()), y: Math.round(p.y) - s.height, width: s.width, height: s.height });
  }
  function settle() {
    const d = display(), { lo, hi } = span(d);
    put({ x: lo + (hi - lo) * getSettings().spot, y: floorOf(d) });
  }
  function remember(d, x) {
    const { lo, hi } = span(d), keepMain = getSettings().screen === 'main' && String(d.id) === String(screen.getPrimaryDisplay().id);
    try { saveSpot({ screen: keepMain ? 'main' : String(d.id), spot: hi > lo ? clamp((x - lo) / (hi - lo), 0, 1) : 0.5 }); } catch (err) { log(`companion: ${err.message}`); }
  }

  // ---------- Carrying, dropping and flying ----------
  function tick() {
    timers.tick = null;
    if (!running || !alive() || doing === 'sit') return;
    const t = now(), dt = clamp((t - move.last) / 1000, 0, 0.05); move.last = t;
    if (doing === 'held') {
      const p = screen.getCursorScreenPoint(), d = screen.getDisplayNearestPoint ? screen.getDisplayNearestPoint(p) : display(), b = d.bounds;
      const x = clamp(p.x + move.dx, b.x, b.x + b.width), y = clamp(p.y + move.dy, b.y + getSettings().size * 0.6, floorOf(d) + 4);
      // Which way she swings, from how fast she's being carried
      const v = dt > 0 ? clamp((x - at.x) / dt / 1100, -1, 1) : 0;
      move.swing += (v - move.swing) * Math.min(1, dt * 8);
      if (Math.abs(move.swing - move.told) > 0.04 || (move.told && Math.abs(move.swing) < 0.01)) { move.told = Math.abs(move.swing) < 0.01 ? 0 : move.swing; send('companion:tell', { swing: move.told }); }
      if (x !== at.x || y !== at.y) put({ x, y });
    } else if (doing === 'fall') {
      move.v += GRAVITY * dt;
      const y = Math.min(move.floor, at.y + move.v * dt), x = at.x + (move.x - at.x) * Math.min(1, dt * 9);
      put({ x: y >= move.floor ? move.x : x, y });
      if (y >= move.floor) return land(move.display);
    } else if (doing === 'fly') {
      move.k = Math.min(1, move.k + dt / move.seconds);
      const k = move.k, e = k * k * (3 - 2 * k);
      put({ x: move.from + (move.to - move.from) * e, y: move.floor - Math.sin(Math.PI * k) * move.up });
      if (k >= 1) return land(move.display);
    }
    timers.tick = setTimer(tick, TICK_MS);
  }
  function go(what, how) { doing = what; move = Object.assign({ last: now() }, how); clear('tick'); timers.tick = setTimer(tick, TICK_MS); }
  function land(d) { doing = 'sit'; move = null; clear('tick'); remember(d, at.x); send('companion:tell', { landed: true }); }

  // From the page: you've picked her up, or let go of her
  function grab(on, sender) {
    if (!running || !mine(sender) || !at) return;
    if (on) {
      if (doing === 'held') return;
      if (getSettings().through) { send('companion:tell', { landed: true }); return; }
      const p = screen.getCursorScreenPoint();
      go('held', { dx: at.x - p.x, dy: at.y - p.y, swing: 0, told: 0 });
      return;
    }
    if (doing !== 'held') return;
    const middle = { x: Math.round(at.x), y: Math.round(at.y - getSettings().size / 2) };
    const d = screen.getDisplayNearestPoint ? screen.getDisplayNearestPoint(middle) : display(), { lo, hi } = span(d);
    go('fall', { v: 0, floor: floorOf(d), x: clamp(at.x, lo, hi), display: d });
    if (at.y > floorOf(d)) put({ x: at.x, y: floorOf(d) });
  }
  // From the page: her wings are out, she'd like to be somewhere else
  function fly(sender) {
    if (!running || !mine(sender) || !at || doing === 'fly') return;
    if (doing !== 'sit' || hidden) { send('companion:tell', { landed: true }); return; }
    const d = display(), { lo, hi } = span(d), least = Math.min(240, (hi - lo) * 0.3);
    let to = lo + (hi - lo) * random();
    for (let i = 0; i < 8 && Math.abs(to - at.x) < least; i++) to = lo + (hi - lo) * random();
    const far = Math.abs(to - at.x);
    go('fly', { k: 0, from: at.x, to, floor: floorOf(d), up: Math.min(170, 50 + far * 0.1), seconds: clamp(far / 430, 0.9, 3.4) / getSettings().speed, display: d });
  }

  // ---------- The window ----------
  async function open() {
    const s = size();
    const w = new BrowserWindow({
      x: 0, y: 0, width: s.width, height: s.height,
      frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, focusable: false, skipTaskbar: true, type: 'toolbar', alwaysOnTop: true, hasShadow: false, show: false,
      backgroundColor: '#00000000', title: 'Gel companion',
      // Throttling is left on: without it, on a window that takes no focus, Electron loses every click
      // once it has been hidden and shown again or the screens have slept (electron/electron#56379)
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win = w; ready = false; inside = false; hidden = false; doing = 'sit'; mouse = null; pressedAt = 0;
    w.on('closed', () => { if (win === w) { win = null; ready = false; } });
    w.on('unresponsive', () => { if (!stuck) stuck = setTimer(() => { stuck = null; replace('is not responding'); }, UNRESPONSIVE_MS); });
    w.on('responsive', () => { if (stuck) { clearTimer(stuck); stuck = null; } });
    if (w.webContents && w.webContents.on) w.webContents.on('render-process-gone', () => { if (win === w) replace('stopped'); });
    let slow = null;
    try {
      await Promise.race([w.loadFile(path.join(appDir, 'src', 'companion', 'companion.html')), new Promise((_r, no) => { slow = setTimer(() => no(new Error('took too long')), OPEN_MS); })]);
    } catch (err) {
      if (running && win === w) replace(`didn't open (${err.message})`);
      return;
    } finally { if (slow) clearTimer(slow); }
    if (!running || win !== w || !alive()) return;
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setIgnoreMouseEvents(true);
    ready = true; lastPong = now();
    settle();
    send('companion:tell', { settings: getSettings(), scale: scale(), away });
    w.showInactive();
  }
  function close() {
    if (stuck) { clearTimer(stuck); stuck = null; }
    clear('tick');
    const w = win; win = null; ready = false; inside = false; doing = 'sit'; move = null;
    if (w && !(w.isDestroyed && w.isDestroyed())) { try { w.destroy(); } catch (_) { /* gone */ } }
  }
  function replace(why) {
    log(`the companion ${why}; starting it again`);
    close();
    clear('retry');
    timers.retry = setTimer(() => { timers.retry = null; if (running && !win) open().catch(err => log(`companion: ${err.message}`)); }, 2000);
  }
  function ping() {
    timers.ping = null;
    if (!running) return;
    if (alive() && ready) { if (now() - lastPong > STUCK_MS) replace('stopped answering'); else send('companion:ping', now()); }
    timers.ping = setTimer(ping, PING_MS);
  }

  // ---------- The pointer ----------
  function setInside(on) {
    if (on === inside) return;
    inside = on;
    if (alive()) win.setIgnoreMouseEvents(!on);
  }
  function hover() {
    timers.hover = null;
    if (!running) return;
    let idle = 0; try { idle = Number(idleSeconds()) || 0; } catch (_) { idle = 0; }
    const gone = idle >= AWAY_S;
    if (gone !== away) { away = gone; send('companion:tell', { away }); }
    if (alive() && ready && !hidden && doing !== 'held') {
      const p = screen.getCursorScreenPoint(), b = win.getBounds(), x = p.x - b.x, y = p.y - b.y;
      const over = x >= 0 && y >= 0 && x < b.width && y < b.height;
      if (!over && !(pressedAt && now() - pressedAt < PRESS_MS)) { pressedAt = 0; setInside(false); }
      const near = over || (Math.abs(p.x - at.x) < NEAR && Math.abs(p.y - at.y) < NEAR);
      if (near) { if (!mouse || mouse.x !== x || mouse.y !== y) { mouse = { x, y }; send('companion:mouse', { x, y, over }); } } else if (mouse) { mouse = null; send('companion:mouse', null); }
    }
    timers.hover = setTimer(hover, idle > 30 ? HOVER_IDLE_MS : HOVER_MS);
  }
  // From the page: whether the pointer is on her, not just in her window
  function over(on, sender) { if (mine(sender) && doing !== 'held') setInside(!!on && !!mouse && !hidden && !getSettings().through); }
  // From the page: a mouse button went down on her, or came up
  function press(on, sender) { if (mine(sender)) pressedAt = on ? now() : 0; }

  // ---------- Out of the way of full-screen games and videos ----------
  const sameScreen = (a, b) => !!(a && b && a.left === b.x && a.top === b.y && a.right === b.x + b.width && a.bottom === b.y + b.height);
  function soon() { if (running && !timers.soon) timers.soon = setTimer(() => { timers.soon = null; clear('covered'); return covered(); }, 120); }
  if (helper.on) { helper.on('covered-maybe', soon); helper.on('windows-changed', soon); }
  let asking = false;
  async function covered() {
    timers.covered = null;
    if (!running || asking) return;
    asking = true;
    let c = null;
    try { c = await helper.call('covered', {}); } catch (_) { c = null; } finally { asking = false; }
    if (!running) return;
    if (alive() && ready && doing === 'sit') {
      const d = display(), b = screen.dipToScreenRect ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
      // A maximised window isn't full screen, even when there's no taskbar and it fills the screen
      const hide = !!(c && sameScreen(c.screen, b) && !c.zoomed && (c.whole || c.full));
      if (hide && !hidden) { hidden = true; mouse = null; pressedAt = 0; setInside(false); send('companion:tell', { paused: true }); win.hide(); } else if (!hide) {
        if (hidden) { hidden = false; mouse = null; settle(); win.showInactive(); send('companion:tell', { paused: resting }); }
        win.setAlwaysOnTop(true, 'screen-saver');
        win.setIgnoreMouseEvents(!inside); // said again in case Windows lost track of it
      }
    }
    clear('covered');
    timers.covered = setTimer(covered, helper.watching && helper.watching() ? COVERED_WATCHING_MS : COVERED_MS);
  }

  // Screens added, removed or rearranged, or the taskbar coming and going
  function onDisplays() { clear('display'); timers.display = setTimer(() => { timers.display = null; if (running && alive() && doing === 'sit') settle(); }, DISPLAY_MS); }
  const SCREEN_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];

  function start() {
    if (running) return starting || Promise.resolve();
    running = true;
    for (const ev of SCREEN_EVENTS) screen.on(ev, onDisplays);
    timers.hover = setTimer(hover, HOVER_MS);
    timers.covered = setTimer(covered, COVERED_MS);
    timers.ping = setTimer(ping, PING_MS);
    starting = open().finally(() => { starting = null; });
    return starting;
  }
  function stop() {
    if (!running) return;
    running = false;
    for (const name of Object.keys(timers)) clear(name);
    for (const ev of SCREEN_EVENTS) screen.removeListener(ev, onDisplays);
    close();
    at = null;
  }
  return {
    start, stop, grab, fly, over, press,
    // A page says whether it got a new picture just now (see pulse.js)
    drew(ok, sender) { if (sender && mine(sender) && ready && !hidden) onDrew(ok); },
    // The PC is locked or its screens are asleep: she needn't move
    rest(on) { resting = !!on; if (!hidden) send('companion:tell', { paused: resting }); },
    // The graphics process started afresh: what the page kept ready may be gone
    redraw() { send('companion:tell', { redraw: true }); },
    // Settings changed: her size, screen, speed and the rest
    refresh() { if (!running || !alive() || !ready) return; if (getSettings().through) setInside(false); if (doing === 'sit') settle(); send('companion:tell', { settings: getSettings(), scale: scale() }); },
    act(what) { send('companion:tell', { act: what }); },
    pong(sender) { if (mine(sender)) lastPong = now(); },
    owns: sender => !!sender && mine(sender),
    count: () => (alive() && ready ? 1 : 0),
    state: () => ({ running, ready, hidden, doing, inside, away, at, bounds: alive() ? win.getBounds() : null }),
  };
}

module.exports = { createCompanion, HEADROOM, HOVER_MS, HOVER_IDLE_MS, COVERED_MS, TICK_MS, PING_MS, STUCK_MS, UNRESPONSIVE_MS };
