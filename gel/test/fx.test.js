const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const FX = require('../src/lib/fx.js');

// A canvas that only writes down what is drawn on it
function fakeCanvas() {
  const c = { width: 0, height: 0, drawn: [], style: {}, setAttribute() {}, addEventListener() {}, remove() { c.gone = true; } };
  const state = { m: [1, 0, 0, 1, 0, 0], a: 1 };
  const ctx = new Proxy({}, {
    get(_t, k) {
      if (k === 'canvas') return c;
      if (k === 'setTransform') return (...m) => { state.m = m; };
      if (k === 'drawImage') return (...a) => { c.drawn.push({ m: state.m.slice(), a: state.a, w: a[7], h: a[8] }); };
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (k === 'globalAlpha') return state.a;
      return () => {};
    },
    set(_t, k, v) { if (k === 'globalAlpha') state.a = v; return true; },
  });
  c.getContext = () => ctx;
  return c;
}
const seeded = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const EFFECTS = FX.EFFECTS.map(e => e.id).filter(id => id !== 'none');
const parts = (effect, more = {}) => FX.gelFxParticles(Object.assign({ effect, amount: 1, speed: 1, colors: ['#FFFFFF', '#FF9EC4'] }, more), 1280, 800, 1, fakeCanvas, seeded(7));
global.Path2D = global.Path2D || class { constructor(d) { this.d = d; } };

test('every effect is one canvas full of particles, as many as before', () => {
  const before = { petals: 40, leaves: 22, snow: 70, rain: 90, bubbles: 26, hearts: 22, sparkles: 30, stars: 90, embers: 40, fireflies: 30 };
  assert.deepEqual(EFFECTS.slice().sort(), Object.keys(before).sort());
  for (const id of EFFECTS) { assert.equal(parts(id).count, before[id], id); assert.equal(parts(id, { amount: 0.5 }).count, Math.round(before[id] / 2), id); }
  assert.equal(FX.gelFxParticles({ effect: 'none', colors: [] }, 100, 100, 1, fakeCanvas), null);
});

test('particles are where the time says, all over the screen, never see-through beyond reason', () => {
  for (const id of EFFECTS) {
    const p = parts(id), xs = [], ys = [];
    const look = t => { const c = fakeCanvas(); p.draw(c.getContext('2d'), t); return c.drawn; };
    assert.deepEqual(look(5000), look(5000), `${id}: the same moment is the same picture`);
    assert.notDeepEqual(look(5000), look(5600), `${id}: it moves`);
    for (let t = 0; t < 60000; t += 700) for (const d of look(t)) {
      assert.ok(d.m.every(Number.isFinite) && d.a > 0 && d.a <= 1, `${id} ${JSON.stringify(d)}`);
      xs.push(d.m[4]); ys.push(d.m[5]);
    }
    assert.ok(Math.min(...xs) < 260 && Math.max(...xs) > 1000 && Math.min(...ys) < 160 && Math.max(...ys) > 640, `${id}: from edge to edge`);
    assert.ok(Math.min(...ys) > -260 && Math.max(...ys) < 1100, `${id}: and not far beyond`);
  }
});

test('it asks for as few pictures a second as each effect needs', () => {
  for (const id of EFFECTS) for (let t = 0; t < 30000; t += 500) { const f = parts(id).fps(t); assert.ok(f >= 12 && f <= 30, `${id} ${f}`); }
  const stars = parts('stars'), rates = new Set(); for (let t = 0; t < 30000; t += 50) rates.add(stars.fps(t));
  assert.deepEqual([...rates].sort((a, b) => a - b), [12, 30], 'twinkling needs few; a shooting star, for its second, more');
  assert.ok(parts('petals', { smooth: true }).fps(0) >= 60, 'unless you ask for extra smooth');
});

test('the sharper the screen, the bigger it is drawn', () => {
  const p = FX.gelFxParticles({ effect: 'stars', amount: 1, speed: 1, colors: ['#FFFFFF'] }, 1280, 800, 2, fakeCanvas, seeded(7)), c = fakeCanvas();
  p.draw(c.getContext('2d'), 1000); assert.ok(Math.max(...c.drawn.map(d => d.m[4])) > 2000);
});

// The engine as Gel's preview, the island and Spotify use it
function browser() {
  const w = { timers: [], hidden: false, on: {}, made: [] };
  const layer = { children: [], clientWidth: 800, clientHeight: 500, get firstChild() { return this.children[0]; }, appendChild(c) { this.children.push(c); return c; }, removeChild(c) { this.children = this.children.filter(x => x !== c); } };
  const listen = (n, f) => { w.on[n] = f; }, unlisten = n => { delete w.on[n]; };
  const document = { createElement: () => { const c = fakeCanvas(); w.made.push(c); return c; }, get hidden() { return w.hidden; }, addEventListener: listen, removeEventListener: unlisten, body: { appendChild(l) { w.body = l; Object.assign(l, { appendChild: layer.appendChild.bind(layer) }); } }, getElementById: () => null, readyState: 'complete' };
  const box = { document, Path2D: global.Path2D, performance: { now: () => w.now || 0 }, setTimeout: (f, ms) => { w.timers.push({ f, ms, live: true }); return w.timers.length; }, clearTimeout: i => { if (w.timers[i - 1]) w.timers[i - 1].live = false; }, encodeURIComponent, Math };
  box.window = Object.assign(box, { addEventListener: listen, removeEventListener: unlisten, matchMedia: () => ({ matches: !!w.reduce }), devicePixelRatio: 1, innerWidth: 800, innerHeight: 500 });
  const live = () => w.timers.filter(t => t.live);
  const tick = () => { const t = live().pop(); t.live = false; w.now = (w.now || 0) + t.ms; t.f(); };
  return { w, layer, box, live, tick };
}
const inBrowser = (b, code) => vm.runInNewContext(code, b.box);

test('the engine draws on one canvas, by one clock, and stops for good when it is taken away', () => {
  const b = browser(); b.box.layer = b.layer;
  const e = inBrowser(b, `var gelFxParticles = ${FX.gelFxParticles}; (${FX.gelFxEngine})(layer, { effect: 'petals', amount: 1, speed: 1, colors: ['#fff'] })`);
  assert.equal(b.layer.children.length, 1); assert.equal(b.live().length, 1); assert.ok(b.live()[0].ms >= 30, `${b.live()[0].ms} ms`);
  b.tick(); b.tick(); assert.ok(b.layer.children[0].drawn.length > 10);
  b.w.hidden = true; b.w.on.visibilitychange(); assert.equal(b.live().length, 0, 'nothing while it cannot be seen');
  b.w.hidden = false; b.w.on.visibilitychange(); assert.equal(b.live().length, 1);
  e.pause(); assert.equal(b.live().length, 0); e.resume(); assert.equal(b.live().length, 1);
  e.destroy(); assert.equal(b.live().length, 0); assert.equal(b.layer.children.length, 0); assert.deepEqual(Object.keys(b.w.on), []);
});

test("with Windows' animation effects off nothing is drawn at all", () => {
  const b = browser(); b.w.reduce = true; b.box.layer = b.layer;
  inBrowser(b, `var gelFxParticles = ${FX.gelFxParticles}; (${FX.gelFxEngine})(layer, { effect: 'petals', amount: 1, speed: 1, colors: ['#fff'] })`);
  assert.equal(b.live().length, 0); assert.equal(b.layer.children.length, 0);
});

test("Spotify's theme.js has all it needs in itself, in plain old JavaScript", () => {
  const T = require('../src/lib/themegen.js'), js = T.buildThemeJs({ colors: T.ORIGINAL, style: Object.assign(T.defaultStyle(), { fx: { effect: 'snow', amount: 1 } }) });
  assert.doesNotMatch(js.replace(/\/\/[^\n]*/g, ''), /=>|\blet\b|\bconst\b|`/);
  const b = browser(); inBrowser(b, js); assert.equal(b.live().length, 1); b.tick(); assert.ok(b.w.made.some(c => c.drawn.length > 10));
});
