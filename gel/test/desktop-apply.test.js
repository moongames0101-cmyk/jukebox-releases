const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/lib/desktop-themes.js');
const A = require('../src/lib/desktop-apply.js');

const DISPLAYS = [
  { id: '1', primary: true, width: 1920, height: 1080 },
  { id: '2', primary: false, width: 1366, height: 768 },
  { id: '3', primary: false, width: 1080, height: 1920 },
];

function recorder() {
  const renders = [];
  const render = async (width, height, particles) => { renders.push([width, height, particles]); return new Uint8Array([renders.length]); };
  return { renders, render };
}

test('paints one picture per screen shape for an animated wallpaper', async () => {
  const theme = D.fromPreset(D.THEMES[0]);
  const settings = D.sanitizeSettings({ wallpaper: { on: true, motion: 'animated' } });
  const { renders, render } = recorder();
  const p = await A.buildPayload({ D, theme, settings, displays: DISPLAYS, render });
  assert.equal(p.name, theme.name);
  assert.ok(p.taskbar && p.windows, 'the taskbar and Windows colours come along');
  assert.deepEqual(renders.map(r => r.slice(0, 2)), [[1920, 1920], [1920, 1080], [1920, 1080]], 'the upright screen first, then the still and the moving main picture');
  assert.equal(p.wallpaper.motion, 'animated');
  assert.deepEqual(p.wallpaper.screens.map(s => s.ids), [['3']]);
  assert.equal(renders[2][2], false, 'the moving picture has no frozen particles');
  assert.ok(p.wallpaper.live, 'the animated wallpaper plan comes along');
});

test('a still wallpaper has no moving pictures, and no wallpaper paints nothing', async () => {
  const theme = D.fromPreset(D.THEMES[0]);
  const { renders, render } = recorder();
  const still = await A.buildPayload({ D, theme, settings: D.sanitizeSettings({ wallpaper: { on: true, motion: 'still' } }), displays: DISPLAYS, render });
  assert.equal(renders.length, 1);
  assert.equal(still.wallpaper.base, null);
  assert.deepEqual(still.wallpaper.screens, []);
  assert.equal(still.wallpaper.live, null);
  const none = await A.buildPayload({ D, theme, settings: D.sanitizeSettings({ wallpaper: { on: false } }), displays: DISPLAYS, render });
  assert.equal(none.wallpaper, undefined);
  assert.equal(renders.length, 1);
});

test('steps through the themes and wraps round', () => {
  const saved = [Object.assign(D.fromPreset(D.THEMES[3]), { name: 'Mine', savedId: 'ds-1', id: 'ds-1' })];
  const list = A.themeList({ D, saved });
  assert.equal(list.length, D.THEMES.length + 1);
  assert.equal(list[0].presetId, D.THEMES[0].id);
  assert.equal(list.at(-1).savedId, 'ds-1');
  assert.equal(A.stepTheme(list, list[0], 1).presetId, D.THEMES[1].id);
  assert.equal(A.stepTheme(list, list[0], -1).savedId, 'ds-1', 'back from the first goes to the last');
  assert.equal(A.stepTheme(list, list.at(-1), 1).presetId, D.THEMES[0].id);
  const edited = Object.assign({}, list[2], { name: 'Edited' });
  assert.equal(A.stepTheme(list, edited, 1).presetId, D.THEMES[3].id, 'found by which theme it came from');
  assert.equal(A.stepTheme(list, { name: 'unknown' }, 1).presetId, D.THEMES[0].id);
});
