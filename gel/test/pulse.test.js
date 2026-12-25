const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPulse, LOOK_MS } = require('../desktop/pulse');

function setup({ pid = 100, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-pulse-')), clock = Date.UTC(2026, 11, 25, 20, 0, 0) } = {}) {
  const w = { pid, running: new Set([pid]), t: clock, here: true, did: [], logged: [], timers: [], asked: 0 };
  const p = createPulse({
    dataDir: dir, graphicsPid: () => { w.asked++; return w.pid; }, running: x => w.running.has(x), here: () => w.here,
    letGo: () => w.did.push('let go'), endGraphics: x => { w.did.push(`end ${x}`); w.running.delete(x); }, restartGel: why => w.did.push(`restart: ${why}`),
    log: l => w.logged.push(l), now: () => w.t,
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; w.timers.push(t); return t; }, clearTimer: t => { if (t) t.live = false; },
  });
  const pass = seconds => { for (let i = 0; i < seconds * 1000 / LOOK_MS; i++) { w.t += LOOK_MS; for (const t of w.timers.filter(x => x.live)) { t.live = false; t.fn(); } } };
  const comesBack = x => { w.pid = x; w.running.add(x); };
  return { p, w, dir, pass, comesBack };
}

test('while all is well it does nothing, and hardly ever asks Electron', () => {
  const s = setup(); s.p.start();
  for (let i = 0; i < 60; i++) { s.pass(10); s.p.drew(true); }
  assert.deepEqual(s.w.did, []); assert.deepEqual(s.w.logged, []);
  assert.ok(s.w.asked <= 65, `${s.w.asked} times in 10 minutes`);
});

test('a graphics process Electron noticed going, and replaced, needs nothing', () => {
  const s = setup(); s.p.start(); s.pass(10);
  s.w.running.delete(100); s.pass(2); s.comesBack(200); s.pass(60);
  assert.deepEqual(s.w.did, []);
});

test('one that went without Electron being told: the helpers let go within seconds, and that is enough', () => {
  const s = setup(); s.p.start(); s.pass(10);
  s.w.running.delete(100); s.pass(8);
  assert.deepEqual(s.w.did, ['let go']);
  s.comesBack(200); s.pass(60);
  assert.deepEqual(s.w.did, ['let go']);
  assert.ok(s.w.logged.some(l => /graphics/.test(l)) && s.w.logged.some(l => /back/.test(l)));
});

test('if letting go was not enough, Gel starts afresh', () => {
  const s = setup(); s.p.start(); s.pass(10);
  s.w.running.delete(100); s.pass(30);
  assert.equal(s.w.did[0], 'let go'); assert.match(s.w.did[1], /^restart/); assert.equal(s.w.did.length, 2);
});

test('windows that get no new pictures while you are there: the graphics process is replaced', () => {
  const s = setup(); s.p.start(); s.pass(10); s.p.drew(true);
  s.pass(10); s.p.drew(false); s.p.drew(false); assert.deepEqual(s.w.did, [], 'once could be anything');
  s.pass(10); s.p.drew(false);
  assert.deepEqual(s.w.did, ['end 100']);
  s.comesBack(200); s.pass(10); s.p.drew(true); s.pass(120);
  assert.deepEqual(s.w.did, ['end 100']);
});

test('still no pictures after that: Gel starts afresh', () => {
  const s = setup(); s.p.start(); s.pass(10);
  for (let i = 0; i < 8; i++) { s.p.drew(false); s.pass(10); if (s.w.did.length === 1) s.comesBack(200); }
  assert.equal(s.w.did[0], 'end 100'); assert.match(s.w.did[1], /^restart/); assert.equal(s.w.did.length, 2);
});

test('no pictures while the screens sleep, the PC is locked or nobody is there is fine', () => {
  const s = setup(); s.p.start(); s.w.here = false;
  for (let i = 0; i < 30; i++) { s.pass(10); s.p.drew(false); }
  assert.deepEqual(s.w.did, []);
  s.w.here = true; s.p.fresh(); s.pass(10); s.p.drew(true); s.pass(60);
  assert.deepEqual(s.w.did, [], 'and coming back starts the count again');
});

test('one window drawing is enough: the others may be hidden', () => {
  const s = setup(); s.p.start();
  for (let i = 0; i < 20; i++) { s.pass(10); s.p.drew(false); s.p.drew(true); }
  assert.deepEqual(s.w.did, []);
});

test('Gel never keeps starting itself over and over', () => {
  const s = setup(); s.p.start(); s.pass(10); s.w.running.delete(100); s.pass(30);
  assert.equal(s.w.did.filter(d => /^restart/.test(d)).length, 1);
  // The Gel that started afresh has the same trouble a minute later
  const again = setup({ dir: s.dir, clock: s.w.t + 60000 }); again.p.start(); again.pass(10); again.w.running.delete(100); again.pass(600);
  assert.equal(again.w.did.filter(d => /^restart/.test(d)).length, 0);
  assert.ok(again.w.logged.some(l => /not again/.test(l)));
  // An hour later it may
  const later = setup({ dir: s.dir, clock: s.w.t + 3600000 }); later.p.start(); later.pass(10); later.w.running.delete(100); later.pass(30);
  assert.equal(later.w.did.filter(d => /^restart/.test(d)).length, 1);
});

test('before there is a graphics process, and once stopped, it does nothing', () => {
  const s = setup(); s.w.pid = 0; s.p.start(); s.pass(60); assert.deepEqual(s.w.did, []);
  s.p.stop(); s.w.pid = 5; s.pass(60); assert.deepEqual(s.w.did, []); assert.equal(s.w.timers.filter(t => t.live).length, 0);
});
