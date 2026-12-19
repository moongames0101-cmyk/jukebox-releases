const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const U = require('../desktop/updates');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gel-upd-'));

test('update choices: off by default, early updates on request, and a version to skip', () => {
  const dir = tmp();
  const prefs = U.createUpdatePrefs(path.join(dir, 'updates.json'));
  assert.deepEqual(prefs.get(), { early: false, skip: null });
  prefs.set({ early: true });
  assert.deepEqual(U.createUpdatePrefs(path.join(dir, 'updates.json')).get(), { early: true, skip: null });
  prefs.set({ skip: '1.3.62' });
  assert.deepEqual(prefs.get(), { early: true, skip: '1.3.62' });
  prefs.set({ skip: 'not a version', early: 'yes' });
  assert.deepEqual(prefs.get(), { early: true, skip: null }, 'only real versions and a real yes/no are kept');
  fs.writeFileSync(path.join(dir, 'updates.json'), '{broken');
  assert.deepEqual(U.createUpdatePrefs(path.join(dir, 'updates.json')).get(), { early: false, skip: null });
});

test('early updates read beta.yml, everyone else latest.yml', () => {
  assert.equal(U.channelFor({ early: true }), 'beta');
  assert.equal(U.channelFor({ early: false }), 'latest');
});

test('a version that went wrong here is not downloaded again; a newer one is', () => {
  assert.equal(U.shouldDownload('1.3.62', { skip: '1.3.62' }), false);
  assert.equal(U.shouldDownload('1.3.63', { skip: '1.3.62' }), true);
  assert.equal(U.shouldDownload('1.3.63', { skip: null }), true);
});

test("each downloaded installer is kept, with the running version's, so Gel can go back; older ones are removed", () => {
  const dir = tmp();
  const kept = path.join(dir, 'installers');
  fs.mkdirSync(kept);
  for (const v of ['1.3.58', '1.3.60', '1.3.61']) fs.writeFileSync(path.join(kept, `Gel-Setup-${v}.exe`), v);
  fs.writeFileSync(path.join(kept, 'notes.txt'), 'not ours');
  const pending = path.join(dir, 'Gel-Setup-1.3.62.exe');
  fs.writeFileSync(pending, 'new');
  const r = U.keepInstaller({ dir: kept, downloaded: pending, version: '1.3.62', current: '1.3.61' });
  assert.equal(r, path.join(kept, 'Gel-Setup-1.3.62.exe'));
  assert.deepEqual(fs.readdirSync(kept).sort(), ['Gel-Setup-1.3.61.exe', 'Gel-Setup-1.3.62.exe', 'notes.txt']);
  assert.equal(fs.readFileSync(r, 'utf8'), 'new');
  assert.equal(U.keepInstaller({ dir: kept, downloaded: path.join(dir, 'missing.exe'), version: '1.3.63', current: '1.3.62' }), null);
  assert.equal(U.keepInstaller({ dir: kept, downloaded: pending, version: '../x', current: '1.3.62' }), null);
  assert.equal(U.keptInstaller(kept, '1.3.61'), path.join(kept, 'Gel-Setup-1.3.61.exe'));
  assert.equal(U.keptInstaller(kept, '1.3.50'), null);
  assert.equal(U.keptInstaller(kept, '..\\..\\x'), null);
});
