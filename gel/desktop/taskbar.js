// "Use the island as my taskbar": Windows' taskbar is hidden on every screen and the island
// does its job. Gel keeps it hidden while it runs and always gives it back: when the switch goes
// off, when Gel quits, and (through a small watcher that outlives Gel) when Gel is killed.
// The island page only ever sends dock ids and fixed key names; this file maps them itself.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const GUARD_FILE = 'taskbar-guard.ps1';
const GUARD_TOKEN = 'taskbar-guard.on';
const CHECK_MS = 5000;
const PINS_MS = 30000;
const KEYS = ['start', 'quick', 'notifications', 'desktop'];
const APP_ID = /^([A-Za-z0-9][A-Za-z0-9.-]*_[a-z0-9]{13})![A-Za-z0-9._-]+$/;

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
function Wanted { $now = Get-Content -LiteralPath $tokenFile -Raw -ErrorAction SilentlyContinue; return ($Token -ne '' -and $now -ne $null -and $now.Trim() -eq $Token) }
if ($Hop) {
  Set-Content -LiteralPath $log -Value ('{0:HH:mm:ss.fff} starting the watcher for Gel {1}' -f (Get-Date), $GelPid)
  $args2 = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-GelPid', $GelPid, '-AutoHide', $AutoHide, '-Token', $Token)
  try { Start-Process -FilePath 'powershell.exe' -ArgumentList $args2 -WindowStyle Hidden -ErrorAction Stop } catch { Note ('could not start the watcher: ' + $_.Exception.Message) }
  exit
}
Note ('watching Gel {0}' -f $GelPid)
try {
Add-Type -ErrorAction Stop -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GelGuard {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct APPBARDATA { public int cbSize; public IntPtr hWnd; public uint uCallbackMessage; public uint uEdge; public RECT rc; public IntPtr lParam; }
  [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref APPBARDATA d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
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
} catch { Note ('could not get ready: ' + $_.Exception.Message) }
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
// (hwnd, title, exe, app id, minimised, in front).
function parseWindows(text) {
  if (typeof text !== 'string') return [];
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.split('\t');
    if (p.length < 6 || !/^\d+$/.test(p[0])) continue;
    out.push({ hwnd: Number(p[0]), title: p[1], exe: p[2], aumid: p[3], minimized: p[4] === '1', front: p[5] === '1' });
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
// button per program.
function buildDock(pins, wins, appNames = new Map()) {
  const items = [];
  const used = new Set();
  pins.forEach((pin, n) => {
    const mine = wins.filter(w => !used.has(w.hwnd) && windowFitsPin(pin, w));
    mine.forEach(w => used.add(w.hwnd));
    items.push({
      id: `p${n}`, name: pin.name, kind: pin.kind, pin, pinned: true,
      windows: mine.map(w => w.hwnd), running: mine.length > 0, front: mine.some(w => w.front),
      exe: mine[0] ? mine[0].exe : '', aumid: pin.kind === 'app' ? pin.aumid : '',
    });
  });
  const groups = new Map();
  for (const w of wins) {
    if (used.has(w.hwnd)) continue;
    const key = w.aumid ? `a:${lower(w.aumid)}` : `e:${lower(w.exe)}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        id: `w${w.hwnd}`, name: appNames.get(lower(w.aumid)) || w.title || base(w.exe).replace(/\.exe$/i, ''),
        kind: 'window', pinned: false, windows: [], running: true, front: false, exe: w.exe, aumid: w.aumid || '',
      };
      groups.set(key, g);
      items.push(g);
    }
    g.windows.push(w.hwnd);
    if (w.front) g.front = true;
  }
  return items;
}

function createTaskbar({
  helper, shell, nativeImage, spawn, dataDir, gelPid = process.pid, log = () => {},
  getFileIcon = async () => null, loadOriginal, saveOriginal,
  setTimer = setTimeout, clearTimer = clearTimeout, env = process.env,
}) {
  let on = false;
  let guard = null;
  let checkTimer = null;
  let peekTimer = null;
  let peeking = false;
  let pins = null;
  let pinsAt = 0;
  let appNames = new Map();
  let items = new Map();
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

  function startGuard(autohide) {
    const file = path.join(dataDir, GUARD_FILE);
    const token = crypto.randomBytes(8).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, GUARD_SCRIPT);
    fs.writeFileSync(path.join(dataDir, GUARD_TOKEN), token);
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', file, '-GelPid', String(gelPid), '-AutoHide', String(autohide), '-Token', token, '-Hop'], { windowsHide: true, stdio: 'ignore' });
    if (child && child.on) child.on('error', err => log(`taskbar watcher could not start: ${err.message}`));
    log(`taskbar watcher starting (watching Gel ${gelPid})`);
    return token;
  }
  // The watcher stands down once its token is gone (or replaced by a newer one)
  function stopGuard(token) {
    const f = path.join(dataDir, GUARD_TOKEN);
    try { if (fs.readFileSync(f, 'utf8').trim() === token) fs.unlinkSync(f); } catch (_) { /* already gone */ }
  }

  async function check() {
    checkTimer = null;
    if (!on) return;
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

  async function peek(ms = 10000) {
    if (!on) return false;
    if (peekTimer) clearTimer(peekTimer);
    peeking = true;
    await show();
    peekTimer = setTimer(async () => {
      peekTimer = null;
      peeking = false;
      if (on) { try { await hide(); } catch (err) { log(`taskbar re-hide: ${err.message}`); } }
    }, Math.max(1000, Math.min(60000, Number(ms) || 10000)));
    return true;
  }

  let reading = null;
  function readPins() {
    if (!reading) reading = loadPins().finally(() => { reading = null; });
    return reading;
  }
  // The pins hardly change: use what's known and look again in the background now and then
  async function knownPins() {
    if (!pins) return readPins();
    if (Date.now() - pinsAt >= PINS_MS) readPins().catch(err => log(`pins: ${err.message}`));
    return pins;
  }
  async function loadPins() {
    const raw = await helper.call('pins-raw');
    appNames = new Map(((raw && raw.apps) || []).filter(a => a && a.id).map(a => [lower(a.id), String(a.name || '')]));
    pins = parsePins(raw).map(p => {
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
    if (item.aumid) tries.push(['logo', item.aumid]);
    if (item.pin && item.pin.kind === 'lnk') {
      // An icon library (.dll) would give the library's own icon, so only .ico and programs
      const file = String(item.pin.iconFile || '').replace(/%([^%]+)%/g, (m, v) => env[v] || env[Object.keys(env).find(k => k.toLowerCase() === v.toLowerCase())] || m);
      if (/\.(ico|exe)$/i.test(file) && !file.includes('%')) tries.push(['file', file]);
      if (item.pin.target) tries.push(['file', item.pin.target]);
      tries.push(['file', item.pin.path]);
    }
    if (item.exe) tries.push(['file', item.exe]);
    for (const [how, what] of tries) {
      const key = `${how}:${lower(what)}`;
      if (icons.has(key)) { if (icons.get(key)) return icons.get(key); continue; }
      let url = null;
      try {
        if (how === 'logo') {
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

  async function dock() {
    let p = [];
    try { p = await knownPins(); } catch (err) { log(`pins: ${err.message}`); }
    let w = [];
    try { w = parseWindows(await helper.call('windows')); } catch (err) { log(`windows: ${err.message}`); }
    const list = buildDock(p, w, appNames);
    items = new Map(list.map(i => [i.id, i]));
    const out = [];
    for (const i of list) {
      out.push({ id: i.id, name: i.name, pinned: i.pinned, running: i.running, front: i.front, count: i.windows.length, icon: await iconFor(i) });
    }
    return out;
  }

  async function open(item) {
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

  async function act(id, action = 'click') {
    const item = typeof id === 'string' ? items.get(id) : null;
    if (!item) return { ok: false };
    if (action === 'new' || !item.windows.length) return open(item);
    const front = item.front;
    const hwnd = item.windows[0];
    const done = await helper.call(front ? 'minimize' : 'focus', { hwnd });
    if (!done) return { ok: false, gone: true };
    return { ok: true, did: front ? 'minimize' : 'focus' };
  }

  async function key(name) {
    if (!KEYS.includes(name)) return { ok: false };
    await helper.call('keys', { name });
    return { ok: true };
  }

  return { enable, disable, on: () => on, peek, dock, act, key };
}

module.exports = { createTaskbar, parsePins, parseWindows, buildDock, GUARD_FILE, GUARD_TOKEN, GUARD_SCRIPT, KEYS };
