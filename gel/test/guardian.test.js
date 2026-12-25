const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const G = require('../desktop/guardian');

const MIN = 60 * 1000;
function setup(extra = {}) {
  const dir = extra.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'gel-guard-'));
  const spawned = [];
  const timers = [];
  const logged = [];
  let clock = extra.clock || Date.UTC(2026, 11, 19, 12, 0, 0);
  const g = G.createGuardian({
    dataDir: dir, pid: extra.pid || 4242, exe: 'C:\\Users\\moong\\AppData\\Local\\Programs\\gel\\Gel.exe', appArg: extra.appArg || '',
    version: extra.version || '1.3.61', now: () => clock, log: l => logged.push(l),
    spawn: (cmd, args, opts) => { spawned.push({ cmd, args, opts }); return { on() {}, unref() {} }; },
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.live = false; },
    installerFor: extra.installerFor || (() => null),
    alive: extra.alive || (() => true),
  });
  return { g, dir, spawned, timers, logged, tick: ms => { clock += ms; }, at: () => clock };
}
const journal = dir => JSON.parse(fs.readFileSync(path.join(dir, G.RUNS_FILE), 'utf8'));

test('the watchdog starts as its own hidden PowerShell, knowing which Gel to watch and how to start it again', () => {
  const s = setup({ appArg: 'C:\\gel' });
  s.g.begin([]);
  s.g.startWatching();
  assert.equal(s.spawned.length, 1);
  const { cmd, args, opts } = s.spawned[0];
  assert.equal(cmd, 'powershell.exe');
  assert.deepEqual(args.slice(-11), ['-File', path.join(s.dir, G.WATCHDOG_FILE), '-GelPid', '4242', '-Exe', 'C:\\Users\\moong\\AppData\\Local\\Programs\\gel\\Gel.exe', '-AppArg', 'C:\\gel', '-Token', fs.readFileSync(path.join(s.dir, G.WATCHDOG_TOKEN), 'utf8'), '-Hop']);
  assert.equal(opts.windowsHide, true);
  assert.equal(fs.readFileSync(path.join(s.dir, G.WATCHDOG_FILE), 'utf8'), G.WATCHDOG_SCRIPT);
  assert.equal(/[^\x00-\x7f]/.test(G.WATCHDOG_SCRIPT), false, 'PowerShell 5.1 reads the script as ANSI');
  // Installed Gel: no app folder to pass, and no empty argument either
  const t = setup();
  t.g.begin([]);
  t.g.startWatching();
  assert.equal(t.spawned[0].args.includes('-AppArg'), false);
  assert.equal(t.spawned[0].args.includes(''), false);
});

test('Gel says it is alive every 2 seconds, and stops saying so once it quits', () => {
  const s = setup();
  s.g.begin([]);
  s.g.startWatching();
  const beat = s.timers.find(t => t.live && t.ms === 2000);
  assert.ok(beat);
  beat.live = false;
  beat.fn();
  return new Promise(r => setTimeout(r, 50)).then(() => {
    assert.ok(fs.existsSync(path.join(s.dir, G.HEARTBEAT_FILE)));
    s.g.cleanQuit();
    assert.equal(s.timers.filter(t => t.live && t.ms === 2000).length, 0);
    assert.equal(fs.existsSync(path.join(s.dir, G.WATCHDOG_TOKEN)), false, 'the watchdog stands down');
    assert.equal(journal(s.dir).running, null, 'and this run is marked as ended properly');
  });
});

test("the watchdog's rules: a frozen Gel is closed and started again; Gel closed by you or an update is left alone", () => {
  const w = G.WATCHDOG_SCRIPT;
  assert.match(w, /\$FreezeSeconds = 20/);
  assert.match(w, /Stop-Process -Id \$GelPid -Force/);
  assert.match(w, /--gel-recovered=/);
  assert.match(w, /--gel-background/);
  assert.match(w, /\$code -eq 0 -or \$code -eq 1/, 'exit code 0 or 1: closed on purpose (Quit, End task)');
  assert.match(w, /Gel\[- \]\?Setup\|Uninstall Gel/, 'never while an installer is replacing Gel');
  assert.match(w, /RecentRestarts\) -ge 3/, 'at most 3 restarts in 10 minutes');
  assert.match(w, /asleep/, 'time asleep is not a freeze');
  assert.match(w, /gel\.log/, "what it does goes in Gel's own log too");
});

test('the watchdog also gives the taskbar back if Gel goes while it is hidden, so one PowerShell does both jobs', () => {
  const w = G.WATCHDOG_SCRIPT;
  assert.match(w, /taskbar-guard\.on/);
  assert.match(w, /class GelGuard/);
  assert.ok((w.match(/GiveTaskbarBack/g) || []).length >= 6, 'on every way Gel can go: quit, End task, crash, freeze, already gone');
  assert.match(w, /LastWriteTime -lt \$started/, "a taskbar note left by an earlier Gel isn't acted on");
  assert.match(w, /still keeping an eye on the taskbar/, 'told to stand down while the taskbar is still hidden: it stays for that');
  assert.match(w, /\n  Note 'Gel has gone with the taskbar hidden; giving the taskbar back'/, "only in the watchdog's log: it isn't trouble for Gel's health to show");
  // Restarting a frozen or crashed Gel comes after the taskbar is back
  const freeze = w.slice(w.indexOf('stopped responding'));
  assert.ok(freeze.indexOf('GiveTaskbarBack') < freeze.indexOf("StartGel 'freeze'"));
  const crash = w.slice(w.indexOf('stopped unexpectedly'));
  assert.ok(crash.indexOf('GiveTaskbarBack') < crash.indexOf("StartGel 'crash'"));
  // The copy that only starts the real one compiles nothing
  assert.ok(w.indexOf('Add-Type') > w.indexOf('if ($Hop)'));
});

test('Gel can tell whether its watchdog is there yet', () => {
  let up = true;
  const s = setup({ alive: () => up });
  s.g.begin([]);
  assert.equal(s.g.keeper(), 'none');
  s.g.startWatching();
  assert.equal(s.g.keeper(), 'starting');
  const token = fs.readFileSync(path.join(s.dir, G.WATCHDOG_TOKEN), 'utf8');
  fs.writeFileSync(path.join(s.dir, G.KEEPER_FILE), `777 9999 ${token}`);
  assert.equal(s.g.keeper(), 'starting', "another Gel's watchdog doesn't count");
  fs.writeFileSync(path.join(s.dir, G.KEEPER_FILE), `777 4242 ${token}\r\n`);
  assert.equal(s.g.keeper(), 'ready');
  up = false;
  assert.equal(s.g.keeper(), 'gone');
  s.g.stopWatching();
  assert.equal(s.g.keeper(), 'none');
  assert.match(G.WATCHDOG_SCRIPT, new RegExp(`Join-Path \\$PSScriptRoot '${G.KEEPER_FILE}'`));
});

test('a run that ended without quitting properly is counted, and two in 10 minutes means safe mode', () => {
  const s = setup();
  let r = s.g.begin([]);
  assert.equal(r.safe, false);
  // Gel froze and the watchdog started it again
  s.tick(3 * MIN);
  r = setup({ dir: s.dir, clock: s.at() }).g.begin(['--gel-background', '--gel-recovered=freeze']);
  assert.equal(r.recovered, 'freeze');
  assert.equal(r.safe, false);
  assert.equal(journal(s.dir).trouble.length, 1);
  // Again 4 minutes later: safe mode
  s.tick(4 * MIN);
  const third = setup({ dir: s.dir, clock: s.at() });
  r = third.g.begin(['--gel-recovered=crash']);
  assert.equal(r.safe, true);
  assert.match(r.why, /twice/);
  assert.equal(third.g.status().safe, true);
  // Leaving safe mode by choice
  third.g.leaveSafeMode();
  assert.equal(journal(s.dir).safe, null);
  assert.equal(third.g.status().safe, false);
});

test('safe mode stays on through normal restarts, and ends by itself when a new version arrives', () => {
  const s = setup();
  s.g.begin([]);
  setup({ dir: s.dir, clock: s.at() + MIN }).g.begin(['--gel-recovered=freeze']);
  let r = setup({ dir: s.dir, clock: s.at() + 2 * MIN }).g.begin(['--gel-recovered=freeze']);
  assert.equal(r.safe, true);
  const quiet = setup({ dir: s.dir, clock: s.at() + 60 * MIN });
  r = quiet.g.begin([]);
  // The previous run is still marked as running (never quit properly), so it counts, but the old ones are long gone
  assert.equal(r.safe, true, 'still safe after a restart an hour later');
  quiet.g.cleanQuit();
  r = setup({ dir: s.dir, clock: s.at() + 120 * MIN, version: '1.3.62' }).g.begin([]);
  assert.equal(r.safe, false, 'a new version gets a normal start');
});

test('quitting properly and starting again is not trouble', () => {
  const s = setup();
  s.g.begin([]);
  s.g.cleanQuit();
  for (let i = 1; i <= 3; i++) {
    const n = setup({ dir: s.dir, clock: s.at() + i * MIN });
    assert.equal(n.g.begin([]).safe, false);
    n.g.cleanQuit();
  }
  assert.equal(journal(s.dir).trouble.length, 0);
});

test('an update that keeps going wrong on this PC: go back to the version before, if its installer is here', () => {
  const s = setup({ version: '1.3.61' });
  s.g.begin([]);
  s.g.cleanQuit();
  // 1.3.62 arrives and freezes twice soon after
  const kept = path.join(s.dir, 'Gel-Setup-1.3.61.exe');
  const at = s.at() + 60 * MIN;
  setup({ dir: s.dir, clock: at, version: '1.3.62' }).g.begin([]);
  setup({ dir: s.dir, clock: at + 2 * MIN, version: '1.3.62' }).g.begin(['--gel-recovered=freeze']);
  const third = setup({ dir: s.dir, clock: at + 4 * MIN, version: '1.3.62', installerFor: v => (v === '1.3.61' ? kept : null) });
  const r = third.g.begin(['--gel-recovered=freeze']);
  assert.deepEqual(r.goBack, { from: '1.3.62', to: '1.3.61', installer: kept });
  // Without the old installer there's nothing to go back to: safe mode instead
  const none = setup({ dir: s.dir, clock: at + 5 * MIN, version: '1.3.62' }).g.begin(['--gel-recovered=freeze']);
  assert.equal(none.goBack, null);
  assert.equal(none.safe, true);
});

test('trouble long after an update is not blamed on it', () => {
  const s = setup({ version: '1.3.61' });
  s.g.begin([]);
  s.g.cleanQuit();
  const at = s.at() + 60 * MIN;
  setup({ dir: s.dir, clock: at, version: '1.3.62' }).g.begin([]);
  setup({ dir: s.dir, clock: at + 3 * 60 * MIN, version: '1.3.62' }).g.begin(['--gel-recovered=freeze']);
  const r = setup({ dir: s.dir, clock: at + 3 * 60 * MIN + 2 * MIN, version: '1.3.62', installerFor: () => 'x.exe' }).g.begin(['--gel-recovered=freeze']);
  assert.equal(r.goBack, null);
  assert.equal(r.safe, true);
});

test('a broken record file is started afresh rather than stopping Gel', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.dir, G.RUNS_FILE), '{nope');
  assert.equal(s.g.begin([]).safe, false);
  assert.equal(journal(s.dir).running.version, '1.3.61');
});

test("after going back, the version before starts normally (the trouble was the newer version's)", () => {
  const s = setup({ version: '1.3.61' });
  s.g.begin([]);
  s.g.cleanQuit();
  const at = s.at() + 60 * MIN;
  setup({ dir: s.dir, clock: at, version: '1.3.62' }).g.begin([]);
  setup({ dir: s.dir, clock: at + 2 * MIN, version: '1.3.62' }).g.begin(['--gel-recovered=freeze']);
  const bad = setup({ dir: s.dir, clock: at + 4 * MIN, version: '1.3.62', installerFor: () => 'old.exe' });
  assert.ok(bad.g.begin(['--gel-recovered=freeze']).goBack);
  bad.g.goingBack();
  bad.g.cleanQuit();
  const old = setup({ dir: s.dir, clock: at + 5 * MIN, version: '1.3.61' }).g.begin(['--updated']);
  assert.equal(old.safe, false);
  assert.equal(old.goBack, null);
});

// Everything Gel starts that stays running lets go of Gel's own lines first, or Gel's windows can
// stand still for good when its graphics process ends (see GelPipes in helper.ps1)
test("the watchers that outlive Gel let go of Gel's own lines, exactly as its helpers do", () => {
  const { GUARD_SCRIPT } = require('../desktop/taskbar');
  const helper = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8').replace(/\r\n/g, '\n');
  const body = s => { const m = /public static int LetGo\(\) \{\n([\s\S]*?)\n  \}\n/.exec(s); assert.ok(m, 'LetGo is there'); return m[1].replace(/\s*\/\/.*$/gm, ''); };
  const calls = helper.indexOf('[GelPipes]::LetGo()'), ready = helper.indexOf('"ready":true');
  assert.ok(calls > 0 && calls < ready, 'before it says it is ready');
  for (const [name, s, before] of [['watchdog', G.WATCHDOG_SCRIPT, '$gel = Get-Process'], ['taskbar watcher', GUARD_SCRIPT, "Note 'ready'"]]) {
    assert.equal(body(s), body(helper), name);
    const at = s.indexOf('[GelGuard]::LetGo()');
    assert.ok(at > s.indexOf('Add-Type') && at < s.indexOf(before), `${name}: before it settles down to watch`);
  }
});
