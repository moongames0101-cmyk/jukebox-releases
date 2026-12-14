// Starts Gel on the Windows build machine with the animated wallpaper on, then has it quit the way
// the tray's "Quit Gel" and "Restart and update" do. Gel has to close completely: an update can only
// replace Gel once the old one has gone, and a Gel that never closes keeps every new Gel from opening.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const electron = require('electron');
const { solidPng } = require('../../desktop/selftest');

const tmp = process.env.RUNNER_TEMP || os.tmpdir();
const out = path.join(tmp, 'gel-quit-check.txt');
const img = path.join(tmp, 'gel-quit-check.png');
const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const livePath = path.join(dataDir, 'live.json');
const islandPath = path.join(dataDir, 'island.json');
const LIMIT = 60000; // Gel gets this long from starting to having closed
const QUIT_WITHIN = 15000;

fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(img, solidPng(160, 90, [95, 162, 255]));
const savedBefore = fs.existsSync(livePath) ? fs.readFileSync(livePath) : null;
fs.writeFileSync(livePath, JSON.stringify({
  on: true,
  config: {
    image: img, effect: 'snow', colors: ['FFFFFF', '9EC1FF'], glow: ['4A7BD8', '9EC1FF', '749EEC'], amount: 0.5, speed: 1,
    drift: true, clock: true, clockInk: 'FFFFFF', clockGlow: '4A7BD8', bg: '5FA2FF', pauseCovered: true, media: true, mediaScreen: 'all',
  },
}));
const islandBefore = fs.existsSync(islandPath) ? fs.readFileSync(islandPath) : null;
fs.writeFileSync(islandPath, JSON.stringify({ on: true }));
try { fs.unlinkSync(out); } catch (_) { /* first run */ }

const started = Date.now();
const child = spawn(electron, [path.join(__dirname, '..', '..'), '--gel-quit-check'], {
  env: Object.assign({}, process.env, { GEL_QUIT_CHECK_OUT: out }),
  stdio: 'inherit',
});
let killed = false;
const timer = setTimeout(() => { killed = true; child.kill(); }, LIMIT);

child.on('exit', code => {
  const ended = Date.now();
  clearTimeout(timer);
  try { if (savedBefore) fs.writeFileSync(livePath, savedBefore); else fs.unlinkSync(livePath); } catch (_) { /* tidy-up only */ }
  try { if (islandBefore) fs.writeFileSync(islandPath, islandBefore); else fs.unlinkSync(islandPath); } catch (_) { /* tidy-up only */ }

  let text = '';
  try { text = fs.readFileSync(out, 'utf8'); } catch (_) { /* reported below */ }
  const steps = text.split(/\r?\n/).filter(Boolean).map(l => {
    const i = l.indexOf(' ');
    return { t: Number(l.slice(0, i)), what: l.slice(i + 1) };
  });
  const find = start => steps.find(s => s.what.startsWith(start));
  const wallpaper = find('wallpaper ');
  let st = null;
  try { st = wallpaper ? JSON.parse(wallpaper.what.slice('wallpaper '.length)) : null; } catch (_) { /* reported below */ }
  const quitting = find('quitting');

  const problems = [];
  if (!st || !st.running) problems.push('the animated wallpaper never came up, so this check proves nothing');
  // The island: shown at the top centre of the main screen, always on top, never focused
  const islandNote = find('island ');
  let isl = null;
  try { isl = islandNote ? JSON.parse(islandNote.what.slice('island '.length)) : null; } catch (_) { /* reported below */ }
  if (!isl || !isl.state || !isl.state.shown) problems.push('the island never showed');
  else {
    const b = isl.state.bounds;
    const p = isl.primary;
    if (!(b.width === 560 && b.y === p.y && b.x === p.x + Math.round((p.width - 560) / 2))) problems.push(`the island isn't at the top centre of the main screen (${JSON.stringify(b)} on ${JSON.stringify(p)})`);
    if (!isl.window || !isl.window.onTop) problems.push("the island isn't always on top");
    if (isl.window && isl.window.focused) problems.push('the island took the focus');
  }
  if (!quitting) problems.push('Gel never got as far as quitting');
  if (killed) problems.push(`Gel was still running ${LIMIT / 1000}s after it started: it never finished quitting`);
  else if (quitting && ended - quitting.t > QUIT_WITHIN) problems.push(`Gel took ${Math.round((ended - quitting.t) / 1000)}s to close`);
  if (find('forced')) problems.push('Gel only closed because its quit watchdog forced it to');

  const timeline = steps.map(s => `${((s.t - started) / 1000).toFixed(1)}s ${s.what}`)
    .concat([`${((ended - started) / 1000).toFixed(1)}s ${killed ? 'killed by this check' : `closed (exit code ${code})`}`]);
  console.log(timeline.join('\n'));
  const summary = JSON.stringify({ ok: !problems.length, problems, timeline });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Quit with the animated wallpaper and the island on::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(problems.length ? 1 : 0);
});
