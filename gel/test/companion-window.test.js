const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('node:events');
const { createCompanion, HEADROOM, HOVER_MS, HOVER_IDLE_MS, COVERED_MS, TICK_MS, PING_MS } = require('../desktop/companion');
const { COMPANION_DEFAULTS, sanitizeCompanion, loadCompanion, saveCompanion } = require('../desktop/companion-settings');
const { VIEW } = require('../src/companion/frames.js');

const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
const SECOND = { id: 2, bounds: { x: 1920, y: 0, width: 1366, height: 768 }, workArea: { x: 1920, y: 0, width: 1366, height: 728 } };

function setup(settings = {}, { answers = {}, random = () => 0.1, load = () => Promise.resolve() } = {}) {
  const made = [], timers = [], saved = [], world = { t: 1000, idle: 0, cursor: { x: 5, y: 5 }, answers };
  class FakeWin extends EventEmitter {
    constructor(opts) {
      super(); this.opts = opts; this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height }; this.visible = false; this.destroyed = false; this.sent = []; this.ignore = null; this.moves = 0;
      this.webContents = Object.assign(new EventEmitter(), { send: (ch, data) => this.sent.push([ch, data]) }); made.push(this);
    }
    loadFile(f) { this.file = f; return load(made.length); }
    setAlwaysOnTop(on, level) { this.top = [on, level]; }
    setIgnoreMouseEvents(v) { this.ignore = v; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    setBounds(b) { this.moves++; this.bounds = b; }
    getBounds() { return this.bounds; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const screen = Object.assign(new EventEmitter(), {
    list: [MAIN, SECOND], getAllDisplays() { return this.list; }, getPrimaryDisplay() { return this.list[0]; }, dipToScreenRect: (_w, r) => r,
    getCursorScreenPoint: () => world.cursor,
    getDisplayNearestPoint(p) { return this.list.find(d => p.x >= d.bounds.x && p.x < d.bounds.x + d.bounds.width) || this.list[0]; },
  });
  const setTimer = (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; };
  const run = async (ms, times = 1) => { for (let i = 0; i < times; i++) { world.t += ms; for (const t of timers.filter(x => x.live && x.ms === ms)) { t.live = false; await t.fn(); } await new Promise(r => setImmediate(r)); } };
  const s = Object.assign({}, COMPANION_DEFAULTS, { on: true }, settings);
  const c = createCompanion({
    BrowserWindow: FakeWin, screen, appDir: '/gel', preload: '/gel/preload-companion.js', getSettings: () => s, random,
    helper: { call: async cmd => (typeof world.answers[cmd] === 'function' ? world.answers[cmd]() : world.answers[cmd]) },
    saveSpot: p => { saved.push(p); Object.assign(s, p); }, idleSeconds: () => world.idle, setTimer, clearTimer: t => { if (t) t.live = false; }, now: () => world.t,
  });
  return { c, s, made, world, saved, screen, run, timers, tells: () => made[made.length - 1].sent.filter(x => x[0] === 'companion:tell').map(x => x[1]) };
}
const feet = w => w.bounds.y + w.bounds.height;
const middle = (w, s) => w.bounds.x + VIEW.cx * s.size / VIEW.sit;

test('she sits on the top edge of the taskbar, see-through, on top, never taking focus', async () => {
  const { c, s, made } = setup(); await c.start();
  const w = made[0];
  assert.equal(feet(w), 1032);
  assert.ok(w.opts.transparent && !w.opts.frame && !w.opts.focusable && w.opts.skipTaskbar && w.opts.alwaysOnTop);
  assert.deepEqual(w.top, [true, 'screen-saver']);
  assert.ok(w.visible);
  assert.equal(w.ignore, true, 'clicks go through until the pointer is on her');
  assert.equal(w.bounds.height, Math.ceil(VIEW.h * s.size / VIEW.sit) + HEADROOM);
  assert.ok(w.bounds.width < 700, 'the window is only as big as she is');
});

test('with no taskbar she sits at the very bottom', async () => {
  const { c, made, screen } = setup(); screen.list = [Object.assign({}, MAIN, { workArea: MAIN.bounds })];
  await c.start(); assert.equal(feet(made[0]), 1080);
});

test('she sits on the screen you chose, whatever her size, and inside it', async () => {
  for (const size of [160, 300, 520]) for (const spot of [0, 0.5, 1]) {
    const { c, s, made } = setup({ screen: '2', size, spot }); await c.start();
    const m = middle(made[0], s), half = VIEW.body / 2 * size / VIEW.sit;
    assert.ok(m - half >= 1920 && m + half <= 1920 + 1366, `${size} at ${spot}: ${m}`);
    assert.equal(feet(made[0]), 728);
  }
  const gone = setup({ screen: '77' }); await gone.c.start(); assert.equal(feet(gone.made[0]), 1032, 'a screen that is gone: the main one');
});

test('clicks only land on her, and never while "let clicks through" is on', async () => {
  const x = setup(); await x.c.start(); const w = x.made[0];
  x.world.cursor = { x: w.bounds.x + 60, y: w.bounds.y + 200 }; await x.run(HOVER_MS);
  assert.deepEqual(w.sent.filter(e => e[0] === 'companion:mouse').pop()[1], { x: 60, y: 200, over: true });
  assert.equal(w.ignore, true, 'in her window but not on her');
  x.c.over(true, w.webContents); assert.equal(w.ignore, false);
  x.c.over(false, w.webContents); assert.equal(w.ignore, true);
  x.c.over(true, w.webContents); x.world.cursor = { x: 5, y: 5 }; await x.run(HOVER_MS); assert.equal(w.ignore, true, 'the pointer left');
  x.c.over(true, {}); assert.equal(w.ignore, true, 'only her own page is listened to');
  x.world.cursor = { x: w.bounds.x + 60, y: w.bounds.y + 200 }; await x.run(HOVER_MS); x.s.through = true; x.c.over(true, w.webContents); assert.equal(w.ignore, true);
});

test('dragged to the other screen and dropped, she falls onto its taskbar and stays there', async () => {
  const x = setup(); await x.c.start(); const w = x.made[0];
  x.world.cursor = { x: Math.round(middle(w, x.s)), y: 900 }; x.c.grab(true, w.webContents);
  x.world.cursor = { x: 2600, y: 300 }; await x.run(TICK_MS, 3);
  assert.ok(Math.abs(middle(w, x.s) - 2600) < 3);
  assert.ok(feet(w) < 500);
  x.c.grab(false, w.webContents); await x.run(TICK_MS, 80);
  assert.equal(feet(w), 728);
  assert.equal(x.saved.length, 1); assert.equal(x.saved[0].screen, '2');
  assert.ok(x.tells().some(t => t.landed));
  const m = middle(w, x.s); x.c.refresh(); assert.ok(Math.abs(middle(w, x.s) - m) < 2, 'the saved spot is where she landed');
});

test('dropped half off the edge, she slides back in', async () => {
  const x = setup(); await x.c.start(); const w = x.made[0];
  x.world.cursor = { x: Math.round(middle(w, x.s)), y: 900 }; x.c.grab(true, w.webContents);
  x.world.cursor = { x: 0, y: 500 }; await x.run(TICK_MS, 3); x.c.grab(false, w.webContents); await x.run(TICK_MS, 80);
  assert.ok(middle(w, x.s) - VIEW.body / 2 * x.s.size / VIEW.sit >= 0); assert.equal(x.saved[0].spot, 0);
});

test('she flies to another spot in an arc and never leaves the screen', async () => {
  const x = setup(); await x.c.start(); const w = x.made[0], from = middle(w, x.s); let high = 0;
  x.c.fly(w.webContents);
  for (let i = 0; i < 400 && !x.saved.length; i++) { await x.run(TICK_MS); high = Math.max(high, 1032 - feet(w)); assert.ok(middle(w, x.s) > 0 && middle(w, x.s) < 1920); }
  assert.equal(feet(w), 1032); assert.ok(high > 50 && high < 200); assert.ok(Math.abs(middle(w, x.s) - from) > 200);
  assert.equal(x.saved[0].screen, 'main');
  const moves = w.moves; await x.run(TICK_MS, 20); assert.equal(w.moves, moves, 'sitting, her window is left alone');
});

test('she hides behind full-screen games on her screen, not behind maximised windows', async () => {
  const full = { full: true, whole: true, zoomed: false, screen: { left: 0, top: 0, right: 1920, bottom: 1080 } };
  const x = setup({}, { answers: { covered: full } }); await x.c.start(); const w = x.made[0];
  await x.run(COVERED_MS); assert.equal(w.visible, false); assert.equal(x.tells().pop().paused, true);
  x.world.answers.covered = Object.assign({}, full, { zoomed: true }); await x.run(COVERED_MS); assert.equal(w.visible, true); assert.equal(x.tells().pop().paused, false);
  x.world.answers.covered = Object.assign({}, full, { screen: { left: 1920, top: 0, right: 3286, bottom: 768 } }); await x.run(COVERED_MS); assert.equal(w.visible, true, 'a game on the other screen');
});

test('away for four minutes she is told, and the pointer is looked at less often', async () => {
  const x = setup(); await x.c.start();
  x.world.idle = 300; await x.run(HOVER_MS); assert.equal(x.tells().pop().away, true);
  assert.ok(x.timers.some(t => t.live && t.ms === HOVER_IDLE_MS));
  x.world.idle = 0; await x.run(HOVER_IDLE_MS); assert.equal(x.tells().pop().away, false);
});

test('a page that stops answering or crashes is replaced', async () => {
  const x = setup(); await x.c.start();
  x.made[0].webContents.emit('render-process-gone'); await x.run(2000); assert.equal(x.made.length, 2); assert.ok(x.made[0].destroyed);
  await x.run(PING_MS, 4); await x.run(2000); assert.equal(x.made.length, 3);
  x.c.pong(x.made[2].webContents); await x.run(PING_MS, 1); await x.run(2000); assert.equal(x.made.length, 3);
});

test('turned off, nothing of her is left', async () => {
  const x = setup(); await x.c.start(); x.c.stop();
  assert.ok(x.made[0].destroyed); assert.equal(x.timers.filter(t => t.live).length, 0); assert.equal(x.screen.listenerCount('display-added'), 0); assert.equal(x.c.count(), 0);
  await x.c.start(); assert.equal(x.made.length, 2);
});

test('settings: off at first, and nonsense is put right', () => {
  assert.equal(COMPANION_DEFAULTS.on, false);
  assert.deepEqual(sanitizeCompanion(null), Object.assign({}, COMPANION_DEFAULTS));
  assert.deepEqual(sanitizeCompanion({ on: 'yes', size: 99999, speed: NaN, spot: -3, screen: '../x', random: 0 }), Object.assign({}, COMPANION_DEFAULTS, { size: 520, spot: 0 }));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gel-yui-')), 'a', 'companion.json');
  saveCompanion(file, { on: true, size: 200 }); saveCompanion(file, { talk: false });
  assert.deepEqual(loadCompanion(file), Object.assign({}, COMPANION_DEFAULTS, { on: true, size: 200, talk: false }));
});

// ---------- Clicks that must never be lost ----------
const onto = async x => { const w = x.made[x.made.length - 1]; x.world.cursor = { x: w.bounds.x + 60, y: w.bounds.y + 200 }; await x.run(HOVER_MS); x.c.over(true, w.webContents); return w; };

test('while the button is down on her she stays clickable, even if the mouse jumps off her', async () => {
  const x = setup(); await x.c.start(); const w = await onto(x); assert.equal(w.ignore, false);
  x.c.press(true, w.webContents); x.world.cursor = { x: 5, y: 5 }; await x.run(HOVER_MS); assert.equal(w.ignore, false);
  x.c.press(false, w.webContents); await x.run(HOVER_MS); assert.equal(w.ignore, true);
});

test('a button that never seems to come up does not leave her window in the way', async () => {
  const x = setup(); await x.c.start(); const w = await onto(x);
  x.c.press(true, w.webContents); x.world.cursor = { x: 5, y: 5 }; x.world.t += 30000; await x.run(HOVER_MS); assert.equal(w.ignore, true);
});

test('back from a full-screen game with the mouse still on her, she can be clicked', async () => {
  const full = { full: true, whole: true, zoomed: false, screen: { left: 0, top: 0, right: 1920, bottom: 1080 } };
  const x = setup({}, { answers: { covered: {} } }); await x.c.start(); const w = await onto(x);
  x.world.answers.covered = full; await x.run(COVERED_MS); assert.equal(w.ignore, true);
  x.world.answers.covered = {}; await x.run(COVERED_MS); w.sent.length = 0; await x.run(HOVER_MS);
  assert.ok(w.sent.some(e => e[0] === 'companion:mouse' && e[1] && e[1].over), 'her page hears about the mouse again, though it has not moved');
});

test('now and then Windows is told again whether she takes clicks', async () => {
  const x = setup({}, { answers: { covered: {} } }); await x.c.start(); const w = x.made[0];
  w.ignore = false; await x.run(COVERED_MS); assert.equal(w.ignore, true);
});

test('a page that fails to open is tried again', async () => {
  const x = setup({}, { load: n => (n === 1 ? Promise.reject(new Error('ERR_FAILED')) : Promise.resolve()) }); await x.c.start();
  assert.ok(x.made[0].destroyed); await x.run(2000); assert.equal(x.c.count(), 1); assert.ok(x.made[1].visible);
  // and one that never finishes opening
  const y = setup({}, { load: n => (n === 1 ? new Promise(() => {}) : Promise.resolve()) }); const up = y.c.start();
  await y.run(20000); await up; await y.run(2000); assert.ok(y.made[0].destroyed); assert.equal(y.c.count(), 1);
});

test('carried and never let go of (the page never says so): she is put down once the button is up', async () => {
  const x = setup(); await x.c.start(); const w = x.made[0];
  x.c.grab(true, w.webContents); await x.run(TICK_MS, 3); assert.equal(x.c.state().doing, 'held');
  x.made[0].webContents.emit('render-process-gone'); await x.run(2000); assert.equal(x.c.state().doing, 'sit'); assert.ok(x.made[1].visible);
});

test('graphics starting afresh: she is told to draw everything again', async () => {
  const x = setup(); await x.c.start(); x.c.redraw(); assert.equal(x.tells().pop().redraw, true);
});

test('she stands still while the PC is locked, and carries on afterwards', async () => {
  const x = setup(); await x.c.start();
  x.c.rest(true); assert.equal(x.tells().pop().paused, true); x.c.rest(false); assert.equal(x.tells().pop().paused, false);
});
