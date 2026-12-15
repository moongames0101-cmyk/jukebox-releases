const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../src/lib/color.js');
const D = require('../src/lib/desktop-themes.js');
const K = require('../src/lib/island-skins.js');

const sakuraDesktop = D.fromPreset(D.THEMES.find(t => t.id === 'dt-sakura-day'));

test('the island themes, Midnight first', () => {
  assert.deepEqual(K.SKINS.map(s => s.id), ['midnight', 'desktop', 'glass', 'neon', 'sakura', 'aurora', 'pastel', 'gold', 'manga', 'retro', 'custom']);
  for (const s of K.SKINS) {
    assert.ok(s.name && s.note, `${s.id} has a name and a line about it`);
    assert.match(s.preview.bg, /^(#|linear-gradient)/);
  }
});

test('an unknown theme is Midnight, which is the island as it was', () => {
  const m = K.resolve('nope', {});
  assert.equal(m.id, 'midnight');
  assert.equal(m.vars['--isl-bg'], '#000');
  assert.equal(m.vars['--ink'], '#f5f5f7');
  assert.equal(m.accent, 'cover', 'the glow still takes the album art colour');
  assert.equal(m.fx, null);
});

// The colour text sits on: a theme's own base colour (gradients start from it)
const base = r => r.base;

test('text is easy to read on every theme', () => {
  const ctx = { theme: sakuraDesktop, custom: { bg: 'FFE066', glow: '3366FF' }, particleColors: D.particleColors };
  for (const s of K.SKINS) {
    const r = K.resolve(s.id, ctx);
    const ink = r.vars['--ink'].replace('#', '');
    assert.ok(C.contrast(ink, base(r)) >= 4.5, `${s.id}: ${ink} on ${base(r)} is ${C.contrast(ink, base(r)).toFixed(2)}`);
    const on = r.vars['--on-ink'].replace('#', '');
    assert.ok(C.contrast(on, ink) >= 4.5, `${s.id}: text on filled buttons`);
  }
});

test('Match my desktop takes the applied theme: colours, glow and its particles', () => {
  const r = K.resolve('desktop', { theme: sakuraDesktop, particleColors: D.particleColors });
  const k = sakuraDesktop.colors;
  assert.match(r.vars['--isl-bg'], new RegExp(k.deep, 'i'));
  assert.equal(r.accent, `#${k.accent}`);
  assert.equal(r.fx.effect, sakuraDesktop.effect);
  assert.ok(r.fx.colors.length > 0 && r.fx.colors.every(c => /^#[0-9A-F]{6}$/i.test(c)));
  const plain = K.resolve('desktop', { theme: Object.assign({}, sakuraDesktop, { effect: 'none' }) });
  assert.equal(plain.fx, null);
  assert.equal(K.resolve('desktop', {}).id, 'desktop', 'without a theme it still works, as Gel\'s first one');
});

test('My own colours: your island colour and glow, with text that suits them', () => {
  const dark = K.resolve('custom', { custom: { bg: '1A1033', glow: 'FF2E88' } });
  assert.equal(dark.vars['--isl-bg'], '#1A1033');
  assert.equal(dark.accent, '#FF2E88');
  assert.equal(dark.light, false);
  const light = K.resolve('custom', { custom: { bg: 'FFF1C1', glow: '2255FF' } });
  assert.equal(light.light, true);
  assert.ok(C.luminance(light.vars['--ink'].replace('#', '')) < 0.2, 'dark text on a light island');
  const junk = K.resolve('custom', { custom: { bg: 'red; background: url(x)', glow: null } });
  assert.equal(junk.vars['--isl-bg'], '#000000', 'anything that is not a colour is ignored');
});

test('Sakura brings petals; the light themes say they are light', () => {
  assert.equal(K.resolve('sakura', {}).fx.effect, 'petals');
  assert.equal(K.resolve('pastel', {}).light, true);
  assert.equal(K.resolve('manga', {}).light, true);
  assert.equal(K.resolve('midnight', {}).light, false);
});

test('every theme with its own look has it in the island page', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'island', 'island.css'), 'utf8');
  for (const id of ['glass', 'neon', 'aurora', 'gold', 'manga', 'retro']) assert.match(css, new RegExp(`\\[data-skin="${id}"\\]`), id);
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'island', 'island.html'), 'utf8');
  assert.match(html, /island-skins\.js/);
  assert.match(html, /lib\/fx\.js/);
});
