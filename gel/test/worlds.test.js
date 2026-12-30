const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// A pretend canvas: every drawing call is accepted, and any number that isn't finite is caught,
// so a scene that would draw nonsense (or throw) fails here instead of on someone's desktop.
const bad = [];
const CHECKED = new Set(['moveTo', 'lineTo', 'arc', 'ellipse', 'rect', 'fillRect', 'strokeRect', 'clearRect', 'quadraticCurveTo', 'bezierCurveTo', 'translate', 'scale', 'rotate', 'createLinearGradient', 'createRadialGradient', 'setTransform']);
function fakeCanvas(w, h) {
  const canvas = { width: w, height: h };
  const grad = { addColorStop(o) { if (!(o >= 0 && o <= 1)) bad.push(`colour stop ${o}`); } };
  const store = { canvas };
  const ctx = new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'createImageData') return (cw, ch) => ({ data: new Uint8ClampedArray(Math.max(4, Math.round(cw) * Math.round(ch) * 4)), width: cw, height: ch });
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'createPattern') return () => ({});
      return (...args) => {
        if (CHECKED.has(k) && args.some(a => typeof a === 'number' && !Number.isFinite(a))) bad.push(`${String(k)}(${args.join(', ')})`);
        return k === 'createLinearGradient' || k === 'createRadialGradient' ? grad : undefined;
      };
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  canvas.getContext = () => ctx;
  return canvas;
}
globalThis.document = { createElement: () => fakeCanvas(1, 1) };
globalThis.Path2D = class {};
const root = globalThis;
root.Gel = root.Gel || {};
root.Gel.color = require('../src/lib/color.js');
root.Gel.glyphs = require('../src/lib/glyphs.js');
root.Gel.desktop = require('../src/lib/desktop-themes.js');
require('../src/lib/scenes.js');
require('../src/lib/worlds.js');
const D = root.Gel.desktop;
const S = root.Gel.scenes;

const WORLD_IDS = ['blackhole', 'planet', 'peaks', 'dunes', 'islands', 'meadow', 'grove', 'skyline', 'alley', 'rainglass', 'lanterns', 'torii', 'reef'];

test('every scene in the list can be painted', () => {
  for (const sc of D.SCENES) assert.ok(S.has(sc.id), `${sc.id} has a painter`);
  for (const id of WORLD_IDS) assert.ok(D.SCENES.some(sc => sc.id === id), `${id} is in the list`);
});

test('the new scenes paint and move without errors, at a card, a screen and a 4K screen', () => {
  const themes = D.THEMES.filter(t => WORLD_IDS.includes(t.scene)).map(D.fromPreset);
  assert.ok(themes.length >= 24);
  // and every new scene in a light and a dark theme of the old kind, as people mix them
  for (const id of WORLD_IDS) {
    themes.push(Object.assign(D.fromPreset(D.presetOf('dt-ramune')), { scene: id }));
    themes.push(Object.assign(D.fromPreset(D.presetOf('dt-neo-tokyo')), { scene: id }));
  }
  for (const th of themes) {
    for (const [W, H] of [[320, 180], [1920, 1080], [3840, 2160], [1080, 1080]]) {
      bad.length = 0;
      S.paint(fakeCanvas(W, H), th, { particles: true, amount: 0.5 });
      const m = S.motion(th, W, H);
      assert.ok(m, `${th.scene} has motion`);
      const ctx = fakeCanvas(W, H).getContext('2d');
      for (const t of [0, 1000, 33333, 120000, 3600000]) m.frame(ctx, t);
      assert.deepEqual(bad.slice(0, 3), [], `${th.name} / ${th.scene} at ${W}x${H} draws only real numbers`);
    }
  }
});

test('the glass scenes paint in light and dark colours, and stay still', () => {
  for (const id of ['ring', 'ribbon', 'tubes']) {
    const own = D.THEMES.filter(t => t.scene === id).map(D.fromPreset);
    assert.ok(own.length, id);
    for (const th of own.concat(['dt-ramune', 'dt-neo-tokyo'].map(p => Object.assign(D.fromPreset(D.presetOf(p)), { scene: id })))) {
      for (const [W, H] of [[320, 180], [1920, 1080], [3440, 1440], [1080, 1920]]) {
        bad.length = 0;
        S.paint(fakeCanvas(W, H), th, { particles: true, amount: 0.5 });
        assert.deepEqual(bad.slice(0, 3), [], `${th.name} / ${id} at ${W}x${H}`);
      }
      assert.equal(S.motion(th, 1920, 1080), null);
    }
  }
});

test('a scene is laid out the same every time, so the motion lines up with the picture', () => {
  const th = D.fromPreset(D.presetOf('dt-city-lights'));
  // the motion for the same theme and size starts from the same layout: run two and compare what they draw
  const draw = () => {
    const calls = [];
    const canvas = fakeCanvas(1920, 1080);
    const ctx = new Proxy(canvas.getContext('2d'), { get(t, k) { const v = t[k]; return typeof v === 'function' ? (...args) => { if (k === 'fillRect') calls.push(args.map(n => Math.round(n)).join(',')); return v(...args); } : v; } });
    S.motion(th, 1920, 1080).frame(ctx, 40000);
    return calls;
  };
  const first = draw();
  assert.ok(first.length > 10);
  assert.deepEqual(draw(), first);
});

test('scenes without moving parts say so', () => {
  assert.equal(S.motion(D.fromPreset(D.presetOf('dt-gel-glass')), 1920, 1080), null);
  assert.equal(S.motion({ scene: 'nope', colors: D.THEMES[0].colors }, 1920, 1080), null);
  assert.equal(S.motion(D.fromPreset(D.presetOf('dt-event-horizon')), 0, 0), null);
});

test('the animated wallpaper gets the scene, its colours and the emblem, unless moving scenes are off', () => {
  const th = D.fromPreset(D.presetOf('dt-event-horizon'));
  const st = D.defaultSettings();
  assert.equal(st.wallpaper.sceneMotion, true);
  let plan = D.livePlan(th, st);
  assert.equal(plan.scene, 'blackhole');
  assert.deepEqual(plan.palette, [th.colors.bg, th.colors.deep, th.colors.accent, th.colors.accent2, th.colors.ink]);
  assert.equal(plan.emblem, th.emblem);
  st.wallpaper.sceneMotion = false;
  plan = D.livePlan(th, st);
  assert.equal(plan.scene, null);
  assert.equal(D.sanitizeSettings({ wallpaper: { sceneMotion: false } }).wallpaper.sceneMotion, false);
  assert.equal(D.sanitizeSettings({ wallpaper: { sceneMotion: 'yes' } }).wallpaper.sceneMotion, true);
});

test('Gel only passes on a scene name, five colours and an emblem name to the wallpaper page', () => {
  const Settings = require('../desktop/settings.js');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80)]);
  const base = { motion: 'animated', still: png, base: png };
  const ok = Settings.validateApply({ wallpaper: Object.assign({}, base, { live: { scene: 'blackhole', palette: ['0B0812', '030205', 'FFB347', 'FF5A1F', 'FFF3E6'], emblem: 'planet' } }) });
  assert.equal(ok.wallpaper.live.scene, 'blackhole');
  assert.deepEqual(ok.wallpaper.live.palette, ['0B0812', '030205', 'FFB347', 'FF5A1F', 'FFF3E6']);
  assert.equal(ok.wallpaper.live.emblem, 'planet');
  const no = Settings.validateApply({ wallpaper: Object.assign({}, base, { live: { scene: '../../x', palette: ['zz', '1', '2'], emblem: '<b>' } }) });
  assert.equal(no.wallpaper.live.scene, null);
  assert.equal(no.wallpaper.live.palette, null);
  assert.equal(no.wallpaper.live.emblem, null);
});

test('every page that paints scenes loads the new scenes after the painter', () => {
  const dir = path.join(__dirname, '..', 'src');
  for (const [file, pre] of [['index.html', 'lib/'], [path.join('island', 'island.html'), '../lib/'], [path.join('desktop', 'live.html'), '../lib/']]) {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    const at = name => html.search(new RegExp(`<script (type="text/gel" )?src="${pre}${name}"></script>`));
    assert.ok(at('worlds.js') > at('scenes.js') && at('scenes.js') > 0, `${file} loads worlds.js after scenes.js`);
    if (file.includes('live')) {
      assert.ok(at('glyphs.js') > 0 && at('desktop-themes.js') > 0, 'the wallpaper page has what the scenes need');
      assert.match(html, /<canvas id="stage"/);
    }
  }
});
