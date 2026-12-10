// Starts Gel with --gel-desktop-selftest on the Windows build machine and reports what it found.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const electron = require('electron');
const out = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'gel-selftest.json');
try { fs.unlinkSync(out); } catch (_) { /* first run */ }
const child = spawn(electron, [path.join(__dirname, '..', '..'), '--gel-desktop-selftest'], {
  env: Object.assign({}, process.env, { GEL_SELFTEST_OUT: out, ELECTRON_ENABLE_LOGGING: '1' }),
  stdio: 'inherit',
});
const timer = setTimeout(() => { console.log('the self-check took too long'); child.kill(); }, 150000);
child.on('exit', code => {
  clearTimeout(timer);
  let result = { ok: false, error: 'no result file' };
  try { result = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (_) { /* reported below */ }
  console.log(JSON.stringify(Object.assign({}, result, { shotBefore: undefined, runs: (result.runs || []).map(r => Object.assign({}, r, { shot: undefined })) }), null, 2));
  const shots = { before: result.shotBefore, runs: (result.runs || []).map(r => r.shot) };
  const runs = (result.runs || []).map(r => Object.assign({}, r, { shot: undefined }));
  const summary = JSON.stringify({ ok: result.ok, mode: result.mode, error: result.error, minimised: result.minimised, before: result.before, runs, log: (result.log || []).slice(-8) });
  console.log(`::notice title=Screenshots::${JSON.stringify(shots)}`);
  console.log(`::${result.ok ? 'notice' : 'error'} title=Animated wallpaper::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(result.ok && code === 0 ? 0 : 1);
});
