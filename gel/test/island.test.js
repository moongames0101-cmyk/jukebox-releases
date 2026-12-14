const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createIsland, ISLAND_W, ISLAND_H, ISLAND_TASKBAR_W } = require('../desktop/island');
const { ISLAND_DEFAULTS } = require('../desktop/island-settings');

const MAIN = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
const SECOND = { id: 2, bounds: { x: 1920, y: 0, width: 1366, height: 768 } };

function fakes({ displays = [MAIN, SECOND], answers = {} } = {}) {
  const made = [];
  class FakeWin extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.shownWith = [];
      this.top = [];
      this.visible = false;
      this.destroyed = false;
      this.sent = [];
      this.webContents = Object.assign(new EventEmitter(), { send: (ch, data) => this.sent.push([ch, data]) });
      made.push(this);
    }
    loadFile(file) { this.file = file; return Promise.resolve(); }
    setAlwaysOnTop(on, level) { this.top.push([on, level]); }
    setIgnoreMouseEvents(ignore, opts) { this.ignore = [ignore, opts]; }
    showInactive() { this.visible = true; this.shownWith.push('showInactive'); }
    show() { this.visible = true; this.shownWith.push('show'); }
    hide() { this.visible = false; }
    setBounds(b) { this.bounds = Object.assign({}, this.bounds, b); }
    getBounds() { return this.bounds; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const screen = Object.assign(new EventEmitter(), {
    list: displays.slice(),
    getAllDisplays() { return this.list; },
    getPrimaryDisplay() { return this.list[0]; },
    dipToScreenRect: (_w, r) => r,
  });
  const calls = [];
  const helper = {
    call: async (cmd, args) => {
      calls.push([cmd, args]);
      const a = answers[cmd];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? a(args) : a;
    },
  };
  const timers = [];
  const setTimer = (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; };
  const clearTimer = t => { if (t) t.live = false; };
  const due = ms => timers.filter(t => t.live && t.ms === ms);
  const run = async ms => {
    for (const t of due(ms)) { t.live = false; await t.fn(); }
    await new Promise(r => setImmediate(r));
  };
  return { BrowserWindow: FakeWin, screen, helper, made, calls, timers, setTimer, clearTimer, run, due };
}

function island(f, settings = {}) {
  const s = Object.assign({}, ISLAND_DEFAULTS, { on: true }, settings);
  const isl = createIsland({ BrowserWindow: f.BrowserWindow, screen: f.screen, helper: f.helper, appDir: '/gel', preload: '/gel/preload-island.js', getSettings: () => s, setTimer: f.setTimer, clearTimer: f.clearTimer });
  return { isl, s };
}

test('opens at the top centre of the main screen without taking focus', async () => {
  const f = fakes();
  const { isl } = island(f);
  await isl.start();
  const w = f.made[0];
  assert.deepEqual(w.getBounds(), { x: 680, y: 0, width: ISLAND_W, height: ISLAND_H });
  assert.equal(ISLAND_W, 560);
  assert.equal(ISLAND_H, 240);
  assert.equal(w.opts.focusable, false);
  assert.equal(w.opts.transparent, true);
  assert.equal(w.opts.skipTaskbar, true);
  assert.equal(w.opts.type, 'toolbar', "kept out of Alt+Tab");
  assert.deepEqual(w.shownWith, ['showInactive'], 'shown without taking focus');
  assert.deepEqual(w.ignore, [true, undefined], 'clicks go through until the pointer is over the pill');
  assert.deepEqual(w.top[0], [true, 'screen-saver']);
  assert.match(w.file.replace(/\\/g, '/'), /\/gel\/src\/island\/island\.html$/);
  assert.deepEqual(isl.state(), { shown: true, hidden: false, bounds: w.getBounds(), screenId: '1' });
  isl.drop();
});

test('follows the chosen screen', async () => {
  const f = fakes();
  const { isl } = island(f, { screen: '2' });
  await isl.start();
  assert.deepEqual(f.made[0].getBounds(), { x: 1920 + Math.round((1366 - 560) / 2), y: 0, width: 560, height: 240 });
  isl.drop();
});

test('moves to the main screen when its screen goes away', async () => {
  const f = fakes();
  const { isl } = island(f, { screen: '2' });
  await isl.start();
  f.screen.list = [MAIN];
  f.screen.emit('display-removed');
  await f.run(500);
  assert.deepEqual(f.made[0].getBounds(), { x: 680, y: 0, width: 560, height: 240 });
  assert.equal(isl.state().screenId, '1');
  isl.drop();
});

test('takes clicks only while the pointer is over the pill, tracked by Gel itself', async () => {
  const f = fakes({ answers: { covered: { full: false, whole: false }, media: { state: 'none' }, volume: { ok: true, level: 0.5, muted: false } } });
  let cursor = { x: 960, y: 600 };
  f.screen.getCursorScreenPoint = () => cursor;
  const { isl } = island(f);
  await isl.start();
  const w = f.made[0];
  assert.deepEqual(w.ignore, [true, undefined], 'clicks go through; no mouse moves are passed on');
  isl.hit({ x: 158, y: 0, width: 244, height: 58 }); // the pill and a little around it, in the window
  await f.run(60);
  assert.deepEqual(w.ignore, [true, undefined], 'the pointer is far away');
  cursor = { x: 680 + 280, y: 20 };
  await f.run(60);
  assert.deepEqual(w.ignore, [false, undefined], 'over the pill: clicks land on the island');
  assert.deepEqual(w.sent.filter(([ch]) => ch === 'island:hover').at(-1), ['island:hover', { inside: true }]);
  const sends = w.sent.length;
  await f.run(60);
  assert.equal(w.sent.length, sends, 'nothing more is sent while the pointer stays put');
  isl.hit({ x: 50, y: 0, width: 460, height: 160 }); // it opened
  cursor = { x: 680 + 480, y: 140 };
  await f.run(60);
  assert.deepEqual(w.ignore, [false, undefined], 'the opened island still takes clicks');
  cursor = { x: 680 + 480, y: 400 };
  await f.run(60);
  assert.deepEqual(w.ignore, [true, undefined], 'moving away lets clicks through again');
  assert.deepEqual(w.sent.filter(([ch]) => ch === 'island:hover').at(-1), ['island:hover', { inside: false }]);
  isl.drop();
});

test('no pointer tracking while the island is hidden for full-screen', async () => {
  let cov = { full: false, whole: true, screen: { left: 0, top: 0, right: 1920, bottom: 1080 } };
  const f = fakes({ answers: { covered: () => cov, media: { state: 'none' }, volume: { ok: true, level: 0.5, muted: false } } });
  let asked = 0;
  f.screen.getCursorScreenPoint = () => { asked += 1; return { x: 960, y: 20 }; };
  const { isl } = island(f);
  await isl.start();
  isl.hit({ x: 158, y: 0, width: 244, height: 58 });
  await f.run(2000);
  assert.equal(isl.state().hidden, true);
  asked = 0;
  await f.run(60);
  assert.equal(asked, 0);
  assert.deepEqual(f.made[0].ignore, [true, undefined]);
  isl.drop();
});

test('hides for full-screen on its own screen, but not for maximised windows', async () => {
  const mainRect = { left: 0, top: 0, right: 1920, bottom: 1080 };
  const otherRect = { left: 1920, top: 0, right: 3286, bottom: 768 };
  let cov = { full: false, whole: false, rect: mainRect, screen: mainRect };
  const f = fakes({ answers: { covered: () => cov, media: { state: 'none' }, volume: { ok: true, level: 0.5, muted: false } } });
  const { isl } = island(f);
  await isl.start();
  const w = f.made[0];
  await f.run(2000);
  assert.equal(w.visible, true, 'a maximised window leaves the island showing');
  cov = { full: false, whole: true, rect: otherRect, screen: otherRect };
  await f.run(2000);
  assert.equal(w.visible, true, 'a full-screen video on another screen leaves it showing');
  cov = { full: false, whole: true, rect: mainRect, screen: mainRect };
  await f.run(2000);
  assert.equal(w.visible, false, 'a full-screen window on its screen hides it');
  assert.equal(isl.state().hidden, true);
  cov = { full: false, whole: false, rect: null, screen: mainRect };
  await f.run(2000);
  assert.equal(w.visible, true, 'it comes back without taking focus');
  assert.deepEqual(w.shownWith, ['showInactive', 'showInactive']);
  cov = { full: true, whole: false, rect: null, screen: mainRect };
  await f.run(2000);
  assert.equal(w.visible, false, 'Windows saying a full-screen app is in front on its screen hides it');
  isl.drop();
});

test('passes on what is playing, and nothing playing too', async () => {
  let media = { state: 'playing', title: 'Rave Love', artist: 'W&W', key: 'k1', cover: { mime: 'image/png', data: 'AAA' }, can: { toggle: true, next: true, previous: true, seek: false } };
  const f = fakes({ answers: { media: () => media, covered: { full: false, whole: false, rect: null, screen: null }, volume: { ok: true, level: 0.4, muted: false } } });
  const { isl } = island(f);
  await isl.start();
  await f.run(1500);
  const w = f.made[0];
  const ups = () => w.sent.filter(([ch, d]) => ch === 'island:update' && d.media).map(([, d]) => d.media);
  assert.equal(ups().at(-1).title, 'Rave Love');
  assert.deepEqual(f.calls.filter(c => c[0] === 'media').at(-1)[1], { known: '' });
  await f.run(1500);
  assert.deepEqual(f.calls.filter(c => c[0] === 'media').at(-1)[1], { known: 'k1' }, 'the cover is only fetched again for a new song');
  media = { state: 'none' };
  await f.run(1500);
  assert.equal(ups().at(-1).state, 'none');
  f.helper.call = async () => { throw new Error('helper gone'); };
  await f.run(1500);
  assert.equal(ups().at(-1).state, 'none', 'a helper problem looks like nothing playing');
  assert.equal(f.due(1500).length, 1, 'and it keeps asking');
  isl.drop();
});

test('volume changes are passed on, and a PC with no sound device stops being asked', async () => {
  let vol = { ok: true, level: 0.4, muted: false };
  const f = fakes({ answers: { volume: () => vol, media: { state: 'none' }, covered: { full: false, whole: false } } });
  const { isl } = island(f);
  await isl.start();
  await f.run(500);
  const w = f.made[0];
  assert.deepEqual(w.sent.filter(([ch, d]) => ch === 'island:update' && d.volume).at(-1)[1].volume, { level: 0.4, muted: false });
  vol = { ok: false, reason: 'no-device' };
  await f.run(500);
  assert.equal(f.due(500).length, 0, 'no more volume questions');
  isl.refresh();
  assert.equal(f.due(500).length, 1, 'asks again after a settings change');
  isl.drop();
});

test('no volume questions when volume pop-ups are off', async () => {
  const f = fakes({ answers: { media: { state: 'none' }, covered: { full: false, whole: false } } });
  const { isl } = island(f, { popups: { song: true, volume: false, gel: true } });
  await isl.start();
  assert.equal(f.due(500).length, 0);
  isl.drop();
});

test('pop-ups and settings reach the island', async () => {
  const f = fakes();
  const { isl, s } = island(f);
  await isl.start();
  isl.popup('update', { version: '1.3.40' });
  const w = f.made[0];
  assert.deepEqual(w.sent.find(([ch]) => ch === 'island:popup'), ['island:popup', { kind: 'update', data: { version: '1.3.40' } }]);
  s.idle = 'hide';
  isl.refresh();
  assert.equal(w.sent.filter(([ch, d]) => ch === 'island:update' && d.settings).at(-1)[1].settings.idle, 'hide');
  isl.drop();
});

test('drop takes the window down at once, and stop leaves nothing running', async () => {
  const f = fakes();
  const { isl } = island(f);
  await isl.start();
  const w = f.made[0];
  isl.drop();
  assert.equal(w.destroyed, true);
  assert.equal(f.timers.filter(t => t.live).length, 0);
  assert.equal(f.screen.listenerCount('display-removed'), 0);
  assert.deepEqual(isl.state(), { shown: false, hidden: false, bounds: null, screenId: null });
  isl.hit({ x: 0, y: 0, width: 10, height: 10 });
  isl.popup('theme', {});
  await isl.start();
  assert.equal(f.made.length, 2, 'it can start again');
  await isl.stop();
  assert.equal(f.made[1].destroyed, true);
});

test('news for the island (like the animated wallpaper pausing) reaches its page', async () => {
  const f = fakes();
  const { isl } = island(f);
  isl.tell({ live: { on: true } });
  await isl.start();
  isl.tell({ live: { on: true, paused: true } });
  assert.deepEqual(f.made[0].sent.at(-1), ['island:update', { live: { on: true, paused: true } }]);
  isl.drop();
});

test('as the taskbar, the island is wider so the apps fit, and narrows again when that stops', async () => {
  const f = fakes();
  const { isl, s } = island(f, { taskbar: true });
  await isl.start();
  const w = f.made[0];
  assert.deepEqual(w.getBounds(), { x: Math.round((1920 - ISLAND_TASKBAR_W) / 2), y: 0, width: ISLAND_TASKBAR_W, height: ISLAND_H });
  assert.equal(ISLAND_TASKBAR_W, 900);
  s.taskbar = false;
  isl.refresh();
  assert.deepEqual(w.getBounds(), { x: 680, y: 0, width: 560, height: 240 });
  isl.drop();
});

test('never wider than its screen', async () => {
  const f = fakes({ displays: [{ id: 7, bounds: { x: 0, y: 0, width: 800, height: 600 } }] });
  const { isl } = island(f, { taskbar: true });
  await isl.start();
  assert.deepEqual(f.made[0].getBounds(), { x: 0, y: 0, width: 800, height: 240 });
  isl.drop();
});

test('a maximised window stays a maximised window even with no taskbar: the island keeps showing', async () => {
  const mainRect = { left: 0, top: 0, right: 1920, bottom: 1080 };
  // With the taskbar gone a maximised window fills the screen, and Windows may call it busy
  const f = fakes({ answers: { covered: { full: true, whole: true, zoomed: true, rect: mainRect, screen: mainRect }, media: { state: 'none' }, volume: { ok: true, level: 0.5, muted: false } } });
  const { isl } = island(f, { taskbar: true });
  await isl.start();
  await f.run(2000);
  assert.equal(f.made[0].visible, true);
  assert.equal(isl.state().hidden, false);
  isl.drop();
});
