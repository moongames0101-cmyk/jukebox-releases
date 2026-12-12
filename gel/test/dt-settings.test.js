const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../desktop/settings');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80)]);

test('colours become the 0xAABBGGRR and 0xAARRGGBB numbers Windows keeps, signed for the helper', () => {
  assert.equal(S.abgr('0078D4') >>> 0, 0xFFD47800);
  assert.equal(S.argb('0078D4', 0xC4) >>> 0, 0xC40078D4);
  assert.ok(S.abgr('0078D4') < 0, 'big numbers go over signed, the way PowerShell writes DWORDs');
  assert.equal(S.abgr('FF5FA2', 0) >>> 0, 0x00A25FFF);
});

test('the accent palette is eight shades, lighter to darker, with the colour fourth', () => {
  const shades = S.accentShades('FF5FA2');
  assert.equal(shades.length, 8);
  assert.equal(shades[3], 'FF5FA2');
  const lum = h => require('../src/lib/color.js').luminance(h);
  for (let i = 0; i < 6; i++) assert.ok(lum(shades[i]) > lum(shades[i + 1]), `shade ${i} is lighter than ${i + 1}`);
  const bytes = S.accentPalette('FF5FA2');
  assert.equal(bytes.length, 32);
  assert.deepEqual([...bytes.subarray(12, 16)], [0xFF, 0x5F, 0xA2, 0x00]);
});

test('dark mode and an accent colour turn into the right registry values', () => {
  const plan = S.coloursPlan({ mode: 'dark', accent: 'FF5FA2', accentBars: true, accentTitles: false, transparency: null });
  const get = name => plan.filter(p => p.name === name);
  assert.deepEqual(get('AppsUseLightTheme').map(p => p.value), [0]);
  assert.deepEqual(get('SystemUsesLightTheme').map(p => p.value), [0]);
  assert.equal(get('AccentPalette')[0].kind, 'Binary');
  assert.equal(Buffer.from(get('AccentPalette')[0].value, 'base64').length, 32);
  assert.equal(get('AccentColorMenu')[0].value >>> 0, S.abgr('FF5FA2') >>> 0);
  assert.equal(get('AccentColor')[0].path, S.KEY.dwm);
  assert.equal(get('AutoColorization')[0].value, 0);
  const prevalence = plan.filter(p => p.name === 'ColorPrevalence');
  assert.deepEqual(prevalence.map(p => [p.path, p.value]), [[S.KEY.personalize, 1], [S.KEY.dwm, 0]]);
  assert.equal(get('EnableTransparency').length, 0, 'left alone when not asked');
});

test('light mode alone only touches the two mode values', () => {
  const plan = S.coloursPlan({ mode: 'light', accent: null, accentBars: null, accentTitles: null });
  assert.deepEqual(plan.map(p => [p.name, p.value]), [['AppsUseLightTheme', 1], ['SystemUsesLightTheme', 1]]);
});

test('AutoColorization is written back as the same type it already was', () => {
  const plan = S.coloursPlan({ accent: '00FF00' }, { AutoColorization: 'String' });
  const auto = plan.find(p => p.name === 'AutoColorization');
  assert.deepEqual([auto.kind, auto.value], ['String', '0']);
});

test('taskbar icons left is 0 and centred is 1', () => {
  assert.equal(S.alignPlan('left')[0].value, 0);
  assert.equal(S.alignPlan('center')[0].value, 1);
  assert.equal(S.alignPlan('left')[0].name, 'TaskbarAl');
});

test('saved values are written back exactly, and ones that were missing are removed', () => {
  const plan = S.restorePlan([
    { path: S.KEY.desktop, name: 'WallPaper', kind: 'String', value: 'C:\\a.jpg' },
    { path: S.KEY.desktop, name: 'WallpaperStyle', kind: 'String', value: '6' },
    { path: S.KEY.desktop, name: 'TileWallpaper', kind: null, value: null },
  ], ['WallPaper']);
  assert.deepEqual(plan, [
    { path: S.KEY.desktop, name: 'WallpaperStyle', kind: 'String', value: '6' },
    { path: S.KEY.desktop, name: 'TileWallpaper', kind: null, value: null },
  ]);
});

test("Gel's taskbar look goes into TranslucentTB's settings without losing anything else there", () => {
  const existing = { $schema: 'x', hide_tray: true, desktop_appearance: { accent: 'clear', color: '#00000000', show_peek: false }, ignored_windows: { process_name: ['a.exe'] } };
  const out = S.ttbMerge(existing, { look: 'acrylic', color: '0C0A1A73', solid: '0C0A1A', maximised: 'solid' });
  assert.equal(out.hide_tray, true);
  assert.deepEqual(out.ignored_windows, existing.ignored_windows);
  assert.equal(out.$schema, 'x');
  assert.equal(out.desktop_appearance.accent, 'acrylic');
  assert.equal(out.desktop_appearance.color, '#0C0A1A73');
  assert.equal(out.visible_window_appearance.enabled, false);
  assert.deepEqual([out.maximized_window_appearance.enabled, out.maximized_window_appearance.accent, out.maximized_window_appearance.color], [true, 'opaque', '#0C0A1AFF']);
  assert.equal(existing.desktop_appearance.accent, 'clear', 'the original object is untouched');
  const keep = S.ttbMerge({}, { look: 'blur', color: 'FF5FA266', solid: '000000', maximised: 'keep' });
  assert.equal(keep.maximized_window_appearance.enabled, false);
  assert.equal(keep.desktop_appearance.blur_radius, 14);
});

test("going back to normal gives TranslucentTB Windows' own look", () => {
  const out = S.ttbNormal({ desktop_appearance: { accent: 'acrylic', color: '#FF00FF80' }, maximized_window_appearance: { enabled: true }, language: 'en' });
  assert.equal(out.desktop_appearance.accent, 'normal');
  assert.equal(out.maximized_window_appearance.enabled, false);
  assert.equal(out.visible_window_appearance.enabled, false);
  assert.equal(out.language, 'en');
});

test('what the window sends is checked before anything happens', () => {
  assert.throws(() => S.validateApply(null), /Nothing to apply/);
  assert.throws(() => S.validateApply({ name: 'x' }), /Pick something/);
  assert.throws(() => S.validateApply({ wallpaper: { still: Buffer.from('not a png at all, really not a png, no it is not, honestly not a png') } }), /isn't a PNG/);
  const p = S.validateApply({
    name: 'A'.repeat(100),
    wallpaper: { still: PNG, base: PNG, motion: 'animated', live: { effect: 'lasers', colors: ['ff00ff', 'nope', '#0f0'], amount: 9, speed: -2, clock: true, glow: ['123456'] } },
    windows: { mode: 'purple', accent: 'zzz', accentBars: 'yes', accentTitles: true },
    taskbar: { glass: true, look: 'sparkly', color: '#12345678', solid: '00ff00', maximised: 'solid', align: 'middle' },
  });
  assert.equal(p.name.length, 60);
  assert.equal(p.wallpaper.motion, 'animated');
  assert.equal(p.wallpaper.live.effect, 'none');
  assert.deepEqual(p.wallpaper.live.colors, ['FF00FF', '00FF00']);
  assert.equal(p.wallpaper.live.amount, 1);
  assert.equal(p.wallpaper.live.speed, 0.4);
  assert.equal(p.wallpaper.live.pauseCovered, true);
  assert.deepEqual(p.windows, { mode: null, accent: null, accentBars: null, accentTitles: true, transparency: null });
  assert.deepEqual(p.taskbar, { glass: true, look: 'acrylic', color: '12345678', solid: '00FF00', maximised: 'solid', align: null });
  assert.equal(p.wallpaper.live.media, false);
  assert.equal(p.wallpaper.live.mediaScreen, 'all');
  const np = S.validateApply({ wallpaper: { still: PNG, base: PNG, motion: 'animated', live: { media: true, mediaScreen: '2779098405' } } });
  assert.deepEqual([np.wallpaper.live.media, np.wallpaper.live.mediaScreen], [true, '2779098405']);
  const odd = S.validateApply({ wallpaper: { still: PNG, base: PNG, motion: 'animated', live: { media: true, mediaScreen: '../x' } } });
  assert.equal(odd.wallpaper.live.mediaScreen, 'all');
  const still = S.validateApply({ wallpaper: { still: PNG, base: PNG, motion: 'still' } });
  assert.equal(still.wallpaper.base, null);
  assert.equal(still.wallpaper.live, null);
});

test('every registry value Gel saves and restores is one the Windows helper allows', () => {
  const ps = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  const allowed = {};
  for (const m of ps.matchAll(/'(HKCU:[^']+)' = @\(([^)]*)\)/g)) allowed[m[1]] = [...m[2].matchAll(/'([^']+)'/g)].map(x => x[1]);
  for (const area of Object.keys(S.AREAS)) {
    for (const [key, name] of S.AREAS[area]) {
      assert.ok(allowed[key], `${key} is allowed`);
      assert.ok(allowed[key].includes(name), `${name} is allowed`);
    }
  }
  const planned = [
    ...S.coloursPlan({ mode: 'dark', accent: 'FF0000', accentBars: true, accentTitles: true, transparency: true }),
    ...S.alignPlan('left'), ...S.wallpaperStylePlan(),
  ];
  for (const p of planned) assert.ok(S.AREAS.colours.concat(S.AREAS.wallpaper, S.AREAS.align).some(([k, n]) => k === p.path && n === p.name), `${p.name} is saved before Gel changes it`);
});

test('pictures for other screens come through with their screen ids, and odd ones are dropped', () => {
  const PNGX = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 3)]);
  const out = S.validateApply({
    wallpaper: {
      motion: 'animated', still: PNGX, base: PNGX, live: { effect: 'snow' },
      screens: [
        { ids: ['3062662662', 'nope', 42], base: PNGX },
        { ids: ['7'], base: null },
        { ids: [], base: PNGX },
        'junk',
      ],
    },
  });
  assert.deepEqual(out.wallpaper.screens.map(s => s.ids), [['3062662662', '42']]);
  assert.ok(Buffer.isBuffer(out.wallpaper.screens[0].base));
  assert.throws(() => S.validateApply({ wallpaper: { motion: 'animated', still: PNGX, screens: [{ ids: ['1'], base: Buffer.from('not a png, but long enough to look like something else entirely, honestly') }] } }), /isn't a PNG/);
  assert.deepEqual(S.validateApply({ wallpaper: { motion: 'still', still: PNGX, screens: [{ ids: ['1'], base: PNGX }] } }).wallpaper.screens, [], 'a still wallpaper has no moving pictures');
});
