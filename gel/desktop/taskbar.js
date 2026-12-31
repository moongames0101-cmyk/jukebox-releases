// "Use the island as my taskbar": Windows' taskbar is hidden on every screen and the island
// does its job. Gel keeps it hidden while it runs and always gives it back: when the switch goes
// off, when Gel quits, and (through a small watcher that outlives Gel) when Gel is killed.
// The island page only ever sends dock ids and fixed key names; this file maps them itself.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ownIcon } = require('./app-icons');

const GUARD_FILE = 'taskbar-guard.ps1';
const GUARD_TOKEN = 'taskbar-guard.on';
const CHECK_MS = 5000;
const KEEPER_WAIT_MS = 10000;
const PINS_MS = 30000;
const KEYS = ['start', 'quick', 'notifications', 'desktop', 'search', 'taskview'];
const PINS_FILE = 'dock.json';
const APP_ID = /^([A-Za-z0-9][A-Za-z0-9.-]*_[a-z0-9]{13})![A-Za-z0-9._-]+$/;

// Putting Windows' taskbar back, for whichever watcher outlives Gel: this one, or Gel's watchdog
// (guardian.js), which does this job too when it's running so there's one PowerShell, not two.
const RESTORE_TYPE_PS = `try {
Add-Type -ErrorAction Stop -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GelGuard {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct APPBARDATA { public int cbSize; public IntPtr hWnd; public uint uCallbackMessage; public uint uEdge; public RECT rc; public IntPtr lParam; }
  [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref APPBARDATA d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("kernel32.dll")] static extern bool GetHandleInformation(IntPtr h, out uint flags);
  [DllImport("kernel32.dll")] static extern uint GetFileType(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  // The same as GelPipes in helper.ps1 (see there): lines of Gel's own that came along by accident
  public static int LetGo() {
    IntPtr a = GetStdHandle(-10), b = GetStdHandle(-11), c = GetStdHandle(-12);
    int n = 0;
    for (int v = 4; v < 0x8000; v += 4) {
      IntPtr h = new IntPtr(v);
      uint flags;
      if (h == a || h == b || h == c || !GetHandleInformation(h, out flags) || (flags & 1) == 0 || GetFileType(h) != 3) continue;
      if (CloseHandle(h)) n++;
    }
    return n;
  }
  public static void Restore(int autoHide) {
    var d = new APPBARDATA();
    d.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
    d.hWnd = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "Shell_TrayWnd", null);
    d.lParam = new IntPtr(autoHide == 1 ? 1 : 2);
    SHAppBarMessage(10, ref d);
    foreach (var cls in new[] { "Shell_TrayWnd", "Shell_SecondaryTrayWnd" }) {
      IntPtr h = IntPtr.Zero;
      while ((h = FindWindowEx(IntPtr.Zero, h, cls, null)) != IntPtr.Zero) ShowWindow(h, 8);
    }
  }
}
'@
$letGo = [GelGuard]::LetGo()
if ($letGo) { Note ('let go of {0} of the lines of Gel' -f $letGo) }
} catch { Note ('could not get ready: ' + $_.Exception.Message) }`;

// Runs on its own after Gel starts it: waits for Gel to end, then shows the taskbar and puts
// auto-hide back the way it was. It lives in Gel's data folder so an update can't remove it.
// Gel starts it with -Hop: that copy starts the real watcher by itself and ends, so the watcher
// has its own hidden console (a detached PowerShell never runs its script) and isn't part of
// Gel's process group, which Windows closes when Gel is killed. Gel tells it to stand down by
// removing or replacing the token file.
const GUARD_SCRIPT = `param([int]$GelPid = 0, [int]$AutoHide = 0, [string]$Token = '', [switch]$Hop)
$ErrorActionPreference = 'SilentlyContinue'
$log = Join-Path $PSScriptRoot 'taskbar-guard.log'
$tokenFile = Join-Path $PSScriptRoot '${GUARD_TOKEN}'
function Note([string]$t) { Add-Content -LiteralPath $log -Value ('{0:HH:mm:ss.fff} {1}' -f (Get-Date), $t) }
function Wanted { $now = ([string](Get-Content -LiteralPath $tokenFile -Raw -ErrorAction SilentlyContinue)).Trim() -split ' '; return ($Token -ne '' -and $now[0] -eq $Token) }
if ($Hop) {
  Set-Content -LiteralPath $log -Value ('{0:HH:mm:ss.fff} starting the watcher for Gel {1}' -f (Get-Date), $GelPid)
  $args2 = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-GelPid', $GelPid, '-AutoHide', $AutoHide, '-Token', $Token)
  try { Start-Process -FilePath 'powershell.exe' -ArgumentList $args2 -WindowStyle Hidden -ErrorAction Stop } catch { Note ('could not start the watcher: ' + $_.Exception.Message) }
  exit
}
Note ('watching Gel {0}' -f $GelPid)
${RESTORE_TYPE_PS}
Note 'ready'
$gel = $null
if ($GelPid -gt 0) { $gel = Get-Process -Id $GelPid }
while ($gel -and -not $gel.WaitForExit(1000)) {
  if (-not (Wanted)) { Note 'Gel gave the taskbar back itself'; exit }
}
if (-not (Wanted)) { Note 'Gel gave the taskbar back itself'; exit }
Note 'Gel has gone; giving the taskbar back'
for ($i = 0; $i -lt 6; $i++) {
  if (-not (Wanted)) { break }
  try { [GelGuard]::Restore($AutoHide) } catch { Note ('restore failed: ' + $_.Exception.Message) }
  Start-Sleep -Milliseconds 500
}
if (Wanted) { Remove-Item -LiteralPath $tokenFile -Force }
Note 'done'
`;

const base = p => String(p || '').split(/[\\/]/).pop();
const dirOf = p => String(p || '').replace(/[\\/][^\\/]*$/, '');
const lower = s => String(s || '').toLowerCase();
const stripLnk = n => n.replace(/\.lnk$/i, '').trim();

// The taskbar's own record of its pins (Taskband "Favorites") is binary, but the shortcut names
// and Store app ids inside it are plain UTF-16, in pinned order.
function parsePins(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const dir = String(raw.dir || '');
  const lnks = (Array.isArray(raw.lnks) ? raw.lnks : []).filter(n => typeof n === 'string' && /\.lnk$/i.test(n));
  const apps = (Array.isArray(raw.apps) ? raw.apps : []).filter(a => a && typeof a.id === 'string');
  const found = [];
  if (typeof raw.favorites === 'string' && raw.favorites && /^[A-Za-z0-9+/=]+$/.test(raw.favorites)) {
    const buf = Buffer.from(raw.favorites, 'base64');
    const lnkSet = new Map(lnks.map(n => [lower(n), n]));
    const appSet = new Map(apps.map(a => [lower(a.id), a]));
    for (const shift of [0, 1]) {
      const text = buf.subarray(shift, shift + ((buf.length - shift) & ~1)).toString('utf16le');
      for (const m of text.matchAll(/[^\\/:*?"<>|\u0000-\u001f]{1,200}?\.lnk/gi)) {
        // A name can sit right after other text; take the longest tail that's a real shortcut
        const s = m[0];
        for (let i = 0; i < s.length; i++) {
          const hit = lnkSet.get(lower(s.slice(i)));
          if (hit) { found.push({ at: (m.index + i) * 2 + shift, kind: 'lnk', file: hit }); break; }
        }
      }
      for (const m of text.matchAll(/[A-Za-z0-9][A-Za-z0-9.-]*_[a-z0-9]{13}![A-Za-z0-9._-]+/g)) {
        const app = appSet.get(lower(m[0]));
        if (app) found.push({ at: m.index * 2 + shift, kind: 'app', app });
      }
    }
  }
  found.sort((a, b) => a.at - b.at);
  const pins = [];
  const seen = new Set();
  for (const f of found) {
    const key = f.kind === 'lnk' ? `l:${lower(f.file)}` : `a:${lower(f.app.id)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pins.push(f.kind === 'lnk'
      ? { kind: 'lnk', name: stripLnk(f.file), path: `${dir}\\${f.file}` }
      : { kind: 'app', name: String(f.app.name || f.app.id), aumid: f.app.id });
  }
  const rest = lnks.filter(n => !seen.has(`l:${lower(n)}`)).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  for (const n of rest) pins.push({ kind: 'lnk', name: stripLnk(n), path: `${dir}\\${n}` });
  return pins;
}

// The helper's "windows" answer: one line per window, tab-separated
// (hwnd, title, exe, app id, minimised, in front, wants attention, middle "x,y" in pixels).
function parseWindows(text) {
  if (typeof text !== 'string') return [];
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.split('\t');
    if (p.length < 6 || !/^\d+$/.test(p[0])) continue;
    const at = /^(-?\d+),(-?\d+)$/.exec(p[7] || '');
    const r = /^(-?\d+),(-?\d+),(-?\d+),(-?\d+)$/.exec(p[8] || '');
    out.push({
      hwnd: Number(p[0]), title: p[1], exe: p[2], aumid: p[3], minimized: p[4] === '1', front: p[5] === '1',
      attention: p[6] === '1', at: at ? { x: Number(at[1]), y: Number(at[2]) } : null,
    });
    if (r) out[out.length - 1].rect = { x: Number(r[1]), y: Number(r[2]), width: r[3] - r[1], height: r[4] - r[2] };
  }
  return out;
}

// Folders too general to say "this window belongs to that shortcut's app"
function generalFolder(dir) {
  const d = lower(dir).replace(/\\+$/, '');
  if (!d || d.split('\\').length < 3) return true;
  if (/^[a-z]:\\windows(\\|$)/.test(d)) return true;
  return /^[a-z]:\\program files( \(x86\))?\\windowsapps$/.test(d);
}

function windowFitsPin(pin, w) {
  if (pin.kind === 'app') return !!w.aumid && lower(w.aumid) === lower(pin.aumid);
  if (w.aumid && !pin.target) return false;
  const target = pin.target;
  if (!target) return false;
  if (lower(target) === lower(w.exe)) return true;
  const dir = dirOf(target);
  return !generalFolder(dir) && lower(w.exe).startsWith(lower(dir) + '\\');
}

// Pins first, in order, each with its open windows; then open apps that aren't pinned, one
// button per program, those on the screen you're using first
const inside = (w, r) => !!(r && w.at && w.at.x >= r.x && w.at.x < r.x + r.width && w.at.y >= r.y && w.at.y < r.y + r.height);
function buildDock(pins, wins, appNames = new Map(), near = null) {
  const items = [];
  const used = new Set();
  pins.forEach((pin, n) => {
    const mine = wins.filter(w => !used.has(w.hwnd) && windowFitsPin(pin, w));
    mine.forEach(w => used.add(w.hwnd));
    items.push({
      id: `p${n}`, name: pin.name, kind: pin.kind, pin, pinned: true, pinIndex: n,
      windows: mine.map(w => w.hwnd), running: mine.length > 0, front: mine.some(w => w.front), attention: mine.some(w => w.attention),
      exe: mine[0] ? mine[0].exe : (pin.kind === 'exe' ? pin.path : ''), aumid: pin.kind === 'app' ? pin.aumid : (mine[0] ? mine[0].aumid || '' : ''),
    });
  });
  const groups = new Map();
  const others = [];
  for (const w of wins) {
    if (used.has(w.hwnd)) continue;
    const key = w.aumid ? `a:${lower(w.aumid)}` : `e:${lower(w.exe)}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        id: `w${w.hwnd}`, name: appNames.get(lower(w.aumid)) || w.title || base(w.exe).replace(/\.exe$/i, ''),
        kind: 'window', pinned: false, windows: [], running: true, front: false, attention: false, exe: w.exe, aumid: w.aumid || '', here: false,
      };
      groups.set(key, g);
      others.push(g);
    }
    g.windows.push(w.hwnd);
    if (w.front) g.front = true;
    if (w.attention) g.attention = true;
    if (inside(w, near)) g.here = true;
  }
  if (near) others.sort((a, b) => Number(b.here) - Number(a.here));
  return items.concat(others);
}

function createTaskbar({
  helper, shell, nativeImage, spawn, dataDir, gelPid = process.pid, log = () => {},
  getFileIcon = async () => null, loadOriginal, saveOriginal,
  setTimer = setTimeout, clearTimer = clearTimeout, env = process.env,
  pointerNearBottom = () => false, exists = p => { try { return fs.existsSync(p); } catch (_) { return false; } },
  // Gel's watchdog: 'ready' (it gives the taskbar back too), 'starting', 'gone' or 'none'
  keeper = () => 'none',
  // Bigger pictures of apps, for the glass dock (undefined: not wanted just now)
  shellIcon = null,
}) {
  let on = false;
  let guard = null;
  // Who gives the taskbar back if Gel goes: 'watchdog', 'own' (taskbar-guard.ps1), or not yet known
  let guardBy = null;
  let guardWait = null;
  let checkTimer = null;
  let peekTimer = null;
  let peeking = false;
  let pins = null;
  let pinsAt = 0;
  let appNames = new Map();
  let items = new Map();
  let wins = new Map();
  const icons = new Map();
  // Turning on and off run one after the other, so the last one asked for wins
  let chain = Promise.resolve();
  const serial = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };

  const savedAutoHide = () => {
    const o = loadOriginal() || {};
    return o.taskbarHide && (o.taskbarHide.autohide === 1 ? 1 : 0);
  };
  const hide = () => helper.call('taskbar-hide', { hide: true, autohide: 1 });
  const show = () => helper.call('taskbar-hide', { hide: false, autohide: savedAutoHide() || 0 });

  const keeperNow = () => { try { return keeper() || 'none'; } catch (_) { return 'none'; } };
  // The note says which Gel hid the taskbar and how auto-hide was: "<token> <Gel's pid> <0|1>"
  function startGuard(autohide) {
    const token = crypto.randomBytes(8).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, GUARD_TOKEN), `${token} ${gelPid} ${autohide === 1 ? 1 : 0}`);
    guardBy = null;
    armGuard(token, autohide, 0);
    return token;
  }
  // Gel's watchdog, once it's there, does this job too; if it isn't coming, Gel starts its own
  function armGuard(token, autohide, waited) {
    guardWait = null;
    if (guard !== token && waited > 0) return;
    const k = keeperNow();
    if (k === 'ready') {
      guardBy = 'watchdog';
      log("taskbar: Gel's watchdog gives it back if Gel goes");
      return;
    }
    if (k === 'starting' && waited < KEEPER_WAIT_MS) {
      guardWait = setTimer(() => armGuard(token, autohide, waited + 250), 250);
      return;
    }
    spawnGuard(token, autohide);
  }
  function spawnGuard(token, autohide) {
    guardBy = 'own';
    const file = path.join(dataDir, GUARD_FILE);
    fs.writeFileSync(file, GUARD_SCRIPT);
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', file, '-GelPid', String(gelPid), '-AutoHide', String(autohide), '-Token', token, '-Hop'], { windowsHide: true, stdio: 'ignore' });
    if (child && child.on) child.on('error', err => log(`taskbar watcher could not start: ${err.message}`));
    log(`taskbar watcher starting (watching Gel ${gelPid})`);
  }
  // The watcher stands down once its token is gone (or replaced by a newer one)
  function stopGuard(token) {
    if (guardWait) { clearTimer(guardWait); guardWait = null; }
    guardBy = null;
    const f = path.join(dataDir, GUARD_TOKEN);
    try { if (fs.readFileSync(f, 'utf8').trim().split(' ')[0] === token) fs.unlinkSync(f); } catch (_) { /* already gone */ }
  }

  async function check() {
    checkTimer = null;
    if (!on) return;
    if (guard && guardBy === 'watchdog' && keeperNow() !== 'ready') {
      log("taskbar: Gel's watchdog has gone, so Gel starts its own watcher");
      try { spawnGuard(guard, savedAutoHide() || 0); } catch (err) { log(`taskbar watcher: ${err.message}`); }
    }
    try {
      if (!peeking) {
        const s = await helper.call('taskbar-state');
        if (on && !peeking && s && (!s.keeping || s.visible > 0)) await hide();
      }
    } catch (err) { log(`taskbar check: ${err.message}`); }
    if (on && !checkTimer) checkTimer = setTimer(check, CHECK_MS);
  }

  const enable = () => serial(doEnable);
  const disable = () => serial(doDisable);
  async function doEnable() {
    if (on) return true;
    const original = loadOriginal() || {};
    if (!original.taskbarHide) {
      const s = await helper.call('taskbar-state');
      original.taskbarHide = { autohide: s && s.autohide === 1 ? 1 : 0 };
      saveOriginal(original);
    }
    await hide();
    on = true;
    if (!guard) {
      try { guard = startGuard(original.taskbarHide.autohide); } catch (err) { log(`taskbar watcher: ${err.message}`); }
    }
    if (!checkTimer) checkTimer = setTimer(check, CHECK_MS);
    readPins().catch(err => log(`pins: ${err.message}`));
    return true;
  }

  async function doDisable() {
    if (!on) return true;
    on = false;
    peeking = false;
    if (checkTimer) { clearTimer(checkTimer); checkTimer = null; }
    if (peekTimer) { clearTimer(peekTimer); peekTimer = null; }
    try {
      await show();
    } catch (err) {
      // The watcher still puts it back when Gel ends
      log(`taskbar restore failed: ${err.message}`);
      return false;
    }
    if (guard) { stopGuard(guard); guard = null; }
    const original = loadOriginal() || {};
    delete original.taskbarHide;
    saveOriginal(original);
    return true;
  }

  // Windows' own taskbar, brought up over your windows for a moment: auto-hide stays on so
  // nothing moves, Windows slides it up (Win+T, or Win+B for the tray icons), and Gel hides it
  // again once your mouse has been off it for 2 seconds (at most a minute)
  let clock = () => Date.now();
  async function reveal(keyName, maxMs = 60000) {
    if (!on) return false;
    if (peekTimer) { clearTimer(peekTimer); peekTimer = null; }
    peeking = true;
    await helper.call('taskbar-hide', { hide: false, autohide: 1 });
    try { await helper.call('keys', { name: keyName }); } catch (err) { log(`taskbar keys: ${err.message}`); }
    const started = clock();
    let awaySince = null;
    const step = async () => {
      peekTimer = null;
      if (!on || !peeking) return;
      const now = clock();
      let near = false;
      try { near = !!pointerNearBottom(); } catch (_) { near = false; }
      if (near) awaySince = null;
      else if (awaySince === null) awaySince = now;
      const done = now - started >= maxMs || (now - started >= 2500 && awaySince !== null && now - awaySince >= 2000);
      if (done) {
        peeking = false;
        try { await hide(); } catch (err) { log(`taskbar re-hide: ${err.message}`); }
        return;
      }
      peekTimer = setTimer(step, 400);
    };
    peekTimer = setTimer(step, 400);
    return true;
  }
  const peek = () => reveal('taskbar');
  const tray = () => reveal('tray');

  let reading = null;
  function readPins() {
    if (!reading) reading = loadPins().finally(() => { reading = null; });
    return reading;
  }
  // The pins hardly change: use what's known and look again in the background now and then
  // Your own pins (dock.json in Gel's data folder): they start as Windows' pins the first time
  // you change them. Entries: a shortcut, a Store app, or a program.
  const pinsFile = path.join(dataDir, PINS_FILE);
  function ownPins() {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(pinsFile, 'utf8')); } catch (_) { return null; }
    if (!raw || !Array.isArray(raw.pins)) return null;
    const ok = [];
    for (const e of raw.pins.slice(0, 60)) {
      if (!e || typeof e !== 'object') continue;
      const name = typeof e.name === 'string' ? e.name.slice(0, 120) : '';
      if (e.kind === 'lnk' && /^[a-z]:\\.+\.lnk$/i.test(e.path || '')) ok.push({ kind: 'lnk', path: e.path, name: name || stripLnk(base(e.path)) });
      else if (e.kind === 'exe' && /^[a-z]:\\.+\.exe$/i.test(e.path || '')) ok.push({ kind: 'exe', path: e.path, name: name || base(e.path).replace(/\.exe$/i, '') });
      else if (e.kind === 'app' && APP_ID.test(e.aumid || '')) ok.push({ kind: 'app', aumid: e.aumid, name: name || appNames.get(lower(e.aumid)) || e.aumid });
    }
    return ok;
  }
  const stored = p => (p.kind === 'lnk' ? { kind: 'lnk', path: p.path, name: p.name } : p.kind === 'exe' ? { kind: 'exe', path: p.path, name: p.name } : { kind: 'app', aumid: p.aumid, name: p.name });
  async function savePins(list) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(pinsFile, JSON.stringify({ pins: list.map(stored) }, null, 2));
    pins = null;
    pinsAt = 0;
  }
  async function currentPins() { return (await knownPins()).map(stored); }
  async function resetPins() {
    try { fs.unlinkSync(pinsFile); } catch (_) { /* already Windows' pins */ }
    pins = null;
    pinsAt = 0;
    return { ok: true };
  }
  async function move(id, to) {
    const item = typeof id === 'string' ? items.get(id) : null;
    if (!item || !item.pinned) return { ok: false };
    const list = await currentPins();
    const [it] = list.splice(item.pinIndex, 1);
    list.splice(Math.max(0, Math.min(list.length, Number(to) || 0)), 0, it);
    await savePins(list);
    return { ok: true };
  }

  async function knownPins() {
    if (!pins) return readPins();
    if (Date.now() - pinsAt >= PINS_MS) readPins().catch(err => log(`pins: ${err.message}`));
    return pins;
  }
  async function loadPins() {
    const raw = await helper.call('pins-raw');
    appNames = new Map(((raw && raw.apps) || []).filter(a => a && a.id).map(a => [lower(a.id), String(a.name || '')]));
    const own = ownPins();
    pins = (own || parsePins(raw)).map(p => {
      if (p.kind === 'exe') return Object.assign({}, p, { target: p.path, iconFile: '' });
      if (p.kind !== 'lnk') return p;
      let link = null;
      try { link = shell.readShortcutLink(p.path); } catch (_) { /* not a readable shortcut */ }
      const args = link && typeof link.args === 'string' ? link.args : '';
      // Squirrel apps (Discord) start Update.exe, which starts the real program next to it
      const started = /--processStart\s+"?([^"\s]+\.exe)"?/i.exec(args);
      return Object.assign({}, p, {
        target: link && link.target ? (started ? `${dirOf(link.target)}\\${started[1]}` : link.target) : '',
        iconFile: link && link.icon ? link.icon : '',
      });
    });
    pinsAt = Date.now();
    return pins;
  }

  async function iconFor(item) {
    const tries = [];
    const own = ownIcon(item.aumid, item.exe, item.pin && item.pin.target, item.pin && item.pin.path);
    if (own) tries.push(['picture', own.file]);
    if (shellIcon) {
      if (item.aumid) tries.push(['shell', `shell:AppsFolder\\${item.aumid}`]);
      if (item.pin && item.pin.target) tries.push(['shell', item.pin.target]);
      if (item.pin && item.pin.kind === 'lnk') tries.push(['shell', item.pin.path]);
      if (item.exe) tries.push(['shell', item.exe]);
    }
    if (item.aumid) tries.push(['logo', item.aumid]);
    if (item.pin && item.pin.kind === 'lnk') {
      // An icon library (.dll) would give the library's own icon, so only .ico and programs
      const file = String(item.pin.iconFile || '').replace(/%([^%]+)%/g, (m, v) => env[v] || env[Object.keys(env).find(k => k.toLowerCase() === v.toLowerCase())] || m);
      // An .ico is read as a picture: asking Windows for its icon gives the icon for .ico files
      if (/\.ico$/i.test(file) && !file.includes('%')) tries.push(['picture', file]);
      if (/\.exe$/i.test(file) && !file.includes('%')) tries.push(['file', file]);
      if (item.pin.target) tries.push(['file', item.pin.target]);
      tries.push(['file', item.pin.path]);
    }
    if (item.exe) tries.push(['file', item.exe]);
    for (const [how, what] of tries) {
      const key = `${how}:${lower(what)}`;
      if (icons.has(key)) { if (icons.get(key)) return icons.get(key); continue; }
      let url = null;
      try {
        // A file that has gone gets Windows' blank page, so it isn't asked for
        if (how === 'shell') {
          if (!what.startsWith('shell:') && !exists(what)) continue;
          url = await shellIcon(what);
          if (url === undefined) continue; // not remembered: it may be wanted later
        } else if (how !== 'logo' && !exists(what)) url = null;
        else if (how === 'picture') {
          const img = nativeImage.createFromPath(what);
          url = img && !img.isEmpty() ? img.toDataURL() : null;
        } else if (how === 'logo') {
          const file = await helper.call('app-logo', { aumid: what });
          const img = file ? nativeImage.createFromPath(file) : null;
          url = img && !img.isEmpty() ? img.toDataURL() : null;
        } else {
          const img = await getFileIcon(what, { size: 'normal' });
          url = img ? img.toDataURL() : null;
        }
      } catch (_) { url = null; }
      icons.set(key, url);
      if (url) return url;
    }
    return undefined;
  }

  // near: the screen the island asking is on (pixels), so its windows come first
  async function dock({ near = null, wins: known = null } = {}) {
    let p = [];
    try { p = await knownPins(); } catch (err) { log(`pins: ${err.message}`); }
    let w = [];
    try { w = known || parseWindows(await helper.call('windows')); } catch (err) { log(`windows: ${err.message}`); }
    const list = buildDock(p, w, appNames, near);
    items = new Map(list.map(i => [i.id, i]));
    wins = new Map(w.map(x => [x.hwnd, x]));
    const out = [];
    for (const i of list) {
      out.push({ id: i.id, name: i.name, pinned: i.pinned, running: i.running, front: i.front, attention: i.attention, count: i.windows.length, icon: await iconFor(i) });
    }
    return out;
  }
  // An app's windows, for previews: their number in the app, title and whether minimised
  function windowsOf(id) {
    const item = typeof id === 'string' ? items.get(id) : null;
    if (!item) return [];
    return item.windows.map((hwnd, index) => {
      const w = wins.get(hwnd) || {};
      return { index, hwnd, title: w.title || item.name, minimized: !!w.minimized };
    });
  }

  async function open(item) {
    if (item.pin && item.pin.kind === 'exe') {
      const err = await shell.openPath(item.pin.path);
      return err ? { ok: false, error: err } : { ok: true, did: 'open' };
    }
    if (item.pin && item.pin.kind === 'lnk') {
      const err = await shell.openPath(item.pin.path);
      return err ? { ok: false, error: err } : { ok: true, did: 'open' };
    }
    if (!item.aumid && item.kind === 'window' && /\.exe$/i.test(item.exe)) {
      const err = await shell.openPath(item.exe);
      return err ? { ok: false, error: err } : { ok: true, did: 'open' };
    }
    const id = item.aumid;
    if (!id || !APP_ID.test(id)) return { ok: false };
    await helper.call('launch', { aumid: id });
    return { ok: true, did: 'open' };
  }

  // Which app an entry is, and how many windows it has
  const appOf = id => { const i = items.get(id); return i ? { app: String(i.aumid || (i.pin && i.pin.aumid) || i.exe || ''), windows: i.windows.length } : null; };
  async function act(id, action = 'click', { index = null, near = null } = {}) {
    const item = typeof id === 'string' ? items.get(id) : null;
    if (!item) return { ok: false };
    if (action === 'pin') {
      if (item.pinned) return { ok: false };
      const entry = item.aumid && APP_ID.test(item.aumid) ? { kind: 'app', aumid: item.aumid, name: item.name }
        : /^[a-z]:\\.+\.exe$/i.test(item.exe || '') ? { kind: 'exe', path: item.exe, name: item.name } : null;
      if (!entry) return { ok: false };
      await savePins((await currentPins()).concat([entry]));
      return { ok: true, did: 'pin' };
    }
    if (action === 'unpin') {
      if (!item.pinned) return { ok: false };
      const list = await currentPins();
      list.splice(item.pinIndex, 1);
      await savePins(list);
      return { ok: true, did: 'unpin' };
    }
    if (action === 'closeAll') {
      for (const hwnd of item.windows.slice().reverse()) await helper.call('close-window', { hwnd });
      return item.windows.length ? { ok: true, did: 'close' } : { ok: false };
    }
    if (action === 'focus' || action === 'close') {
      const hwnd = Number.isInteger(index) ? item.windows[index] : undefined;
      if (!hwnd) return { ok: false };
      const done = await helper.call(action === 'close' ? 'close-window' : 'focus', { hwnd });
      return done ? { ok: true, did: action } : { ok: false, gone: true };
    }
    if (action === 'new' || !item.windows.length) return open(item);
    if (action !== 'click') return { ok: false };
    if (item.front) {
      const fronts = item.windows.filter(h => (wins.get(h) || {}).front);
      const done = await helper.call('minimize', { hwnd: fronts[0] || item.windows[0] });
      return done ? { ok: true, did: 'minimize' } : { ok: false, gone: true };
    }
    // Several windows: the one on the screen you're using, otherwise the last one used
    const hwnd = item.windows.find(h => inside(wins.get(h) || {}, near)) || item.windows[0];
    const done = await helper.call('focus', { hwnd });
    return done ? { ok: true, did: 'focus' } : { ok: false, gone: true };
  }

  // Apps that have just started wanting you: Windows flashes them (the taskbar would turn them
  // orange). Each is reported once until it stops and starts again.
  let readWindows = async () => helper.call('windows');
  let flashing = new Set();
  async function attention() {
    let w = [];
    try { w = parseWindows(await readWindows()); } catch (_) { return []; }
    const now = new Set(w.filter(x => x.attention).map(x => x.hwnd));
    const fresh = w.filter(x => x.attention && !flashing.has(x.hwnd));
    flashing = now;
    const out = [];
    const seen = new Set();
    for (const x of fresh) {
      const key = lower(x.aumid || x.exe);
      if (seen.has(key)) continue;
      seen.add(key);
      // Named like the dock names it: a pin it belongs to, Windows' name for a Store app, or the program
      const pin = (pins || []).find(p => windowFitsPin(p, x));
      const name = pin ? pin.name : appNames.get(lower(x.aumid)) || base(x.exe).replace(/\.exe$/i, '') || x.title;
      out.push({ name, icon: await iconFor({ pin, aumid: x.aumid, exe: x.exe }) });
    }
    return out;
  }

  async function key(name) {
    if (!KEYS.includes(name)) return { ok: false };
    await helper.call('keys', { name });
    return { ok: true };
  }

  return {
    enable, disable, on: () => on, peek, tray, dock, act, key, windowsOf, move, resetPins, attention,
    _clock: f => { clock = f; }, _windows: f => { readWindows = async () => f(); },
  };
}

module.exports = { createTaskbar, parsePins, parseWindows, buildDock, GUARD_FILE, GUARD_TOKEN, GUARD_SCRIPT, RESTORE_TYPE_PS, KEYS, PINS_FILE };
