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
  console.log(JSON.stringify(result, null, 2));
  const summary = JSON.stringify({ ok: result.ok, mode: result.mode, error: result.error, live: result.live, attached: result.attached, pages: result.pages, paused: result.pausedAnimations, after: result.windowsAfterStop, log: (result.log || []).slice(-6) });
  console.log(`::${result.ok ? 'notice' : 'error'} title=Animated wallpaper::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(result.ok && code === 0 ? 0 : 1);
});
