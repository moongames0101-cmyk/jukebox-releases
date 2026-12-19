// The watchdog on the Windows build machine, with Gel itself:
//   - Gel frozen on purpose: the watchdog closes it and starts it again (--gel-recovered=freeze)
//   - Gel crashed on purpose: started again (--gel-recovered=crash)
//   - Gel ended the way Task Manager's End task does (exit code 1): left closed
// Gel runs here with the island on (not as the taskbar), so a Gel started in the background
// stays up. island.json is put back afterwards.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const electron = require('electron');

const appDir = path.join(__dirname, '..', '..');
const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const islandPath = path.join(dataDir, 'island.json');
const runsPath = path.join(dataDir, 'gel-runs.json');
const gelLog = path.join(dataDir, 'gel.log');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = [];
const notes = [];
const note = line => { notes.push(line); console.log(line); };
const ps = cmd => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', windowsHide: true, timeout: 60000 }).trim(); } catch (err) { return ''; } };
// Gels (Electron with this app folder) and how each was started
const gels = () => {
  const out = ps(`Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -notlike '*--type=*' } | ForEach-Object { "$($_.ProcessId)|$($_.CommandLine)" }`);
  return out.split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf('|'); return { pid: Number(l.slice(0, i)), cmd: l.slice(i + 1) }; });
};
const logText = () => { try { return fs.readFileSync(gelLog, 'utf8'); } catch (_) { return ''; } };
const watchdogLog = () => { try { return fs.readFileSync(path.join(dataDir, 'gel-watchdog.log'), 'utf8').trim().replace(/\r?\n/g, ' / '); } catch (err) { return `none (${err.code})`; } };
async function until(fn, ms) {
  const start = Date.now();
  while (Date.now() - start < ms) { const v = await fn(); if (v) return { ok: true, value: v, after: Date.now() - start }; await sleep(1000); }
  return { ok: false, after: Date.now() - start };
}
const endAll = () => { for (const g of gels()) { try { process.kill(g.pid); } catch (_) { /* gone */ } } };

async function round(flag, want) {
  try { fs.unlinkSync(path.join(dataDir, 'gel-restarts.txt')); } catch (_) { /* first */ }
  try { fs.unlinkSync(runsPath); } catch (_) { /* first */ }
  const before = logText().length;
  const gel = spawn(electron, [appDir, '--gel-watchdog', flag], { stdio: 'ignore' });
  note(`${flag}: Gel is pid ${gel.pid}`);
  const back = await until(() => gels().find(g => g.pid !== gel.pid && g.cmd.includes(`--gel-recovered=${want}`)), 150000);
  const said = logText().slice(before).split(/\r?\n/).filter(l => /watchdog|freez|crash|started|last run/.test(l)).slice(-8);
  note(`${flag}: started again ${back.ok} after ${back.after}ms; log: ${said.join(' / ')}; watchdog: ${watchdogLog()}`);
  if (!back.ok) problems.push(`the watchdog didn't start Gel again after a ${want}`);
  if (back.ok && !logText().slice(before).includes('watchdog')) problems.push(`nothing about the ${want} in gel.log`);
  // The Gel that came back knows why
  if (back.ok) {
    const r = await until(() => { try { const j = JSON.parse(fs.readFileSync(runsPath, 'utf8')); return j.trouble && j.trouble.length ? j : null; } catch (_) { return null; } }, 20000);
    note(`${flag}: run record ${r.ok ? JSON.stringify(r.value.trouble) : 'not written'}`);
    if (!r.ok) problems.push(`the Gel started again after a ${want} didn't note it`);
  }
  endAll();
  await sleep(3000);
}

(async () => {
  const islandBefore = fs.existsSync(islandPath) ? fs.readFileSync(islandPath) : null;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(islandPath, JSON.stringify({ on: true, taskbar: false }));
    await round('--gel-freeze-test', 'freeze');
    await round('--gel-crash-test', 'crash');

    // Closed on purpose: left closed
    const gel = spawn(electron, [appDir, '--gel-watchdog'], { stdio: 'ignore' });
    await sleep(30000);
    ps(`taskkill /F /PID ${gel.pid}`);
    await sleep(15000);
    const after = gels();
    note(`ended on purpose: Gels now ${JSON.stringify(after.map(g => g.pid))}; watchdog: ${watchdogLog()}`);
    if (after.length) problems.push('Gel was started again after being ended on purpose');
  } catch (err) {
    problems.push(`the check itself failed: ${err.message}`);
  } finally {
    endAll();
    await sleep(2000);
    // The crashes and freezes here were on purpose: the next Gel shouldn't start in safe mode
    for (const f of [runsPath, path.join(dataDir, 'gel-restarts.txt'), path.join(dataDir, 'gel-watchdog.on')]) { try { fs.unlinkSync(f); } catch (_) { /* none */ } }
    if (islandBefore) fs.writeFileSync(islandPath, islandBefore); else { try { fs.unlinkSync(islandPath); } catch (_) { /* none */ } }
  }
  const summary = JSON.stringify({ ok: !problems.length, problems, notes });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Watchdog::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(problems.length ? 1 : 0);
})();
