const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogFile } = require('../desktop/log-file');

test("Gel's log: one line each with the time, and the older half kept when it gets big", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-log-'));
  const file = path.join(dir, 'gel.log');
  let t = Date.UTC(2026, 11, 17, 15, 56, 9, 11);
  const log = createLogFile({ file, maxBytes: 200, now: () => t });
  log('helper stuck on windows for 30s; starting a new one');
  assert.equal(fs.readFileSync(file, 'utf8'), '2026-12-17 15:56:09.011 helper stuck on windows for 30s; starting a new one\n');
  log('line\nwith a break');
  assert.match(fs.readFileSync(file, 'utf8'), /line with a break\n$/, 'one line per entry');
  for (let i = 0; i < 10; i++) { t += 1000; log(`entry ${i}`); }
  assert.ok(fs.statSync(file).size <= 200);
  assert.ok(fs.existsSync(`${file}.old`), 'the earlier part is kept beside it');
  assert.match(fs.readFileSync(file, 'utf8') + fs.readFileSync(`${file}.old`, 'utf8'), /entry 9/);
});

test("a log that can't be written doesn't stop Gel", () => {
  const log = createLogFile({ file: path.join(os.tmpdir(), 'no-such-folder-gel', 'x', 'gel.log') });
  assert.doesNotThrow(() => log('hello'));
});
