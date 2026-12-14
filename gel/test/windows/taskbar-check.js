// "Use the island as my taskbar" on the Windows build machine. Windows' taskbar has to disappear
// while Gel runs and always come back: when Gel quits, and when Gel is killed outright (the
// watcher Gel leaves behind does that). A taskbar that never comes back would be the worst
// thing this feature could do, so this check blocks a release.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const electron = require('electron');
const { createHelper } = require('../../desktop/helper');

const tmp = process.env.RUNNER_TEMP || os.tmpdir();
const out = path.join(tmp, 'gel-taskbar-check.txt');
const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const islandPath = path.join(dataDir, 'island.json');
const originalPath = path.join(dataDir, 'original.json');
const HIDE_WITHIN = 25000;
const BACK_WITHIN = 5000;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const gelSaid = [];
const guardLog = () => { try { return fs.readFileSync(path.join(dataDir, 'taskbar-guard.log'), 'utf8').trim().replace(/\r?\n/g, ' / '); } catch (err) { return `none (${err.code})`; } };
const ps = cmd => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', windowsHide: true, timeout: 60000 }).trim(); } catch (err) { return `couldn't tell (${err.message.split('\n')[0]})`; } };
// Every watcher that's running: who started it, when, how much it has run and what its threads are doing
const watchers = () => ps("Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*taskbar-guard*' } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; $t = if ($p) { ($p.Threads | ForEach-Object { \"$($_.ThreadState)/$($_.WaitReason)\" } | Group-Object | ForEach-Object { \"$($_.Count)x$($_.Name)\" }) -join ',' } else { 'gone' }; \"pid $($_.ProcessId) parent $($_.ParentProcessId) started $($_.CreationDate.ToString('HH:mm:ss.fff')) cpu $([int]($p.TotalProcessorTime.TotalMilliseconds))ms threads $t\" }") || 'none';
const problems = [];
const notes = [];
const note = line => { notes.push(line); console.log(line); };

async function waitFor(h, test, ms) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < ms) {
    try { last = await h.call('taskbar-state', {}, { timeout: 20000 }); } catch (_) { last = null; }
    if (last && test(last)) return { ok: true, after: Date.now() - start, state: last };
    await sleep(250);
  }
  return { ok: false, after: Date.now() - start, state: last };
}

// --gel-quit-check quits by itself after 12 s; --gel-island-check stays up for a minute
function startGel(flag) {
  try { fs.unlinkSync(out); } catch (_) { /* first run */ }
  const child = spawn(electron, [path.join(__dirname, '..', '..'), flag], {
    env: Object.assign({}, process.env, { GEL_QUIT_CHECK_OUT: out }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const grab = chunk => {
    process.stdout.write(chunk);
    for (const line of String(chunk).split(/\r?\n/)) if (/taskbar|watcher|pins|helper/i.test(line)) gelSaid.push(`[${child.pid}] ${line.trim().slice(0, 300)}`);
  };
  child.stdout.on('data', grab);
  child.stderr.on('data', grab);
  const exited = new Promise(resolve => child.on('exit', code => resolve(code)));
  return { child, exited };
}
const savedOriginal = () => { try { return JSON.parse(fs.readFileSync(originalPath, 'utf8')); } catch (_) { return {}; } };

(async () => {
  const h = createHelper({ dataDir: tmp });
  const islandBefore = fs.existsSync(islandPath) ? fs.readFileSync(islandPath) : null;
  let before = null;
  try {
    before = await h.call('taskbar-state', {}, { timeout: 60000 });
    note(`before: ${JSON.stringify(before)}`);
    if (!before.bars) {
      console.log('::notice title=Island taskbar::This machine has no taskbar, so there is nothing to hide.');
      return;
    }
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(islandPath, JSON.stringify({ on: true, taskbar: true }));
    const gone = s => s.visible === 0;
    const back = s => s.visible === s.bars && s.autohide === before.autohide;

    // 1. Gel hides it, then quits normally ("Quit Gel", "Restart and update")
    let gel = startGel('--gel-quit-check');
    let r = await waitFor(h, gone, HIDE_WITHIN);
    note(`quit run: hidden ${r.ok} after ${r.after}ms ${JSON.stringify(r.state)}`);
    note(`quit run: Gel is pid ${gel.child.pid}; watchers: ${watchers()}`);
    if (!r.ok) problems.push(`Gel didn't hide the taskbar within ${HIDE_WITHIN / 1000}s`);
    else {
      const saved = savedOriginal().taskbarHide;
      if (!saved || saved.autohide !== before.autohide) problems.push(`Gel didn't save how auto-hide was first (${JSON.stringify(saved)})`);
    }
    const code = await Promise.race([gel.exited, sleep(60000).then(() => 'still running')]);
    note(`quit run: Gel closed (${code}); watcher log: ${guardLog()}; watchers: ${watchers()}`);
    r = await waitFor(h, back, BACK_WITHIN);
    note(`quit run: back ${r.ok} after ${r.after}ms ${JSON.stringify(r.state)}`);
    if (!r.ok) problems.push(`after Gel quit, the taskbar wasn't back as it was within ${BACK_WITHIN / 1000}s`);
    if (savedOriginal().taskbarHide) problems.push('after Gel quit, the saved auto-hide setting was left behind');
    let text = '';
    try { text = fs.readFileSync(out, 'utf8'); } catch (_) { /* reported below */ }
    const islandNote = text.split(/\r?\n/).find(l => / island \{/.test(l));
    let isl = null;
    try { isl = islandNote ? JSON.parse(islandNote.slice(islandNote.indexOf('{'))) : null; } catch (_) { isl = null; }
    if (!isl || !isl.taskbar) problems.push(`Gel didn't say the island was the taskbar (${islandNote || 'no note'})`);
    else if (isl.state && isl.state.bounds && isl.state.bounds.width !== Math.min(900, isl.primary.width)) problems.push(`the island wasn't widened for the dock (${JSON.stringify(isl.state.bounds)})`);

    // 2. Gel is killed while it's hidden: the watcher brings it back
    gel = startGel('--gel-island-check');
    r = await waitFor(h, gone, HIDE_WITHIN);
    note(`kill run: hidden ${r.ok} after ${r.after}ms`);
    await sleep(1500);
    note(`kill run: Gel is pid ${gel.child.pid}; watcher log before the kill: ${guardLog()}`);
    note(`kill run: watchers before the kill: ${watchers()}`);
    if (!r.ok) problems.push(`the second time, Gel didn't hide the taskbar within ${HIDE_WITHIN / 1000}s`);
    else {
      execFileSync('taskkill.exe', ['/F', '/PID', String(gel.child.pid)], { windowsHide: true });
      note(`kill run: killed Gel (pid ${gel.child.pid})`);
      await Promise.race([gel.exited, sleep(10000)]);
      r = await waitFor(h, back, BACK_WITHIN);
      note(`kill run: back ${r.ok} after ${r.after}ms ${JSON.stringify(r.state)}`);
      if (!r.ok) problems.push(`after Gel was killed, the taskbar wasn't back as it was within ${BACK_WITHIN / 1000}s`);
      if (!r.ok) {
        // How long it really took, if it came back at all
        const late = await waitFor(h, back, 20000);
        note(`kill run: back ${late.ok} after another ${late.after}ms`);
      }
      note(`kill run: watcher log after the kill: ${guardLog()}`);
      note(`kill run: watchers after the kill: ${watchers()}`);
    }
  } catch (err) {
    problems.push(`the check itself failed: ${err.message}`);
  } finally {
    try { if (islandBefore) fs.writeFileSync(islandPath, islandBefore); else fs.unlinkSync(islandPath); } catch (_) { /* tidy-up only */ }
    const o = savedOriginal();
    if (o.taskbarHide) { delete o.taskbarHide; try { fs.writeFileSync(originalPath, JSON.stringify(o, null, 2)); } catch (_) { /* tidy-up only */ } }
    // Whatever happened, leave the build machine with its taskbar
    if (before && before.bars) { try { await h.call('taskbar-hide', { hide: false, autohide: before.autohide }, { timeout: 60000 }); } catch (_) { /* nothing more to do */ } }
    h.stop();
  }
  // Diagnosis: start the watcher straight from this check a few ways, with nothing to wait for
  // (Gel pid 0), and see which ones run. The taskbar is already back, so showing it changes nothing.
  if (problems.length && before && before.bars) {
    const { GUARD_SCRIPT } = require('../../desktop/taskbar');
    const ways = [
      ['detached, hidden window (as Gel)', true, ['-WindowStyle', 'Hidden']],
      ['detached, no window style', true, []],
      ['attached', false, ['-WindowStyle', 'Hidden']],
    ];
    for (const [name, detached, extra] of ways) {
      const dir = fs.mkdtempSync(path.join(tmp, 'guard-'));
      const file = path.join(dir, 'taskbar-guard.ps1');
      fs.writeFileSync(file, GUARD_SCRIPT);
      const t0 = Date.now();
      const c = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', ...extra, '-ExecutionPolicy', 'Bypass', '-File', file, '-GelPid', '0', '-AutoHide', String(before.autohide)], { detached, windowsHide: true, stdio: 'ignore' });
      if (detached) c.unref();
      let logText = '';
      while (Date.now() - t0 < 20000 && !/done/.test(logText)) { await sleep(250); try { logText = fs.readFileSync(path.join(dir, 'taskbar-guard.log'), 'utf8').trim().replace(/\r?\n/g, ' / '); } catch (_) { logText = ''; } }
      note(`try ${name}: ${Date.now() - t0}ms: ${logText || 'no log'}`);
    }
  }
  if (gelSaid.length) note(`Gel said: ${gelSaid.slice(0, 30).join(' / ')}`);
  const summary = JSON.stringify({ ok: !problems.length, problems, notes });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Island taskbar hides and always comes back::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(problems.length ? 1 : 0);
})();
