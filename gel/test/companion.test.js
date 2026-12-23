const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createActor, LINES, SPOTS, LAST } = require('../src/companion/actor.js');
const { FRAMES } = require('../src/companion/frames.js');

const ROOT = path.join(__dirname, '..', 'src', 'companion');
const seeded = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const make = (settings = {}, seed) => {
  const said = [], flights = [];
  const a = createActor({ random: seeded(seed), hour: () => 14, onSay: (t, s) => said.push([t, s]), onFly: () => flights.push(a.name) });
  a.settings(Object.assign({ random: true, walk: true, talk: true, speed: 1 }, settings));
  return { a, said, flights };
};
const run = (a, seconds, each) => { for (let t = 0; t < seconds; t += 1 / 30) { a.step(1 / 30); if (each) each(a); } };
const greeted = (settings, seed) => { const m = make(settings, seed); run(m.a, 8 / ((settings && settings.speed) || 1)); return m; };

test('every frame is there, in a folder for its animation, and small enough to ship', () => {
  assert.equal(FRAMES.length, LAST);
  let total = 0; const folders = new Set();
  for (const f of FRAMES) {
    const file = path.join(ROOT, 'frames', f.file), s = fs.statSync(file);
    total += s.size; folders.add(f.file.split('/')[0]);
    assert.equal(fs.readFileSync(file).subarray(8, 12).toString(), 'WEBP');
    assert.ok(f.x >= 0 && f.y >= 0 && f.w > 100 && f.h > 100, f.file);
  }
  for (const n of ['stand', 'sit', 'idle', 'smile', 'wave', 'wink']) assert.ok(folders.has(n), n);
  assert.ok(total < 14e6, `${(total / 1e6).toFixed(1)} MB`);
});

test('she only ever moves along the video, so she never jumps from one pose to another', () => {
  for (const seed of [3, 11, 99]) {
    const { a } = make({}, seed); let last = a.frame;
    run(a, 900, x => {
      assert.ok(x.frame >= 1 && x.frame <= LAST, String(x.frame));
      assert.ok(Math.abs(x.frame - last) <= 3, `${x.name}: ${last} to ${x.frame}`);
      last = x.frame;
      if (x.name === 'fly' && x.flying) x.landed();
    });
  }
});

test('she says hello with a wave', () => {
  const { a, said } = make();
  let far = 0; run(a, 5, x => { far = Math.max(far, x.frame); });
  assert.ok(far > SPOTS.wave[0]);
  assert.ok(LINES.hello.includes(said[0][0]));
});

test('left alone she sits, smiles, waves, winks, stands up and stretches her wings', () => {
  const { a } = make(); const seen = new Set();
  run(a, 1800, x => { seen.add(x.name); if (x.flying) x.landed(); });
  for (const n of ['idle', 'smile', 'wave', 'wink', 'stand', 'wings', 'happy', 'fly']) assert.ok(seen.has(n), n);
});

test('with random animations off she just sits and breathes', () => {
  const { a } = greeted({ random: false }); const seen = new Set();
  run(a, 900, x => seen.add(x.name));
  assert.deepEqual([...seen], ['idle']);
});

test('told to stay put she never flies off by herself', () => {
  const { a, flights } = make({ walk: false });
  run(a, 1800, x => assert.notEqual(x.name, 'fly'));
  assert.equal(flights.length, 0);
});

test('flying: wings out first, then she goes, and she sits down again where she lands', () => {
  const { a, flights } = greeted();
  a.do('fly');
  run(a, 0.2); assert.equal(flights.length, 0, 'not before her wings are out');
  run(a, 4); assert.equal(flights.length, 1);
  assert.ok(a.flying && a.frame >= SPOTS.wings[0] && a.frame <= SPOTS.wings[1]);
  a.landed(); run(a, 3);
  assert.ok(!a.flying && a.frame >= SPOTS.sit, String(a.frame));
});

test('a click on her head is a pat, anywhere else gets a hop, and too many get you teased', () => {
  const { a } = greeted({ random: false });
  a.click(true); assert.equal(a.name, 'pat'); run(a, 6);
  a.click(false); assert.equal(a.name, 'poke');
  for (let i = 0; i < 6; i++) { run(a, 0.3); a.click(false); }
  assert.equal(a.name, 'tease');
});

test('picked up, her wings come out; put down, she sits again', () => {
  const { a } = greeted({ random: false });
  a.grab(); run(a, 3);
  assert.equal(a.name, 'held');
  assert.ok(a.frame >= SPOTS.wings[0] && a.frame <= SPOTS.wings[1]);
  run(a, 30); assert.equal(a.name, 'held', 'for as long as you hold her');
  a.landed(); run(a, 3);
  assert.ok(a.frame >= SPOTS.sit);
});

test('she dozes off when you are away and waves when you come back', () => {
  const { a, said } = greeted({ random: false });
  a.away(true); run(a, 15);
  assert.equal(a.name, 'sleep');
  assert.ok(a.frame >= SPOTS.shut[0] && a.frame <= SPOTS.shut[1], 'her eyes are shut');
  run(a, 600); assert.equal(a.name, 'sleep');
  assert.ok(a.bits.some(b => b.kind === 'z') && a.bits.length < 12);
  a.away(false); const seen = new Set(); run(a, 14, x => seen.add(x.name));
  assert.ok(seen.has('wave'), [...seen].join());
  assert.ok(said.some(([t]) => LINES.back.includes(t)));
});

test('a click wakes her up', () => {
  const { a } = greeted(); a.do('sleep'); run(a, 8);
  a.click(true); run(a, 2);
  assert.notEqual(a.name, 'sleep');
});

test('a compliment makes her shy', () => {
  const { a, said } = greeted(); a.do('compliment');
  assert.equal(a.name, 'shy');
  assert.ok(LINES.compliment.includes(said[said.length - 1][0]));
});

test('not talking means not a word', () => {
  const { a, said } = make({ talk: false });
  run(a, 600, x => { if (x.flying) x.landed(); }); a.click(true); run(a, 3); a.do('compliment'); run(a, 5);
  assert.equal(said.length, 0);
});

test('sitting still costs next to nothing: only a few new pictures a second', () => {
  const { a } = greeted({ random: false }); let changes = 0, last = a.frame;
  run(a, 60, x => { if (x.frame !== last) { changes++; last = x.frame; } });
  assert.ok(changes / 60 < 14, `${(changes / 60).toFixed(1)} a second`);
  a.do('sleep'); run(a, 8); changes = 0;
  run(a, 60, x => { if (x.frame !== last) { changes++; last = x.frame; } });
  assert.ok(changes / 60 < 5, `${(changes / 60).toFixed(1)} a second asleep`);
});

test('speed makes everything quicker or slower', () => {
  const time = speed => { const { a } = greeted({ random: false, speed }); a.do('wave'); let t = 0; while (a.name === 'wave' && t < 30) { a.step(1 / 60); t += 1 / 60; } return t; };
  assert.ok(time(2) < time(1) * 0.7 && time(0.5) > time(1) * 1.5);
});

test('hearts come and go, and never pile up', () => {
  const { a } = greeted(); a.do('happy'); run(a, 1);
  assert.ok(a.bits.some(b => b.kind === 'heart'));
  for (let i = 0; i < 40; i++) { a.do('happy'); run(a, 1, x => assert.ok(x.bits.length <= 30)); }
});

test('everything she says is short', () => {
  for (const list of Object.values(LINES)) { assert.ok(list.length >= 3); for (const l of list) assert.ok(l.length <= 60, l); }
});
