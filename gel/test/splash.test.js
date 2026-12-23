const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const S = require('../src/splash/paint');

const SRC = path.join(__dirname, '..', 'src');
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\r\n/g, '\n');

test('the brush covers the whole icon in one stroke and ends exactly where the icon has it', () => {
  const { points } = S.path();
  assert.deepEqual({ x: S.reach(1).x, y: S.reach(1).y }, S.TIP);
  let bare = 0, all = 0;
  for (let y = 10; y < S.ART; y += 20) {
    for (let x = 10; x < S.ART; x += 20) {
      all++;
      // The bristles at the very sides run dry, so count what's well inside the stroke
      if (!points.some(p => Math.hypot(p.x - x, p.y - y) < S.HALF * 0.92)) bare++;
    }
  }
  assert.ok(bare / all < 0.02, `${bare} of ${all} places never painted`);
  let last = -1;
  for (let u = 0; u <= 1; u += 0.01) { const { s } = S.reach(u); assert.ok(s >= last, 'never back'); last = s; }
});

test('it takes under 3 seconds', () => {
  const total = Object.values(S.TIME).reduce((a, b) => a + b, 0);
  assert.ok(total > 1500 && total < 2800, `${total} ms`);
});

// A pretend page for splash.js
function page({ worker = 'ok', calm = false, picture = 'ok', loaded = false } = {}) {
  const log = { workers: [], posted: [], removed: 0, frames: [] };
  const timers = [];
  const on = {};
  const el = (tag, extra) => Object.assign({
    tag, classList: { list: new Set(), add(c) { this.list.add(c); }, contains(c) { return this.list.has(c); } }, on: {},
    addEventListener(ev, fn) { (this.on[ev] = this.on[ev] || []).push(fn); }, remove() { log.removed++; this.gone = true; }, replaceWith(n) { this.next = n; },
  }, extra);
  const makeCanvas = () => el('canvas', { transferControlToOffscreen() { return { offscreen: true }; }, getContext: () => ({}) });
  const splash = el('splash', { querySelector: () => splash.canvas, canvas: makeCanvas() });
  let steps = 0;
  const ctx = {
    console, Promise, Math, setTimeout: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimeout: t => { if (t) t.live = false; },
    requestAnimationFrame: fn => { log.frames.push(fn); return log.frames.length; }, cancelAnimationFrame: () => {},
    performance: { now: () => log.frames.length * 16 }, innerWidth: 1340, innerHeight: 860, devicePixelRatio: 1,
    matchMedia: () => ({ matches: calm }),
    addEventListener: (ev, fn) => { (on[ev] = on[ev] || []).push(fn); }, removeEventListener: (ev, fn) => { on[ev] = (on[ev] || []).filter(f => f !== fn); },
    document: { addEventListener: (ev, fn) => { (on[ev] = on[ev] || []).push(fn); }, getElementById: id => (id === 'splash' ? splash : null), createElement: () => makeCanvas(), readyState: loaded ? 'complete' : 'loading' },
    Image: class { decode() { return picture === 'ok' ? Promise.resolve() : Promise.reject(new Error('missing')); } },
    Worker: class {
      constructor(file) { if (worker === 'none') throw new Error('no workers'); this.file = file; log.workers.push(this); }
      postMessage(m) { log.posted.push(m); if (worker === 'refuses') throw new Error('DataCloneError'); }
      terminate() { this.ended = true; }
    },
    Gel: { splash: { painter: () => ({ step: () => { steps++; return steps > 3; }, size() {} }) } },
  };
  ctx.window = ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('splash/splash.js'), ctx);
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };
  return {
    log, splash, timers, settle, steps: () => steps, ready: () => ctx.Gel.painting.ready(), first: () => ctx.Gel.painting.first,
    fire: (ev, e = {}) => (on[ev] || []).slice().forEach(f => f(e)),
    frame: () => { const f = log.frames.splice(0); f.forEach(fn => fn(log.t = (log.t || 0) + 16)); },
    due: ms => timers.filter(t => t.live && t.ms === ms),
  };
}
const leaving = p => p.splash.classList.contains('leaving');

test("it goes once the painting is done and Gel is ready, whichever is last, and leaves nothing behind", async () => {
  for (const order of ['painted', 'ready']) {
    const p = page();
    await p.settle();
    assert.equal(p.log.workers.length, 1);
    assert.match(p.log.workers[0].file, /splash\/worker\.js$/);
    assert.deepEqual([p.log.posted[0].width, p.log.posted[0].height, p.log.posted[0].calm], [1340, 860, false]);
    const painted = () => p.log.workers[0].onmessage({ data: { done: true } });
    const ready = () => { p.ready(); p.frame(); p.frame(); };
    (order === 'painted' ? ready : painted)();
    assert.equal(leaving(p), false, `waits for ${order}`);
    (order === 'painted' ? painted : ready)();
    assert.equal(leaving(p), true);
    p.timers.filter(t => t.live && t.ms < 1000).forEach(t => t.fn());
    assert.equal(p.splash.gone, true);
    assert.equal(p.log.workers[0].ended, true, 'and stops using anything');
  }
});

test("it doesn't wait for theme fonts from the internet", () => {
  assert.doesNotMatch(read('splash/splash.js'), /addEventListener\('load'/);
});

test('Gel starts loading once the first brush frame shows, in order, and never waits long for it', async () => {
  const p = page();
  let showing = false;
  p.first().then(() => { showing = true; });
  await p.settle();
  assert.equal(showing, false);
  p.log.workers[0].onmessage({ data: { started: true } });
  p.frame(); p.frame();
  await p.settle();
  assert.equal(showing, true);
  // boot.js itself
  const html = read('index.html');
  const later = [...html.matchAll(/<script type="text\/gel" src="([^"]+)"><\/script>/g)].map(m => m[1]);
  assert.deepEqual([later[0], later.at(-1)], ['lib/color.js', 'desktop.js']);
  assert.ok(later.includes('app.js') && later.indexOf('app.js') < later.indexOf('roblox.js'));
  for (const f of later) assert.ok(fs.existsSync(path.join(SRC, f)), f);
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]), ['splash/paint.js', 'splash/splash.js', 'splash/boot.js']);
  for (const never of [false, true]) {
    const put = [], waits = [];
    let ready = 0;
    const ctx = {
      Promise, setTimeout: (fn, ms) => { waits.push({ fn, ms }); },
      document: { querySelectorAll: () => later.map(src => ({ getAttribute: () => src, replaceWith: s => put.push(s) })), createElement: () => ({}) },
      Gel: { painting: { first: never ? new Promise(() => {}) : Promise.resolve(), ready: () => ready++ } },
    };
    ctx.window = ctx;
    vm.runInContext(read('splash/boot.js'), vm.createContext(ctx));
    await new Promise(r => setImmediate(r));
    if (never) { assert.equal(put.length, 0); assert.equal(waits[0].ms, 500); waits[0].fn(); await new Promise(r => setImmediate(r)); }
    assert.deepEqual(put.map(s => s.src), later);
    assert.ok(put.every(s => s.async === false));
    put.forEach((s, i) => { assert.equal(ready, 0); (i % 2 ? s.onload : s.onerror)(); });
    assert.equal(ready, 1, 'ready after the last one, even if one failed');
  }
});

test('a click or a key skips it as soon as Gel is ready', async () => {
  for (const [ev, e] of [['pointerdown', {}], ['keydown', { key: 'Escape' }]]) {
    const p = page();
    await p.settle();
    p.fire(ev, e);
    assert.equal(leaving(p), false, 'nothing to show yet');
    p.ready(); p.frame(); p.frame();
    assert.equal(leaving(p), true);
  }
});

test("it can't get stuck: no worker, no pictures, a worker that never answers", async () => {
  // No worker, or one that can't take the pictures: the page paints it itself, on a fresh canvas
  for (const worker of ['none', 'refuses']) {
    const p = page({ worker });
    await p.settle();
    p.ready();
    for (let i = 0; i < 12; i++) p.frame();
    assert.ok(p.steps() > 3);
    assert.equal(leaving(p), true, worker);
    if (worker === 'refuses') assert.ok(p.splash.canvas.next, 'a canvas given to a worker is replaced');
  }
  const missing = page({ picture: 'missing' });
  await missing.settle();
  missing.log.workers[0].onmessage({ data: { failed: true } });
  assert.equal(missing.log.workers[0].ended, true);
  assert.ok(missing.splash.canvas.next, 'the page tries by itself, on a fresh canvas');
  await missing.settle();
  missing.ready(); missing.frame(); missing.frame();
  assert.equal(leaving(missing), true, 'pictures missing: straight to Gel');
  const silent = page();
  await silent.settle();
  assert.equal(silent.due(7000).length, 1);
  silent.due(7000)[0].fn();
  assert.equal(leaving(silent), true, 'after 7 seconds it goes whatever happens');
  // And even if none of its code runs, the page clears it by itself
  const css = read('styles.css');
  assert.match(css, /\.splash \{[^}]*animation: splash-away [^;]* 9s forwards/);
  assert.match(css, /@keyframes splash-away \{[^}]*to \{[^}]*visibility: hidden/);
});

test("Windows' animations switched off: the finished icon, no painting", async () => {
  const p = page({ calm: true });
  await p.settle();
  assert.equal(p.log.posted[0].calm, true);
});

test('the loading screen is the first thing on the page, before the rest of Gel loads', () => {
  const html = read('index.html');
  const at = s => { const i = html.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('id="splash"') < at('splash/splash.js'));
  assert.ok(at('splash/splash.js') < at('class="app"'));
  assert.ok(at('splash/splash.js') < at('src="app.js"') && at('src="app.js"') < at('src="splash/boot.js"'));
  for (const f of ['art.webp', 'brush.webp']) assert.equal(fs.readFileSync(path.join(SRC, 'splash', f)).toString('latin1', 8, 12), 'WEBP');
});

test("Gel's icon: every size Windows asks for, and sharp ones for the tray", () => {
  const ico = fs.readFileSync(path.join(SRC, '..', 'build', 'icon.ico'));
  const sizes = [...Array(ico.readUInt16LE(4))].map((_, i) => ico[6 + 16 * i] || 256);
  assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256]);
  const pkg = JSON.parse(fs.readFileSync(path.join(SRC, '..', 'package.json'), 'utf8'));
  for (const [f, n] of [['tray.png', 16], ['tray@1.25x.png', 20], ['tray@1.5x.png', 24], ['tray@2x.png', 32]]) {
    assert.equal(fs.readFileSync(path.join(SRC, '..', 'build', f)).readUInt32BE(16), n);
  }
  assert.ok(pkg.build.files.includes('build/tray*.png'), 'and they are in the installed app');
  assert.match(fs.readFileSync(path.join(SRC, '..', 'desktop', 'ipc.js'), 'utf8'), /'build', 'tray\.png'/);
});
