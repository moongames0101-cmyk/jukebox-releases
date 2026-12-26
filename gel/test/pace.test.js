const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPace } = require('../src/lib/pace.js');

function setup() {
  const w = { t: 0, timers: [], anims: [], said: [], focus: true, hidden: false };
  const anim = (animationName, iterations = Infinity) => { const a = { animationName, playState: 'running', currentTime: 0, effect: { getTiming: () => ({ iterations }) }, pause() { this.playState = 'paused'; }, play() { this.playState = 'running'; } }; w.anims.push(a); return a; };
  const p = createPace({ animations: () => w.anims, seen: a => a.seen !== false, focused: () => w.focus, hidden: () => w.hidden, now: () => w.t, tell: on => w.said.push(on), setTimer: (fn, ms) => { const t = { fn, ms, live: true }; w.timers.push(t); return t; }, clearTimer: t => { if (t) t.live = false; } });
  const pass = ms => { const end = w.t + ms; for (;;) { const n = w.timers.filter(t => t.live).map(t => (t.at = t.at || w.t + t.ms, t)).sort((a, b) => a.at - b.at)[0]; if (!n || n.at > end) break; w.t = n.at; n.live = false; n.fn(); } w.t = end; };
  return { w, p, anim, pass };
}

test('slow background movement is moved once a second by hand, exactly as far as it would have gone', () => {
  const s = setup(), a = s.anim('drift-a'), aurora = s.anim('gel-aurora'), other = s.anim('toast-in', 1); s.p.start();
  s.pass(10000); assert.equal(a.playState, 'paused'); assert.ok(Math.abs(a.currentTime - 10000) <= 1000, `${a.currentTime}`); assert.ok(Math.abs(aurora.currentTime - 10000) <= 1000);
  assert.equal(other.playState, 'running', 'anything short is left alone');
  let moves = 0, last = a.currentTime; for (let i = 0; i < 100; i++) { s.pass(50); if (a.currentTime !== last) { moves++; last = a.currentTime; } } assert.ok(moves >= 4 && moves <= 6, `${moves} in 5 s`);
});

test('while you use another window nothing of it moves, and it goes on from there when you are back', () => {
  const s = setup(), a = s.anim('drift-a'), blink = s.anim('blink'); s.p.start(); s.pass(3000);
  s.w.focus = false; s.p.changed(); s.pass(2000); const at = a.currentTime;
  s.pass(60000); assert.equal(a.currentTime, at); assert.equal(blink.playState, 'paused'); assert.deepEqual(s.w.said, [true]); assert.equal(s.w.timers.filter(t => t.live).length, 0, 'not even a clock');
  s.w.focus = true; s.p.changed(); s.pass(1000); assert.equal(blink.playState, 'running'); assert.ok(a.currentTime > at && a.currentTime < at + 2100); assert.deepEqual(s.w.said, [true, false]);
});

test('a click somewhere else and straight back changes nothing', () => {
  const s = setup(); s.anim('blink'); s.p.start(); s.w.focus = false; s.p.changed(); s.pass(300); s.w.focus = true; s.p.changed(); s.pass(5000); assert.deepEqual(s.w.said, []);
});

test('what is scrolled out of sight does not move, and does once you get to it', () => {
  const s = setup(), blink = s.anim('blink'), short = s.anim('hop', 2); blink.seen = false; short.seen = false; s.p.start(); s.pass(1100);
  assert.equal(blink.playState, 'paused'); assert.equal(short.playState, 'running'); blink.seen = true; s.pass(1100); assert.equal(blink.playState, 'running');
  s.w.focus = false; s.p.changed(); s.pass(3000); s.w.focus = true; s.p.changed(); s.pass(1100); assert.equal(blink.playState, 'running');
});

// What made a graphics card work hardest: the screen blended or blurred again on every picture
test('nothing that is always on show is blended, blurred or moved by the browser itself', () => {
  const fs = require('node:fs'), path = require('node:path'), read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const wall = read('desktop/live.css'); assert.doesNotMatch(wall, /mix-blend-mode|backdrop-filter|infinite|filter: *(blur|brightness)/);
  assert.equal((read('desktop/live.html').match(/<canvas/g) || []).length, 1, 'the wallpaper is one canvas');
  const css = read('styles.css'), rule = sel => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i)); };
  assert.doesNotMatch(rule('.glass'), /blur/); assert.doesNotMatch(rule('.ambient i'), /filter/); assert.doesNotMatch(rule('.ambient::after'), /blend/);
  assert.match(read('island/island.css'), /\.stage\.playing \.face\.on \.bars i \{ animation/);
});
