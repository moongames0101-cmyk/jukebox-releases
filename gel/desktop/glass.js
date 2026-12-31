// The glass desktop's windows: a dock along the bottom and a bar along the top of each screen, the
// panels that open from them (Search, Control centre, Sound, Share) and the little cards that drop
// in. The dock and the bar are like the island (island.js): see-through, always on top, never
// taking focus, and clicks go through everything except what the page says can be clicked.
const path = require('path');

const DOCK_H = 380;        // room above the dock for its menus
const DOCK_MAX = 1700;
const BAR_H = 36;
const EDGE = 3;            // pixels at the bottom of the screen that bring a hidden dock back
const AWAY_MS = 500;       // how long the pointer has to be off it before it goes again
const HOVER_MS = 60;
const LOOK_MS = 1500;      // where the windows are, while you're using the PC
const LOOK_IDLE_MS = 6000;
const PING_MS = 10000;
const STUCK_MS = 25000;
const PRESS_MS = 20000;
const PANEL_KEEP_MS = 90 * 1000; // a closed panel's page is let go after this long
const CARD_MS = 6500;
const LEAVE_MS = 190;      // how long a panel takes to go (panel.css)
const PANELS = {
  search: { w: 700, h: 500, at: 'middle', keys: true },
  control: { w: 372, h: 560, at: 'corner', keys: true },
  sound: { w: 372, h: 600, at: 'corner', keys: true },
  share: { w: 372, h: 520, at: 'corner', keys: true },
  settings: { w: 820, h: 700, at: 'middle', keys: true },
  menu: { w: 290, h: 420, at: 'start', keys: true },
  launch: { w: 0, h: 0, at: 'whole', keys: true },
};

const hit = (r, x, y) => x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height;
const meets = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function createGlass({ BrowserWindow, screen, appDir, preload, getSettings, taskbarHidden = () => false, windows, covered, data = {}, log = () => {}, onDrew = () => {}, onDevices = () => {}, idleSeconds = () => 0, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  const panes = new Map(); // 'dock:<screen>' and 'bar:<screen>'
  let running = false, panel = null, card = null, resting = false, looking = false, lookAgain = false;
  const timers = { hover: null, look: null, ping: null, display: null, retry: null };
  const clear = n => { if (timers[n]) { clearTimer(timers[n]); timers[n] = null; } };
  const alive = p => !!(p && p.win && !(p.win.isDestroyed && p.win.isDestroyed()));
  const send = (p, ch, d) => { if (alive(p) && p.ready) { try { p.win.webContents.send(ch, d); } catch (_) { /* going */ } } };
  const all = () => [...panes.values()].concat(panel || [], card || []);
  const owner = sender => (sender ? all().find(p => alive(p) && p.win.webContents === sender) || null : null);
  const toAll = d => { for (const p of all()) send(p, 'glass:update', d); };
  const displayOf = p => screen.getAllDisplays().find(d => String(d.id) === p.displayId) || screen.getPrimaryDisplay();

  // ---------- Where things go ----------
  function boundsFor(kind, d) {
    if (kind === 'bar') return { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: BAR_H };
    const a = taskbarHidden() ? d.bounds : d.workArea || d.bounds;
    const w = Math.min(DOCK_MAX, a.width), h = Math.min(DOCK_H, a.height);
    return { x: Math.round(a.x + (a.width - w) / 2), y: a.y + a.height - h, width: w, height: h };
  }
  function wanted() {
    const s = getSettings(), out = [];
    const list = s.screens === 'main' ? [screen.getPrimaryDisplay()] : screen.getAllDisplays();
    for (const d of list) { if (s.dock) out.push(['dock', d]); if (s.bar) out.push(['bar', d]); }
    return out;
  }
  // Windows keeps the bar's strip free (desktop icons and maximised windows start below it). Asked
  // again now and then: a helper that had to start afresh has forgotten
  function space() {
    if (!data.space) return;
    const list = running ? wanted().filter(([k]) => k === 'bar').map(([, d]) => { const r = { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: BAR_H }; return screen.dipToScreenRect ? screen.dipToScreenRect(null, r) : r; }) : [];
    data.space(list);
  }
  function windowFor(kind, bounds, focusable) {
    return new BrowserWindow(Object.assign({}, bounds, {
      frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable, skipTaskbar: true, type: 'toolbar', alwaysOnTop: true, hasShadow: false, show: false, backgroundColor: '#00000000', title: `Gel glass ${kind}`,
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    }));
  }
  async function load(p, page) {
    const w = p.win;
    // These pages only ever show themselves
    if (w.webContents.setWindowOpenHandler) w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    if (w.webContents.on) {
      w.webContents.on('will-navigate', e => e.preventDefault());
      w.webContents.on('render-process-gone', () => lost(p, 'stopped'));
    }
    w.on('unresponsive', () => { if (!p.stuck) p.stuck = setTimer(() => { p.stuck = null; lost(p, 'is not responding'); }, 5000); });
    w.on('responsive', () => { if (p.stuck) { clearTimer(p.stuck); p.stuck = null; } });
    await w.loadFile(path.join(appDir, 'src', 'glass', `${page}.html`));
  }
  function close(p) {
    if (!p) return;
    if (p.stuck) { clearTimer(p.stuck); p.stuck = null; }
    if (p.timer) { clearTimer(p.timer); p.timer = null; }
    if (p.leaving) { clearTimer(p.leaving); p.leaving = null; }
    if (panes.get(p.key) === p) panes.delete(p.key);
    if (panel === p) panel = null;
    if (card === p) card = null;
    const w = p.win; p.win = null;
    if (w && !(w.isDestroyed && w.isDestroyed())) { try { w.destroy(); } catch (_) { /* gone */ } }
  }
  function lost(p, why) {
    if (!alive(p)) return;
    log(`the glass ${p.kind} ${why}; starting it again`);
    const pane = panes.get(p.key) === p;
    close(p);
    if (pane) again();
  }
  function again() { if (!timers.retry) timers.retry = setTimer(() => { timers.retry = null; if (running) sync(); }, 2000); }

  async function openPane(kind, d) {
    const key = `${kind}:${d.id}`;
    const p = { key, kind, displayId: String(d.id), win: null, ready: false, rects: [], inside: false, hidden: false, tucked: false, awaySince: 0, pressedAt: 0, lastPong: now() };
    panes.set(key, p);
    p.win = windowFor(kind, boundsFor(kind, d), false);
    const w = p.win;
    try { await load(p, kind); } catch (err) { if (p.win === w) { log(`the glass ${kind} didn't open: ${err.message}`); close(p); again(); } return; }
    if (!running || p.win !== w || !alive(p)) return;
    w.setIgnoreMouseEvents(true);
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setBounds(boundsFor(kind, displayOf(p)));
    w.showInactive();
    p.ready = true;
    p.lastPong = now();
    lookSoon();
  }
  function sync() {
    if (!running) return Promise.resolve();
    space();
    const want = wanted(), keys = want.map(([k, d]) => `${k}:${d.id}`), opening = [];
    for (const p of [...panes.values()]) if (!keys.includes(p.key)) close(p);
    for (const [k, d] of want) { const p = panes.get(`${k}:${d.id}`); if (alive(p)) p.win.setBounds(boundsFor(k, d)); else opening.push(openPane(k, d)); }
    return Promise.all(opening);
  }

  // ---------- Out of the way of windows ----------
  // The bar goes while any window is where it would be (its icons would sit on that window's close
  // button). The dock does the same in 'smart', and comes back when the pointer reaches the bottom.
  function setTucked(p, on) { if (p.tucked !== on) { p.tucked = on; p.awaySince = 0; send(p, 'glass:update', { tucked: on }); if (on) setInside(p, false); } }
  const toDip = (r, w) => {
    const px = { x: r.x, y: r.y, width: r.width, height: r.height };
    return screen.screenToDipRect ? screen.screenToDipRect(w || null, px) : px;
  };
  function inTheWay(p, list) {
    const b = boundsFor(p.kind, displayOf(p));
    // The dock itself, not the empty room above it
    const zone = p.kind === 'bar' ? b : { x: b.x + b.width * 0.2, y: b.y + b.height - getSettings().size - 34, width: b.width * 0.6, height: getSettings().size + 34 };
    const own = p.kind === 'dock' && p.dockRect ? { x: b.x + p.dockRect.x, y: b.y + p.dockRect.y, width: p.dockRect.width, height: p.dockRect.height } : zone;
    const inner = r => ({ x: r.x + 2, y: r.y + 2, width: r.width - 4, height: r.height - 4 }); // touching isn't over
    return list.some(w => !w.minimized && w.rect && !/^Gel (glass|island|animated)/.test(w.title) && meets(own, toDip(inner(w.rect))));
  }
  const sameScreen = (c, d) => { const r = screen.dipToScreenRect ? screen.dipToScreenRect(null, d.bounds) : d.bounds; return !!c && c.left === r.x && c.top === r.y && c.right === r.x + r.width && c.bottom === r.y + r.height; };
  function lookSoon() { if (running) { clear('look'); timers.look = setTimer(look, 60); } }
  async function look() {
    timers.look = null;
    if (!running) return;
    if (looking) { lookAgain = true; return; }
    looking = true;
    let list = [], c = null, knows = !resting;
    try { if (knows) [list, c] = await Promise.all([windows(), covered()]); } catch (_) { knows = false; } finally { looking = false; }
    if (!running) return;
    // No answer this time: everything stays as it is, instead of coming out over your window
    if (!resting && knows) {
      const s = getSettings();
      for (const p of [...panes.values()]) {
        if (!alive(p) || !p.ready) continue;
        // A full-screen game or video: nothing of this at all on its screen
        const full = !!(c && sameScreen(c.screen, displayOf(p)) && !c.zoomed && (c.whole || c.full));
        if (full !== p.hidden) { p.hidden = full; if (full) { setInside(p, false); p.win.hide(); } else p.win.showInactive(); }
        if (full) continue;
        p.win.setAlwaysOnTop(true, 'screen-saver');
        p.blocked = p.kind === 'bar' ? inTheWay(p, list) : s.hide === 'always' || (s.hide === 'smart' && inTheWay(p, list));
        if (!p.blocked) setTucked(p, false);
        else if (!p.inside && !p.revealed) setTucked(p, true);
      }
      if (data.dockChanged) { try { await data.dockChanged(list); } catch (err) { log(`glass dock: ${err.message}`); } }
    }
    clear('look');
    if (running) timers.look = setTimer(look, lookAgain ? 60 : idleSeconds() > 20 ? LOOK_IDLE_MS : LOOK_MS);
    lookAgain = false;
  }

  // ---------- Where the pointer is ----------
  function setInside(p, on) {
    if (p.inside === on) return;
    p.inside = on;
    if (alive(p)) p.win.setIgnoreMouseEvents(!on);
    send(p, 'glass:hover', on);
  }
  function hover() {
    timers.hover = null;
    if (!running) return;
    if (!resting) {
      const pt = screen.getCursorScreenPoint(), t = now();
      for (const p of [...panes.values(), ...(card ? [card] : [])]) {
        if (!alive(p) || !p.ready || p.hidden) continue;
        const b = p.win.getBounds(), x = pt.x - b.x, y = pt.y - b.y;
        if (p.kind === 'dock' && p.blocked) {
          const edge = p.dockRect && y >= b.height - EDGE && y <= b.height + 1 && x >= p.dockRect.x && x < p.dockRect.x + p.dockRect.width;
          if (p.tucked) { if (edge) { p.revealed = true; setTucked(p, false); } continue; }
          const near = edge || p.rects.some(r => hit({ x: r.x - 12, y: r.y - 12, width: r.width + 24, height: r.height + 40 }, x, y));
          if (near || p.pressedAt) p.awaySince = 0;
          else if (!p.awaySince) p.awaySince = t;
          else if (t - p.awaySince > AWAY_MS) { p.revealed = false; setTucked(p, true); continue; }
        } else p.revealed = false;
        const on = !p.tucked && p.rects.some(r => hit(r, x, y));
        if (!on && p.pressedAt && t - p.pressedAt < PRESS_MS) continue;
        if (!on) p.pressedAt = 0;
        setInside(p, on);
      }
    }
    timers.hover = setTimer(hover, HOVER_MS);
  }

  // ---------- Panels ----------
  function placeFor(view, d, from, x = 0) {
    const v = PANELS[view], a = taskbarHidden() ? d.bounds : d.workArea || d.bounds, w = Math.min(v.w, a.width), h = Math.min(v.h, a.height);
    if (v.at === 'middle') return { x: Math.round(a.x + (a.width - w) / 2), y: Math.round(a.y + (a.height - h) * 0.32), width: w, height: h };
    if (v.at === 'whole') return { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height };
    if (v.at === 'start') return { x: Math.max(a.x, Math.min(a.x + a.width - w, a.x + Math.round(x))), y: d.bounds.y + BAR_H - 6, width: w, height: h };
    const y = from === 'dock' ? a.y + a.height - h - getSettings().size - 36 : d.bounds.y + BAR_H;
    return { x: a.x + a.width - w - 6, y: Math.max(a.y, y), width: w, height: h };
  }
  async function openPanel(view, { sender = null, from = '', what = '', x = 0 } = {}) {
    if (!PANELS[view]) return false;
    const same = panel && panel.view === view && (view !== 'menu' || panel.what === what); // (settings: whichever page)
    if (same && panel.open) { closePanel(); return false; }
    // Pressing its button again: losing the keyboard has just closed it, so it stays closed
    if (same && !panel.open && now() - panel.closedAt < 250) return false;
    const src = owner(sender), d = src ? displayOf(src) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const anchor = from || (src && src.kind === 'panel' ? src.from : src ? src.kind : 'bar');
    const bounds = placeFor(view, d, anchor, x);
    let p = panel;
    if (!alive(p)) {
      p = panel = { key: 'panel', kind: 'panel', displayId: String(d.id), win: windowFor('panel', bounds, true), ready: false, rects: [], lastPong: now(), open: false };
      const w = p.win;
      // (checked a moment later: Windows can say so late, about the last time it closed)
      w.on('blur', () => setTimer(() => { if (panel === p && p.open && !p.moving && alive(p) && !(w.isFocused && w.isFocused())) closePanel(); }, 120));
      p.loading = load(p, 'panel').then(() => { p.ready = true; }, err => { log(`a glass panel didn't open: ${err.message}`); close(p); });
    }
    if (p.timer) { clearTimer(p.timer); p.timer = null; }
    if (p.leaving) { clearTimer(p.leaving); p.leaving = null; }
    p.view = view; p.what = what; p.displayId = String(d.id); p.from = anchor;
    await p.loading;
    if (!alive(p) || p.view !== view || p.what !== what) return false;
    p.moving = true;
    p.win.setBounds(bounds);
    p.open = true;
    send(p, 'glass:panel', { view, from: anchor, what });
    p.win.show();
    p.win.setAlwaysOnTop(true, 'screen-saver');
    p.win.focus();
    // (Windows can say yes to that and still leave the keyboard with the app in front)
    if (data.front) data.front(p.win);
    p.moving = false;
    for (const q of panes.values()) send(q, 'glass:update', { panel: view, what });
    return true;
  }
  function closePanel() {
    const p = panel;
    if (!p || !p.open) return;
    p.open = false;
    p.closedAt = now();
    send(p, 'glass:panel', { view: null });
    if (p.leaving) clearTimer(p.leaving);
    p.leaving = setTimer(() => { p.leaving = null; if (!p.open && alive(p)) p.win.hide(); }, LEAVE_MS);
    for (const q of panes.values()) send(q, 'glass:update', { panel: null });
    p.timer = setTimer(() => { p.timer = null; if (!p.open) close(p); }, PANEL_KEEP_MS);
    if (data.panelClosed) data.panelClosed(p.view);
  }

  // ---------- Cards ----------
  async function showCard(info) {
    const d = screen.getPrimaryDisplay(), a = d.workArea || d.bounds, w = Math.min(420, a.width);
    const bounds = { x: a.x + a.width - w - 6, y: d.bounds.y + BAR_H, width: w, height: 330 };
    let p = card;
    if (!alive(p)) {
      p = card = { key: 'card', kind: 'card', displayId: String(d.id), win: windowFor('card', bounds, false), ready: false, rects: [], inside: false, lastPong: now() };
      p.loading = load(p, 'card').then(() => { p.ready = true; }, err => { log(`a glass card didn't open: ${err.message}`); close(p); });
    }
    await p.loading;
    if (!alive(p)) return false;
    p.win.setIgnoreMouseEvents(!p.inside);
    p.win.setAlwaysOnTop(true, 'screen-saver');
    p.win.showInactive();
    send(p, 'glass:card', info);
    const later = () => { if (p.timer) clearTimer(p.timer); p.timer = setTimer(() => { p.timer = null; if (p.inside) later(); else hideCard(); }, CARD_MS); };
    later();
    if (!timers.hover) timers.hover = setTimer(hover, HOVER_MS);
    return true;
  }
  function hideCard() {
    const p = card;
    if (!p) return;
    send(p, 'glass:card', null);
    if (p.timer) clearTimer(p.timer);
    p.timer = setTimer(() => { p.timer = null; close(p); }, 500);
  }

  // ---------- Still there? ----------
  function ping() {
    timers.ping = null;
    if (!running) return;
    const t = now();
    for (const p of [...panes.values()]) {
      if (!alive(p) || !p.ready) continue;
      if (t - p.lastPong > STUCK_MS && !resting) lost(p, 'stopped answering'); else send(p, 'glass:ping', t);
    }
    if (!resting) space();
    timers.ping = setTimer(ping, PING_MS);
  }
  // Said by the pages, and only listened to from Gel's own
  const heard = {
    pong(s) { const p = owner(s); if (p) p.lastPong = now(); },
    drew(s, ok) { const p = owner(s); if (p && p.ready && !p.hidden && panes.get(p.key) === p) onDrew(ok); },
    press(s, on) { const p = owner(s); if (p) p.pressedAt = on ? now() : 0; },
    rects(s, list, main) { const p = owner(s); if (p) { p.rects = list; if (main) p.dockRect = main; } },
    devices(s) { const p = owner(s); if (p) onDevices(); },
  };

  const onDisplays = () => { clear('display'); timers.display = setTimer(() => { timers.display = null; closePanel(); sync().then(lookSoon, () => {}); }, 500); };
  const EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];
  async function start() {
    if (running) return;
    running = true;
    for (const e of EVENTS) screen.on(e, onDisplays);
    timers.hover = setTimer(hover, HOVER_MS);
    timers.ping = setTimer(ping, PING_MS);
    timers.look = setTimer(look, 200);
    await sync();
  }
  function stop() {
    if (!running) return;
    running = false;
    for (const n of Object.keys(timers)) clear(n);
    for (const e of EVENTS) screen.removeListener(e, onDisplays);
    for (const p of all()) close(p);
    space();
  }
  async function refresh() { if (!running) return; await sync(); toAll({ settings: getSettings() }); lookSoon(); }
  return {
    start, stop, refresh, openPanel, closePanel, showCard, hideCard, tell: toAll, lookSoon, heard,
    rest(on) { resting = !!on; if (!on) { for (const p of all()) p.lastPong = now(); lookSoon(); } },
    owns: s => !!owner(s), kindOf: s => { const p = owner(s); return p ? p.kind : null; }, viewOf: () => (panel && panel.open ? panel.view : null),
    screenOf: s => { const p = owner(s); return p ? displayOf(p).bounds : null; },
    docks: () => [...panes.values()].filter(p => p.kind === 'dock' && p.ready && alive(p)).map(p => ({ bounds: displayOf(p).bounds, send: d => send(p, 'glass:update', d), pane: p })),
    count: () => panes.size, running: () => running,
  };
}
module.exports = { createGlass, BAR_H, DOCK_H, PANELS };
