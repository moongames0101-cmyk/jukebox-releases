// Keeping Gel running smoothly on its own.
//
// The watchdog: a small hidden PowerShell started next to Gel. Gel touches a file every 2
// seconds (gel-alive); if Gel stops doing that for 20 seconds while it's still running, it's
// frozen, so the watchdog closes it and starts it again in the background. If Gel ends with a
// crash, the watchdog starts it again too. Gel closed on purpose (Quit, End task, an update)
// is left closed, and it never restarts Gel more than 3 times in 10 minutes.
//
// The run record (gel-runs.json): each start notes that Gel is running, and quitting properly
// clears that. A start that finds the last run never ended properly (or that the watchdog had
// to restart) counts as trouble. Twice in 10 minutes means safe mode: Gel starts without the
// island and the animated wallpaper until you choose otherwise or a new version arrives. And if
// a new version has that trouble within 30 minutes of arriving, and the installer of the
// version before is kept on this PC, Gel goes back to it.
//
// The watchdog is started the same way as the taskbar's watcher (taskbar.js): a hidden copy
// that starts the real one by itself, so it lives on when Gel is killed. It stands down when its
// token file is removed or replaced.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { GUARD_TOKEN, RESTORE_TYPE_PS } = require('./taskbar');

const WATCHDOG_FILE = 'gel-watchdog.ps1';
const WATCHDOG_TOKEN = 'gel-watchdog.on';
const HEARTBEAT_FILE = 'gel-alive';
const RUNS_FILE = 'gel-runs.json';
// Written by the watchdog once it's watching: "<its pid> <Gel's pid> <token>"
const KEEPER_FILE = 'gel-keeper';
const HEARTBEAT_MS = 2000;
const SAFE_WINDOW_MS = 10 * 60 * 1000;
const GO_BACK_WINDOW_MS = 30 * 60 * 1000;
const RECOVERED_ARG = '--gel-recovered=';

const WATCHDOG_SCRIPT = `param([int]$GelPid = 0, [string]$Exe = '', [string]$AppArg = '', [string]$Token = '', [int]$FreezeSeconds = 20, [switch]$Hop)
$ErrorActionPreference = 'SilentlyContinue'
$log = Join-Path $PSScriptRoot 'gel-watchdog.log'
$gelLog = Join-Path $PSScriptRoot 'gel.log'
$tokenFile = Join-Path $PSScriptRoot '${WATCHDOG_TOKEN}'
$beat = Join-Path $PSScriptRoot '${HEARTBEAT_FILE}'
$restarts = Join-Path $PSScriptRoot 'gel-restarts.txt'
function Note([string]$t) { Add-Content -LiteralPath $log -Value ('{0:HH:mm:ss.fff} {1}' -f (Get-Date), $t) }
function Tell([string]$t) {
  Note $t
  Add-Content -LiteralPath $gelLog -Value ('{0:yyyy-MM-dd HH:mm:ss.fff} watchdog: {1}' -f (Get-Date).ToUniversalTime(), $t)
}
function Wanted { $now = Get-Content -LiteralPath $tokenFile -Raw -ErrorAction SilentlyContinue; return ($Token -ne '' -and $now -ne $null -and $now.Trim() -eq $Token) }
if ($Hop) {
  Set-Content -LiteralPath $log -Value ('{0:HH:mm:ss.fff} starting the watchdog for Gel {1}' -f (Get-Date), $GelPid)
  $args2 = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-GelPid', $GelPid, '-Exe', ('"' + $Exe + '"'), '-Token', $Token)
  if ($AppArg) { $args2 += @('-AppArg', ('"' + $AppArg + '"')) }
  try { Start-Process -FilePath 'powershell.exe' -ArgumentList $args2 -WindowStyle Hidden -ErrorAction Stop } catch { Note ('could not start the watchdog: ' + $_.Exception.Message) }
  exit
}
# The taskbar's watcher's job too (taskbar.js): if Gel goes while it has Windows' taskbar hidden,
# give it back. Gel's note says which Gel hid it and how auto-hide was.
$taskbarNote = Join-Path $PSScriptRoot '${GUARD_TOKEN}'
${RESTORE_TYPE_PS}
$started = $null
function TaskbarNote { return ([string](Get-Content -LiteralPath $taskbarNote -Raw -ErrorAction SilentlyContinue)).Trim() }
function TaskbarHidden {
  $f = Get-Item -LiteralPath $taskbarNote -ErrorAction SilentlyContinue
  if (-not $f) { return $null }
  # A note left by an earlier Gel (that happened to have the same pid) isn't this Gel's
  if ($started -and $f.LastWriteTime -lt $started) { return $null }
  if (-not $started -and ((Get-Date) - $f.LastWriteTime).TotalMinutes -gt 2) { return $null }
  $p = (TaskbarNote) -split ' '
  if ($p.Count -lt 3 -or $p[1] -ne [string]$GelPid) { return $null }
  return [int]$p[2]
}
function GiveTaskbarBack {
  $autoHide = TaskbarHidden
  if ($autoHide -eq $null) { return }
  $mine = TaskbarNote
  Tell 'Gel has gone with the taskbar hidden; giving the taskbar back'
  for ($i = 0; $i -lt 6; $i++) {
    # A new Gel has it now
    if ((TaskbarNote) -ne $mine) { break }
    try { [GelGuard]::Restore($autoHide) } catch { Note ('restore failed: ' + $_.Exception.Message) }
    Start-Sleep -Milliseconds 500
  }
  if ((TaskbarNote) -eq $mine) { Remove-Item -LiteralPath $taskbarNote -Force }
}

$gel = Get-Process -Id $GelPid
if (-not $gel) { Note ('Gel {0} is not running' -f $GelPid); GiveTaskbarBack; exit }
# Holding Gel's handle from now on lets its exit code be read once it has gone
$null = $gel.Handle
try { $started = $gel.StartTime } catch { $started = $null }
Note ('watching Gel {0}' -f $GelPid)
Set-Content -LiteralPath (Join-Path $PSScriptRoot '${KEEPER_FILE}') -Value ('{0} {1} {2}' -f $PID, $GelPid, $Token)

# Gel's installer (or uninstaller) is replacing it: starting Gel now would get in its way
function Updating {
  if (Get-Process | Where-Object { $_.ProcessName -match '^(Gel[- ]?Setup|Uninstall Gel)' }) { return $true }
  if ($Exe -and (Test-Path -LiteralPath $Exe)) {
    $age = (Get-Date) - (Get-Item -LiteralPath $Exe).LastWriteTime
    if ($age.TotalSeconds -lt 120) { return $true }
  }
  return $false
}
function RecentRestarts {
  $cut = (Get-Date).AddMinutes(-10)
  $n = 0
  foreach ($l in (Get-Content -LiteralPath $restarts -ErrorAction SilentlyContinue)) {
    $t = [datetime]::MinValue
    if ([datetime]::TryParse($l, [ref]$t) -and $t -gt $cut) { $n++ }
  }
  return $n
}
function StartGel([string]$why) {
  if (Updating) { Tell 'Gel is being updated, so starting it is left to the installer'; return }
  if ((RecentRestarts) -ge 3) { Tell 'Gel has been started again 3 times in 10 minutes, so it is left closed'; return }
  Add-Content -LiteralPath $restarts -Value ((Get-Date).ToString('o'))
  $a = @()
  if ($AppArg) { $a += ('"' + $AppArg + '"') }
  $a += @('--gel-background', ('--gel-recovered=' + $why))
  try { Start-Process -FilePath $Exe -ArgumentList $a -ErrorAction Stop; Tell ('started Gel again (' + $why + ')') } catch { Tell ('could not start Gel again: ' + $_.Exception.Message) }
}

$since = Get-Date
$last = Get-Date
$taskbarOnly = $false
while (-not $gel.WaitForExit(2000)) {
  if (-not (Wanted)) {
    if ((TaskbarHidden) -eq $null) { Note 'Gel is closing normally'; exit }
    if (-not $taskbarOnly) { Note 'Gel is closing normally; still keeping an eye on the taskbar'; $taskbarOnly = $true }
    continue
  }
  $now = Get-Date
  $gap = ($now - $last).TotalSeconds
  $last = $now
  # The PC was asleep: Gel couldn't touch its file either, so start counting again
  if ($gap -gt 10) { $since = $now; Note ('the PC was asleep for about {0:N0}s' -f $gap); continue }
  if (($now - $since).TotalSeconds -lt 60) { continue }
  $seen = $null
  try { $seen = (Get-Item -LiteralPath $beat -ErrorAction Stop).LastWriteTime } catch { continue }
  $quiet = ($now - $seen).TotalSeconds
  if ($quiet -gt $FreezeSeconds) {
    Tell ('Gel stopped responding for {0:N0}s; closing it and starting it again' -f $quiet)
    Stop-Process -Id $GelPid -Force
    $null = $gel.WaitForExit(5000)
    GiveTaskbarBack
    Start-Sleep -Seconds 2
    StartGel 'freeze'
    exit
  }
}
if (-not (Wanted)) { Note 'Gel closed normally'; GiveTaskbarBack; exit }
$code = $null
try { $code = $gel.ExitCode } catch { $code = $null }
if ($code -eq $null) { Note 'Gel has gone (could not tell how), so it is left closed'; GiveTaskbarBack; exit }
if ($code -eq 0 -or $code -eq 1) {
  Note ('Gel was closed (exit code {0}), so it is left closed' -f $code)
  GiveTaskbarBack
  if (Wanted) { Remove-Item -LiteralPath $tokenFile -Force }
  exit
}
Tell ('Gel stopped unexpectedly (exit code 0x{0:X8}); starting it again' -f $code)
GiveTaskbarBack
Start-Sleep -Seconds 3
StartGel 'crash'
`;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; } };

function recoveredFrom(argv) {
  const a = (argv || []).find(x => typeof x === 'string' && x.startsWith(RECOVERED_ARG));
  const why = a ? a.slice(RECOVERED_ARG.length) : '';
  return why === 'freeze' || why === 'crash' ? why : null;
}

function createGuardian({
  dataDir, pid = process.pid, exe = process.execPath, appArg = '', version = '0.0.0',
  spawn, log = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
  installerFor = () => null,
  alive = p => { try { process.kill(p, 0); return true; } catch (err) { return err.code === 'EPERM'; } },
}) {
  const runsPath = path.join(dataDir, RUNS_FILE);
  let runs = null;
  let token = null;
  let beatTimer = null;
  let lastBeat = 0;
  let recovered = null;

  const save = () => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(runsPath, JSON.stringify(runs, null, 2));
    } catch (err) { log(`run record: ${err.message}`); }
  };

  // Gel is starting: what happened last time, and how Gel should start this time
  function begin(argv) {
    const t = now();
    const r = readJson(runsPath, null);
    runs = {
      running: r && r.running && typeof r.running === 'object' ? r.running : null,
      trouble: r && Array.isArray(r.trouble) ? r.trouble.filter(x => x && Number.isFinite(x.at)).slice(-20) : [],
      safe: r && r.safe && typeof r.safe === 'object' ? r.safe : null,
      versions: r && r.versions && typeof r.versions === 'object' ? r.versions : { current: version, previous: null, updatedAt: 0 },
    };
    recovered = recoveredFrom(argv);
    if (recovered || runs.running) {
      const how = recovered || 'did not end properly';
      runs.trouble.push({ at: t, version: (runs.running && runs.running.version) || version, how });
      log(`the last run of Gel ${recovered ? `was ${recovered === 'freeze' ? 'frozen' : 'crashed'} and the watchdog started it again` : 'did not end properly'}`);
    }
    if (runs.versions.current !== version) {
      runs.versions = { current: version, previous: runs.versions.current || null, updatedAt: t };
      if (runs.safe && runs.safe.version !== version) { log(`a different version (${version}): leaving safe mode to try it`); runs.safe = null; }
      // Another version's trouble isn't held against this one (after an update, or after going back)
      runs.trouble = runs.trouble.filter(x => x.version === version);
    }
    const recent = runs.trouble.filter(x => t - x.at <= SAFE_WINDOW_MS);
    let goBack = null;
    if (recent.length >= 2 && !runs.safe) {
      runs.safe = { since: t, version, why: 'Gel froze or closed unexpectedly twice within 10 minutes' };
      log(`safe mode: ${runs.safe.why}`);
    }
    // A new version in trouble soon after arriving: the version before, if its installer is here
    const v = runs.versions;
    if (runs.safe && v.previous && v.updatedAt && t - v.updatedAt <= GO_BACK_WINDOW_MS) {
      const since = runs.trouble.filter(x => x.version === version && x.at >= v.updatedAt);
      const installer = since.length >= 2 ? installerFor(v.previous) : null;
      if (installer) goBack = { from: version, to: v.previous, installer };
    }
    runs.running = { pid, at: t, version };
    save();
    return { safe: !!runs.safe, why: runs.safe ? runs.safe.why : '', recovered, goBack };
  }

  function beat() {
    beatTimer = null;
    lastBeat = now();
    fs.writeFile(path.join(dataDir, HEARTBEAT_FILE), String(lastBeat), () => {});
    beatTimer = setTimer(beat, HEARTBEAT_MS);
  }

  function startWatching() {
    if (token) return;
    try {
      const file = path.join(dataDir, WATCHDOG_FILE);
      token = crypto.randomBytes(8).toString('hex');
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, WATCHDOG_SCRIPT);
      fs.writeFileSync(path.join(dataDir, WATCHDOG_TOKEN), token);
      fs.writeFileSync(path.join(dataDir, HEARTBEAT_FILE), String(now()));
      // An empty argument can go missing on the way to PowerShell, so -AppArg only when there is one
      const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', file, '-GelPid', String(pid), '-Exe', exe].concat(appArg ? ['-AppArg', appArg] : [], ['-Token', token, '-Hop']);
      const child = spawn('powershell.exe', args, { windowsHide: true, stdio: 'ignore' });
      if (child && child.on) child.on('error', err => log(`the watchdog could not start: ${err.message}`));
      log(`watchdog starting (watching Gel ${pid})`);
    } catch (err) { log(`the watchdog could not start: ${err.message}`); token = null; }
    if (!beatTimer) beat();
  }

  function stopWatching() {
    if (beatTimer) { clearTimer(beatTimer); beatTimer = null; }
    const f = path.join(dataDir, WATCHDOG_TOKEN);
    try { if (token && fs.readFileSync(f, 'utf8').trim() === token) fs.unlinkSync(f); } catch (_) { /* already gone */ }
    token = null;
  }

  // Quitting on purpose: the watchdog stands down and this run is marked as ended properly
  function cleanQuit() {
    stopWatching();
    if (runs) { runs.running = null; save(); }
  }

  function leaveSafeMode() {
    if (!runs) return;
    runs.safe = null;
    // Starting afresh: what led to safe mode isn't counted again
    runs.trouble = [];
    save();
    log('safe mode: left');
  }

  // Is the watchdog there yet? It does the taskbar's watcher's job too once it is (taskbar.js)
  function keeper() {
    if (!token) return 'none';
    let p;
    try { p = fs.readFileSync(path.join(dataDir, KEEPER_FILE), 'utf8').trim().split(/\s+/); } catch (_) { return 'starting'; }
    if (p[1] !== String(pid) || p[2] !== token) return 'starting';
    return alive(Number(p[0])) ? 'ready' : 'gone';
  }

  // Leaving the record as it is (going back to the version before, which quits Gel)
  const goingBack = () => { stopWatching(); };

  function status() {
    const t = now();
    return {
      watching: !!token,
      lastBeat,
      safe: !!(runs && runs.safe),
      safeWhy: runs && runs.safe ? runs.safe.why : '',
      recovered,
      troubleToday: runs ? runs.trouble.filter(x => t - x.at <= 24 * 60 * 60 * 1000).length : 0,
      previousVersion: runs && runs.versions ? runs.versions.previous : null,
    };
  }

  return { begin, startWatching, stopWatching, cleanQuit, leaveSafeMode, goingBack, status, keeper };
}

module.exports = {
  createGuardian, recoveredFrom, WATCHDOG_SCRIPT, WATCHDOG_FILE, WATCHDOG_TOKEN, HEARTBEAT_FILE, RUNS_FILE, KEEPER_FILE,
  RECOVERED_ARG, HEARTBEAT_MS,
};
