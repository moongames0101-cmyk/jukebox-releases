const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createScreens } = require('../desktop/screens');

const D = (id, label, x, w = 1920, h = 1080, y = 0) => ({ id, label, bounds: { x, y, width: w, height: h }, size: { width: w, height: h }, scaleFactor: 1 });
function gel(displays, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-screens-'))) {
  const screen = { list: displays, getAllDisplays: () => screen.list, getPrimaryDisplay: () => screen.list[0] };
  return { s: createScreens({ dataDir: dir, screen }), screen, dir };
}

test('a screen keeps its place though Windows numbers it afresh at every start', () => {
  const a = gel([D(11, 'ASUS', 0), D(22, 'LG', 1920), D(33, 'LG', -1920)]); a.s.remember();
  const b = gel([D(901, 'ASUS', 0), D(902, 'LG', 1920), D(903, 'LG', -1920)], a.dir);
  assert.equal(b.s.now('11'), '901'); assert.equal(b.s.now('22'), '902', 'two the same are told apart by where they stand'); assert.equal(b.s.now('33'), '903');
  b.s.remember();
  const c = gel([D(71, 'LG', -1920), D(72, 'LG', 1920), D(73, 'ASUS', 0)], a.dir);
  assert.equal(c.s.now('22'), '72', 'and the start after that'); assert.equal(c.s.now('902'), '72');
});

test('one that is still there keeps its number; "main" and unknown ones stay as they are', () => {
  const a = gel([D(11, 'ASUS', 0), D(22, 'LG', 1920)]); a.s.remember();
  assert.equal(a.s.now('22'), '22'); assert.equal(a.s.now('main'), 'main'); assert.equal(a.s.now('all'), 'all'); assert.equal(a.s.now('555'), '555');
});

test('one that is switched off is not mistaken for another, and is found once it is back', () => {
  const a = gel([D(11, 'ASUS', 0), D(22, 'LG', 1920, 2560, 1440)]); a.s.remember();
  const b = gel([D(901, 'ASUS', 0)], a.dir); assert.equal(b.s.now('22'), '22'); b.s.remember();
  b.screen.list = [D(901, 'ASUS', 0), D(902, 'LG', 1920, 2560, 1440)]; assert.equal(b.s.now('22'), '902');
});

test('moved somewhere else, or without a name, it is still found when there is no doubt', () => {
  const a = gel([D(11, 'ASUS', 0), D(22, 'LG', 1920, 2560, 1440), D(44, '', 4480, 1280, 720)]); a.s.remember();
  const b = gel([D(901, 'ASUS', 0), D(902, 'LG', -2560, 2560, 1440), D(904, '', 4480, 1280, 720)], a.dir);
  assert.equal(b.s.now('22'), '902'); assert.equal(b.s.now('44'), '904');
});

test('the list never grows for ever, and a damaged one is no trouble', () => {
  const a = gel([D(1, 'ASUS', 0)]);
  for (let i = 2; i < 200; i++) { a.screen.list = [D(i, 'ASUS', 0)]; a.s.remember(); }
  const file = path.join(a.dir, 'gel-screens.json'); assert.ok(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).length <= 60);
  assert.equal(a.s.now('198'), '199');
  fs.writeFileSync(file, '{broken'); const b = gel([D(5, 'ASUS', 0)], a.dir); assert.equal(b.s.now('198'), '198'); b.s.remember(); assert.equal(b.s.now('5'), '5');
});
