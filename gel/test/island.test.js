const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createIsland, ISLAND_W, ISLAND_H, ISLAND_TASKBAR_W, ISLAND_TASKBAR_H } = require('../desktop/island');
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

// A helper that tells Gel about volume changes itself (helper.ps1's volume-watch)
function watchingHelper(f, { fail = false } = {}) {
  const listeners = {};
  const kept = [];
  Object.assign(f.helper, {
    keep: async (cmd, args) => { kept.push([cmd, args]); if (fail) throw new Error('Unknown request volume-watch'); return !!args.on; },
    on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
  });
  return { kept, emit: (ev, data) => (listeners[ev] || []).forEach(fn => fn(data)) };
}

test('volume: Windows says when it changes, so Gel never has to keep asking', async () => {
  const f = fakes({ answers: { media: { state: 'none' }, covered: { full: false, whole: false } } });
  const h = watchingHelper(f);
  const { isl, s } = island(f);
  await isl.start();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(h.kept.at(-1), ['volume-watch', { on: true }]);
  assert.equal(f.due(500).length, 0, 'no volume questions');
  assert.equal(f.calls.filter(c => c[0] === 'volume').length, 0);
  h.emit('volume', { ok: true, level: 0.4, muted: false });
  const w = f.made[0];
  assert.deepEqual(w.sent.filter(([ch, d]) => ch === 'island:update' && d.volume).at(-1)[1].volume, { level: 0.4, muted: false });
  h.emit('volume', { ok: false, reason: 'no-device' });
  h.emit('volume', { ok: true, level: 0.6, muted: true });
  assert.deepEqual(w.sent.filter(([ch, d]) => ch === 'island:update' && d.volume).at(-1)[1].volume, { level: 0.6, muted: true }, 'headphones plugged back in: it carries on');
  // Volume pop-ups turned off: Windows is told to stop saying
  s.popups = { song: true, volume: false, gel: true };
  isl.refresh();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(h.kept.at(-1), ['volume-watch', { on: false }]);
  const n = w.sent.length;
  h.emit('volume', { ok: true, level: 0.2, muted: false });
  assert.equal(w.sent.length, n, 'and nothing is passed on');
  isl.drop();
});

test('volume: a new island page gets the volume as it is now', async () => {
  const f = fakes({ answers: { media: { state: 'none' }, covered: { full: false, whole: false } } });
  const h = watchingHelper(f);
  const { isl } = island(f);
  await isl.start();
  h.emit('volume', { ok: true, level: 0.3, muted: false });
  f.made[0].destroy();
  await isl.start().catch(() => {});
  isl.refresh();
  await new Promise(r => setImmediate(r));
  const w = f.made.at(-1);
  assert.notEqual(w, f.made[0]);
  assert.deepEqual(w.sent.filter(([ch, d]) => ch === 'island:update' && d.volume).at(-1)[1].volume, { level: 0.3, muted: false });
  isl.drop();
});

test("volume: a helper that can't say asks every half a second as before", async () => {
  const f = fakes({ answers: { media: { state: 'none' }, covered: { full: false, whole: false }, volume: { ok: true, level: 0.5, muted: false } } });
  watchingHelper(f, { fail: true });
  const { isl } = island(f);
  await isl.start();
  await new Promise(r => setImmediate(r));
  assert.equal(f.due(500).length, 1);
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
  assert.deepEqual(w.getBounds(), { x: Math.round((1920 - ISLAND_TASKBAR_W) / 2), y: 0, width: ISLAND_TASKBAR_W, height: ISLAND_TASKBAR_H });
  assert.equal(ISLAND_TASKBAR_H, 330, 'taller, for window previews');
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
  assert.deepEqual(f.made[0].getBounds(), { x: 0, y: 0, width: 800, height: 330 });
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

// ---------- As the taskbar: an island on every screen ----------
const THIRD = { id: 3, bounds: { x: -1080, y: -420, width: 1080, height: 1920 } };
const stdAnswers = { covered: { full: false, whole: false }, media: { state: 'playing', key: 'k', title: 'Song' }, volume: { ok: true, level: 0.5, muted: false } };

test('as the taskbar, there is an island on every screen, since Windows\' taskbar is gone from all of them', async () => {
  const f = fakes({ answers: stdAnswers });
  const { isl, s } = island(f, { taskbar: true });
  await isl.start();
  assert.equal(f.made.length, 2);
  assert.deepEqual(f.made[1].getBounds(), { x: 1920 + Math.round((1366 - 900) / 2), y: 0, width: 900, height: 330 });
  assert.equal(f.made[1].opts.focusable, false);
  // What's playing reaches every island; pop-ups and notifications only the chosen screen's
  await f.run(1500);
  for (const w of f.made) assert.ok(w.sent.some(([ch, d]) => ch === 'island:update' && d.media), 'media everywhere');
  isl.popup('update', { version: '1.3.60' });
  isl.tell({ note: { id: 1 } });
  isl.tell({ attention: { name: 'Discord' } });
  isl.tell({ away: true });
  const pops = w => w.sent.filter(([ch, d]) => ch === 'island:popup' || (ch === 'island:update' && (d.note || d.attention)));
  assert.equal(pops(f.made[0]).length, 3);
  assert.equal(pops(f.made[1]).length, 0);
  assert.ok(f.made[1].sent.some(([ch, d]) => ch === 'island:update' && d.away === true), 'OLED care fades every island');
  // A screen plugged in gets one, a screen taken away loses its one
  f.screen.list = [MAIN, SECOND, THIRD];
  f.screen.emit('display-added');
  await f.run(500);
  assert.equal(f.made.length, 3);
  assert.deepEqual(f.made[2].getBounds(), { x: -1080 + 90, y: -420, width: 900, height: 330 });
  f.screen.list = [MAIN, THIRD];
  f.screen.emit('display-removed');
  await f.run(500);
  assert.equal(f.made[1].destroyed, true);
  assert.equal(f.made[2].destroyed, false);
  // Not the taskbar any more: back to the one island
  s.taskbar = false;
  isl.refresh();
  assert.equal(f.made[2].destroyed, true);
  assert.equal(f.made[0].destroyed, false);
  assert.deepEqual(f.made[0].getBounds(), { x: 680, y: 0, width: 560, height: 240 });
  isl.drop();
  assert.equal(f.timers.filter(t => t.live).length, 0);
});

test('each island takes clicks only while the pointer is over its own pill, and knows which screen it is on', async () => {
  const f = fakes({ answers: stdAnswers });
  let cursor = { x: 10, y: 900 };
  f.screen.getCursorScreenPoint = () => cursor;
  const hovered = [];
  const s = Object.assign({}, ISLAND_DEFAULTS, { on: true, taskbar: true });
  const isl = createIsland({ BrowserWindow: f.BrowserWindow, screen: f.screen, helper: f.helper, appDir: '/gel', preload: '/p.js', getSettings: () => s, setTimer: f.setTimer, clearTimer: f.clearTimer, onHover: on => hovered.push(on) });
  await isl.start();
  const [a, b] = f.made;
  isl.hit({ x: 300, y: 0, width: 300, height: 60 }, a.webContents);
  isl.hit({ x: 300, y: 0, width: 300, height: 60 }, b.webContents);
  cursor = { x: b.getBounds().x + 400, y: 20 };
  await f.run(60);
  assert.deepEqual(b.ignore, [false, undefined]);
  assert.deepEqual(a.ignore, [true, undefined]);
  assert.deepEqual(b.sent.filter(([ch]) => ch === 'island:hover').at(-1), ['island:hover', { inside: true }]);
  assert.equal(a.sent.filter(([ch]) => ch === 'island:hover').length, 0);
  assert.deepEqual(hovered, [true]);
  assert.deepEqual(isl.screenOf(b.webContents), SECOND.bounds);
  assert.deepEqual(isl.screenOf(a.webContents), MAIN.bounds);
  assert.equal(isl.screenOf({}), null, 'not an island');
  // Typing a reply gives the keyboard to the island it's written on
  a.setFocusable = v => { a.focusable = v; }; a.focus = () => {}; a.webContents.focus = () => {};
  b.setFocusable = v => { b.focusable = v; }; b.focus = () => {}; b.webContents.focus = () => {};
  isl.typing(true, b.webContents);
  assert.equal(b.focusable, true);
  assert.equal(a.focusable, undefined);
  isl.typing(false, b.webContents);
  assert.equal(b.focusable, false);
  isl.drop();
});

test('a full-screen game hides only the island on its own screen', async () => {
  const second = { left: 1920, top: 0, right: 3286, bottom: 768 };
  const f = fakes({ answers: Object.assign({}, stdAnswers, { covered: { full: true, whole: true, screen: second } }) });
  const { isl } = island(f, { taskbar: true });
  await isl.start();
  await f.run(2000);
  assert.equal(f.made[0].visible, true);
  assert.equal(f.made[1].visible, false);
  isl.drop();
});

// ---------- Islands that fix themselves ----------
test('an island whose page stops answering is replaced, and the others carry on', async () => {
  const f = fakes({ answers: stdAnswers });
  let clock = 0;
  const logged = [];
  const s = Object.assign({}, ISLAND_DEFAULTS, { on: true, taskbar: true });
  const isl = createIsland({ BrowserWindow: f.BrowserWindow, screen: f.screen, helper: f.helper, appDir: '/gel', preload: '/p.js', getSettings: () => s, setTimer: f.setTimer, clearTimer: f.clearTimer, now: () => clock, log: l => logged.push(l) });
  await isl.start();
  const [a, b] = f.made;
  // Every 10 seconds each page is asked if it's there; both answer
  for (let i = 0; i < 3; i++) {
    clock += 10000;
    await f.run(10000);
    assert.ok(a.sent.some(([ch]) => ch === 'island:ping'));
    isl.pong(a.webContents);
    isl.pong(b.webContents);
  }
  assert.equal(a.destroyed || b.destroyed, false);
  // The second screen's page stops answering
  for (let i = 0; i < 3; i++) {
    clock += 10000;
    await f.run(10000);
    isl.pong(a.webContents);
  }
  assert.equal(b.destroyed, true, 'replaced after about 25 seconds without an answer');
  assert.equal(a.destroyed, false);
  assert.ok(logged.some(l => /second|not answering|stopped answering/.test(l) && /island/.test(l)), JSON.stringify(logged));
  await f.run(1000);
  assert.equal(f.made.length, 3, 'a new island on that screen');
  assert.deepEqual(f.made[2].getBounds(), f.made[1].getBounds());
  isl.drop();
});

test('an island Windows says is not responding gets a few seconds to recover, then is replaced', async () => {
  const f = fakes({ answers: stdAnswers });
  const { isl } = island(f);
  await isl.start();
  const w = f.made[0];
  w.emit('unresponsive');
  w.emit('responsive');
  await f.run(5000);
  assert.equal(w.destroyed, false, 'it recovered');
  w.emit('unresponsive');
  await f.run(5000);
  assert.equal(w.destroyed, true);
  await f.run(1000);
  assert.equal(f.made.length, 2);
  isl.drop();
});

// ---------- News from Windows instead of asking all the time ----------
test('with news from Windows, a full-screen app is noticed at once and the regular check is rarer', async () => {
  const f = fakes({ answers: stdAnswers });
  const EventEmitter = require('node:events');
  const news = new EventEmitter();
  let watching = true;
  f.helper.on = (ev, fn) => news.on(ev, fn);
  f.helper.watching = () => watching;
  const { isl } = island(f);
  await isl.start();
  const covered = () => f.calls.filter(c => c[0] === 'covered').length;
  await f.run(2000);
  const first = covered();
  assert.equal(first, 1);
  // The next regular check is 8 s away while news works
  assert.equal(f.due(2000).length, 0);
  assert.equal(f.due(8000).length, 1);
  // A full-screen app opens: checked straight away
  news.emit('covered-maybe');
  assert.equal(f.due(120).length, 1);
  await f.run(120);
  assert.equal(covered(), first + 1);
  assert.equal(f.due(8000).length, 1, 'still one regular check, not two');
  // Several pieces of news together: one check
  news.emit('covered-maybe');
  news.emit('windows-changed');
  assert.equal(f.due(120).length, 1);
  // News stops working: back to every 2 seconds
  watching = false;
  await f.run(120);
  assert.equal(f.due(2000).length, 1);
  isl.drop();
  news.emit('covered-maybe');
  assert.equal(f.due(120).length, 0, 'nothing once the island is gone');
});

// ---------- Clicks that must never be lost ----------
const HIT = { x: 200, y: 0, width: 160, height: 60 };
test('while a button is held down on the island, moving off it never turns it click-through halfway', async () => {
  const f = fakes(); let at = { x: 960, y: 10 }; f.screen.getCursorScreenPoint = () => at;
  const { isl } = island(f); await isl.start(); const w = f.made[0]; isl.hit(HIT, w.webContents);
  await f.run(60); assert.equal(w.ignore[0], false);
  isl.press(true, w.webContents); at = { x: 300, y: 700 }; await f.run(60);
  assert.equal(w.ignore[0], false, 'the button is still down');
  isl.press(false, w.webContents); await f.run(60); assert.equal(w.ignore[0], true);
  await isl.stop();
});

test('after typing a reply with the pointer elsewhere, clicks go through the island again', async () => {
  const f = fakes(); let at = { x: 960, y: 10 }; f.screen.getCursorScreenPoint = () => at;
  const { isl } = island(f); await isl.start(); const w = f.made[0]; w.setFocusable = () => {}; w.focus = () => {}; w.webContents.focus = () => {};
  isl.hit(HIT, w.webContents); await f.run(60); at = { x: 300, y: 700 }; await f.run(60); assert.equal(w.ignore[0], true);
  isl.typing(true, w.webContents); assert.equal(w.ignore[0], true, 'typing needs the keyboard, not the mouse');
  isl.typing(false, w.webContents); assert.equal(w.ignore[0], true);
});

test('a page that fails to open is tried again, and the pointer is followed all the same', async () => {
  const f = fakes(); let fails = 1; const load = f.BrowserWindow.prototype.loadFile;
  f.BrowserWindow.prototype.loadFile = function (file) { this.file = file; return fails-- > 0 ? Promise.reject(new Error('ERR_FAILED')) : Promise.resolve(); };
  try {
    const { isl } = island(f); await isl.start().catch(() => {});
    assert.equal(f.due(60).length, 1, 'the pointer is being followed');
    await f.run(3000); assert.equal(isl.count(), 1); assert.ok(f.made[1].visible);
    isl.stop();
  } finally { f.BrowserWindow.prototype.loadFile = load; }
});

test('a page that never finishes opening is replaced instead of leaving the island dead', async () => {
  const f = fakes(); let hangs = 1;
  f.BrowserWindow.prototype.loadFile = function (file) { this.file = file; return hangs-- > 0 ? new Promise(() => {}) : Promise.resolve(); };
  const { isl } = island(f); const up = isl.start().catch(() => {});
  await f.run(20000); await up; await f.run(3000);
  assert.ok(f.made[0].destroyed); assert.equal(isl.count(), 1); isl.stop();
});

test('screens that come while the island is still opening are not missed', async () => {
  const f = fakes({ displays: [MAIN] }); let open; f.BrowserWindow.prototype.loadFile = function () { return open ? Promise.resolve() : new Promise(r => { open = r; }); };
  const { isl } = island(f, { taskbar: true }); const up = isl.start();
  f.screen.list = [MAIN, SECOND]; f.screen.emit('display-added'); open(); await up; await f.run(500);
  assert.equal(isl.count(), 2); isl.stop();
});

test('now and then Windows is told again who gets the clicks, in case it lost track', async () => {
  const f = fakes({ answers: { covered: { full: false } } }); const { isl } = island(f); await isl.start(); const w = f.made[0];
  w.ignore = [false]; await f.run(2000); assert.equal(w.ignore[0], true); isl.stop();
});

// Electron loses every click on a window that is both unfocusable and never throttled once it has
// been hidden and shown again (electron/electron#56379), and Gel hides these two for full-screen games
test('the island and Yui are never both unfocusable and unthrottled: Electron would lose their clicks', async () => {
  const f = fakes(); const { isl } = island(f); await isl.start(); const o = f.made[0].opts || f.made[0].options;
  assert.equal(o.focusable, false); assert.notEqual(o.webPreferences.backgroundThrottling, false); isl.stop();
  const text = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'desktop', 'companion.js'), 'utf8');
  assert.match(text, /focusable: false/); assert.doesNotMatch(text, /backgroundThrottling: false/);
});
