const { test } = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('../package.json');

// Other Electron apps (the Claude app, code editors) open any .asar file they come across and
// keep it open, which stops Gel's updater from moving the old version out of the way
// ("Failed to uninstall old application files"). Shipping plain files avoids that.
test('Gel installs as plain files, not an app.asar archive', () => {
  assert.equal(pkg.build.asar, false);
});

test('the installer includes every part of Gel', () => {
  for (const f of ['main.js', 'preload.js', 'src/**/*', 'roblox/**/*', 'youtube/**/*', 'desktop/**/*']) assert.ok(pkg.build.files.includes(f), f);
});

test('Spicetify and TranslucentTB from the Windows build go into the installer', () => {
  const pkg = require('../package.json');
  const extra = pkg.build.extraResources || [];
  assert.ok(extra.some(e => e.from === 'vendor' && e.to === 'vendor'), 'vendor folder is bundled');
});

test("every file Gel's windows load from the app folder goes into the installer", () => {
  const pkg = require('../package.json');
  for (const f of ['main.js', 'preload.js', 'preload-island.js', 'preload-companion.js']) assert.ok(pkg.build.files.includes(f), `${f} is packaged`);
  assert.ok(pkg.build.files.includes('src/**/*'), 'the island page (src/island) is packaged');
});
