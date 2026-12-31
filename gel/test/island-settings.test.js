const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ISLAND_DEFAULTS, sanitizeIsland, loadIsland, saveIsland } = require('../desktop/island-settings');

test('the island is off until someone turns it on', () => {
  assert.equal(ISLAND_DEFAULTS.on, false);
  assert.deepEqual(sanitizeIsland(undefined), ISLAND_DEFAULTS);
  assert.deepEqual(ISLAND_DEFAULTS, { on: false, screen: 'main', idle: 'line', popups: { song: true, volume: true, gel: true }, shortcut: true, taskbar: false, motion: 'bouncy', notes: { on: true, off: [] }, oled: false, skin: 'midnight', notch: false, custom: { bg: '1A1033', glow: 'FF2E88' } });
});

test('odd values fall back to the defaults', () => {
  const s = sanitizeIsland({ on: 'yes', screen: 'x', idle: 'blink', popups: 'yes', shortcut: 1 });
  assert.deepEqual(s, ISLAND_DEFAULTS);
  assert.equal(sanitizeIsland({ screen: '-405055327' }).screen, '-405055327');
  assert.equal(sanitizeIsland({ screen: 405055327 }).screen, '405055327');
  assert.deepEqual(sanitizeIsland({ popups: { song: false, junk: true } }).popups, { song: false, volume: true, gel: true });
});

test('a change merges into what was saved', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gel-island-')), 'island.json');
  assert.deepEqual(saveIsland(file, { on: true }), Object.assign({}, ISLAND_DEFAULTS, { on: true }));
  const s = saveIsland(file, { idle: 'hide', popups: { volume: false } });
  assert.equal(s.on, true);
  assert.equal(s.idle, 'hide');
  assert.deepEqual(s.popups, { song: true, volume: false, gel: true });
  assert.deepEqual(loadIsland(file), s);
});

test('a missing or broken file gives the defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-island-'));
  assert.deepEqual(loadIsland(path.join(dir, 'nope.json')), ISLAND_DEFAULTS);
  fs.writeFileSync(path.join(dir, 'bad.json'), '{ not json');
  assert.deepEqual(loadIsland(path.join(dir, 'bad.json')), ISLAND_DEFAULTS);
});

test('using the island as the taskbar turns the island on, and turning the island off ends it', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gel-island-')), 'island.json');
  const on = saveIsland(file, { taskbar: true });
  assert.equal(on.on, true);
  assert.equal(on.taskbar, true);
  const off = saveIsland(file, { on: false });
  assert.equal(off.taskbar, false);
  assert.equal(sanitizeIsland({ on: false, taskbar: true }).taskbar, false, 'never the taskbar without the island');
  assert.equal(sanitizeIsland({ on: true, taskbar: 'yes' }).taskbar, false);
  const back = saveIsland(file, { on: true });
  assert.equal(back.taskbar, false, 'turning the island back on leaves the taskbar where it is');
});

test('animations are bouncy or calm, nothing else', () => {
  assert.equal(sanitizeIsland({ motion: 'calm' }).motion, 'calm');
  assert.equal(sanitizeIsland({ motion: 'wild' }).motion, 'bouncy');
});

test('notifications: on or off, and a list of app ids switched off', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gel-island-')), 'island.json');
  assert.deepEqual(sanitizeIsland({}).notes, { on: true, off: [] });
  const s = sanitizeIsland({ notes: { on: false, off: ['com.squirrel.Discord.Discord', 'com.squirrel.Discord.Discord', 7, '', 'x'.repeat(400)] } });
  assert.deepEqual(s.notes, { on: false, off: ['com.squirrel.Discord.Discord'] }, 'once each, real ids only');
  assert.equal(sanitizeIsland({ notes: { off: Array.from({ length: 300 }, (_, i) => `app${i}`) } }).notes.off.length, 200);
  saveIsland(file, { notes: { off: ['A!App'] } });
  const both = saveIsland(file, { notes: { on: false } });
  assert.deepEqual(both.notes, { on: false, off: ['A!App'] }, 'changing one part keeps the other');
});

test('OLED care is on or off', () => {
  assert.equal(sanitizeIsland({ oled: true }).oled, true);
  assert.equal(sanitizeIsland({ oled: 'yes' }).oled, false);
});

test('the island theme is one of Gel\'s, and your own colours are real colours', () => {
  assert.equal(sanitizeIsland({ skin: 'neon' }).skin, 'neon');
  assert.equal(sanitizeIsland({ skin: 'hotdog' }).skin, 'midnight');
  assert.deepEqual(sanitizeIsland({ custom: { bg: '#ffe066', glow: 'abc' } }).custom, { bg: 'FFE066', glow: 'AABBCC' });
  assert.deepEqual(sanitizeIsland({ custom: { bg: 'url(x)', glow: 5 } }).custom, { bg: '1A1033', glow: 'FF2E88' });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gel-island-')), 'island.json');
  saveIsland(file, { custom: { bg: '112233' } });
  assert.deepEqual(saveIsland(file, { custom: { glow: '445566' } }).custom, { bg: '112233', glow: '445566' }, 'changing one colour keeps the other');
});
