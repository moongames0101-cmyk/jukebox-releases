const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/lib/desktop-themes.js');
const G = require('../src/lib/glyphs.js');
const C = require('../src/lib/color.js');

test('every desktop theme is complete and uses things Gel has', () => {
  const ids = new Set();
  const scenes = D.SCENES.map(s => s.id);
  for (const p of D.THEMES) {
    assert.ok(!ids.has(p.id), `${p.id} is unique`);
    ids.add(p.id);
    assert.ok(D.GROUPS.some(g => g.id === p.group), `${p.id} is in a group`);
    assert.ok(scenes.includes(p.scene), `${p.id} scene`);
    assert.ok(p.scene !== 'photo', 'built-in themes never need your own picture');
    assert.ok(D.EFFECTS.includes(p.effect), `${p.id} effect`);
    assert.ok(p.emblem === null || G.GLYPHS[p.emblem], `${p.id} emblem`);
    for (const k of ['bg', 'deep', 'accent', 'accent2', 'ink']) assert.match(p.colors[k], /^[0-9A-F]{6}$/, `${p.id} ${k}`);
    assert.ok(C.contrast(p.colors.ink, p.colors.bg) >= 4.5, `${p.id} text is readable on its background`);
    assert.deepEqual(D.sanitizeTheme(D.fromPreset(p)), D.fromPreset(p), `${p.id} survives a round trip`);
  }
  assert.ok(D.THEMES.length >= 16);
  for (const g of D.GROUPS) assert.ok(D.THEMES.filter(p => p.group === g.id).length >= 3, `${g.id} has a few themes`);
});

test('broken saved themes and settings are repaired, not trusted', () => {
  const th = D.sanitizeTheme({ name: 'x'.repeat(90), colors: { bg: 'nope', accent: '#abc' }, scene: 'lasers', effect: 'bees', emblem: 'nothing', photo: '../../evil.png', presetId: 'dt-shonen' });
  assert.equal(th.name.length, 40);
  assert.equal(th.colors.bg, D.presetOf('dt-shonen').colors.bg);
  assert.equal(th.colors.accent, 'AABBCC');
  assert.equal(th.scene, 'burst');
  assert.equal(th.effect, 'embers');
  assert.equal(th.emblem, 'flame');
  assert.equal(th.photo, null);
  assert.equal(D.sanitizeTheme({ emblem: null }).emblem, null, 'no emblem is a choice');
  const st = D.sanitizeSettings({ wallpaper: { motion: 'spinning', amount: 5, words: 'w'.repeat(50) }, taskbar: { look: 'x', strength: -1, align: 'up' }, windows: { mode: 'x', custom: 'zz' } });
  assert.equal(st.wallpaper.motion, 'still');
  assert.equal(st.wallpaper.amount, 1);
  assert.equal(st.wallpaper.words.length, 32);
  assert.equal(st.taskbar.look, 'acrylic');
  assert.equal(st.taskbar.strength, 0.05);
  assert.equal(st.taskbar.align, 'keep');
  assert.equal(st.windows.mode, 'theme');
  assert.equal(st.windows.custom, 'FF5FA2');
});

test('the taskbar tint is the theme colour with the strength as see-through-ness', () => {
  const th = D.fromPreset(D.presetOf('dt-gel-glass'));
  const st = D.defaultSettings();
  st.taskbar.strength = 0.5;
  let plan = D.taskbarPlan(th, st);
  assert.equal(plan.color, th.colors.deep + '80');
  assert.equal(plan.align, null, '"leave as is" sends nothing');
  st.taskbar.tint = 'accent';
  st.taskbar.look = 'opaque';
  st.taskbar.align = 'left';
  plan = D.taskbarPlan(th, st);
  assert.equal(plan.color, th.colors.accent + 'FF');
  assert.equal(plan.align, 'left');
});

test('Windows follows the theme: dark themes ask for dark mode, light ones for light', () => {
  const st = D.defaultSettings();
  assert.equal(D.windowsPlan(D.fromPreset(D.presetOf('dt-gel-glass')), st).mode, 'dark');
  assert.equal(D.windowsPlan(D.fromPreset(D.presetOf('dt-sakura-day')), st).mode, 'light');
  assert.equal(D.windowsPlan(D.fromPreset(D.presetOf('dt-gel-glass')), st).accent, 'FF5FA2');
  st.windows.accent = 'keep';
  st.windows.accentBars = true;
  const plan = D.windowsPlan(D.fromPreset(D.presetOf('dt-gel-glass')), st);
  assert.equal(plan.accent, null);
  assert.equal(plan.accentBars, null, 'accent switches are left alone when the accent is');
  st.windows.mode = 'keep';
  assert.equal(D.windowsPlan(D.fromPreset(D.presetOf('dt-gel-glass')), st), null, 'nothing to change at all');
});

test('the animated wallpaper gets particle colours, glow colours and its switches', () => {
  const th = D.fromPreset(D.presetOf('dt-sakura-moon'));
  const st = D.defaultSettings();
  st.wallpaper.clock = false;
  const live = D.livePlan(th, st);
  assert.equal(live.effect, 'petals');
  assert.ok(live.colors.length >= 2);
  assert.equal(live.glow.length, 3);
  assert.equal(live.clock, false);
  assert.deepEqual([live.media, live.mediaScreen], [true, 'all'], 'now playing is on by default, on every screen');
  st.wallpaper.nowPlayingScreen = '42';
  assert.equal(D.livePlan(th, D.sanitizeSettings(st)).mediaScreen, '42');
  assert.equal(D.sanitizeSettings({ wallpaper: { nowPlayingScreen: 'x<y' } }).wallpaper.nowPlayingScreen, 'all');
  assert.equal(live.bg, th.colors.bg);
  for (const e of D.EFFECTS) for (const c of D.particleColors(e, th.colors)) assert.match(c, /^[0-9A-F]{6}$/);
});

test('your Spotify theme becomes a matching desktop theme', () => {
  const sp = {
    name: 'Neo Tokyo',
    colors: { main: '0B0F1E', sidebar: '05070F', text: 'E6F1FF', button: 'FF2E88', 'button-active': 'FF4FA0' },
    style: { fx: { effect: 'rain' }, aurora: { on: true, colors: ['FF4FA0', '3EE0FF'] }, layout: { glyph: 'bolt' } },
  };
  const th = D.fromSpotify(sp);
  assert.equal(th.name, 'Neo Tokyo desktop');
  assert.deepEqual(th.colors, { bg: '0B0F1E', deep: '05070F', accent: 'FF4FA0', accent2: '3EE0FF', ink: 'E6F1FF' });
  assert.equal(th.effect, 'rain');
  assert.equal(th.emblem, 'bolt');
  assert.equal(th.scene, 'glass');
  assert.equal(D.fromSpotify(null), null);
  const petals = D.fromSpotify({ name: 'S', colors: { main: 'FFF1F4', text: '3B1F2B', 'button-active': 'E0567A' }, style: { fx: { effect: 'petals' } } });
  assert.equal(petals.scene, 'blossom');
  assert.notEqual(petals.colors.accent2, petals.colors.accent);
});

// ---------- Pictures for each screen ----------
test('each screen shape gets its own picture, painted at the biggest size of that shape', () => {
  const plan = D.wallpaperSizes([
    { id: '405055327', primary: true, width: 1920, height: 1080 },
    { id: '2', primary: false, width: 1366, height: 768 },
    { id: '3062662662', primary: false, width: 1080, height: 1920 },
  ]);
  assert.deepEqual(plan.main, { width: 1920, height: 1080, ids: ['405055327', '2'] }, 'the 1366×768 screen is the same shape, so it shares');
  assert.deepEqual(plan.others, [{ width: 1920, height: 1920, ids: ['3062662662'] }], 'an upright screen gets a square picture to show the middle of');
});

test('the main picture is the main screen’s shape, and sizes stay within 4K', () => {
  const plan = D.wallpaperSizes([
    { id: '1', primary: false, width: 1920, height: 1080 },
    { id: '2', primary: true, width: 5120, height: 1440 },
  ]);
  assert.deepEqual(plan.main, { width: 3840, height: 1080, ids: ['2'] });
  assert.deepEqual(plan.others, [{ width: 1920, height: 1080, ids: ['1'] }]);
  assert.deepEqual(D.wallpaperSizes([]), { main: { width: 1920, height: 1080, ids: [] }, others: [] }, 'no screens known: a normal 1080p picture');
  assert.deepEqual(D.wallpaperSizes([{ id: '9', primary: true, width: 100, height: 50 }]).main, { width: 640, height: 320, ids: ['9'] });
});

test('extra smooth movement is off unless you turn it on, and reaches the wallpaper either way', () => {
  const D2 = require('../src/lib/desktop-themes.js'), S2 = require('../desktop/settings');
  const st = D2.sanitizeSettings({}); assert.equal(st.wallpaper.smooth, false); assert.equal(D2.sanitizeSettings({ wallpaper: { smooth: 'yes' } }).wallpaper.smooth, false);
  const live = on => { const s = D2.sanitizeSettings({ wallpaper: { motion: 'animated', smooth: on } }), cfg = D2.livePlan(D2.fromPreset(D2.THEMES[0]), s); return S2.validateApply({ wallpaper: { still: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]), motion: 'animated', live: cfg } }).wallpaper.live; };
  assert.equal(live(true).smooth, true); assert.equal(live(false).smooth, false);
});
