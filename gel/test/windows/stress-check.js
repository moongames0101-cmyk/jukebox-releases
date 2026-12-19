// Ten minutes of Gel as the taskbar on the Windows build machine, used non-stop the way a person
// would: a real mouse (Windows SendInput) hovers the island so the dock opens, rests on an open
// app for its window previews, moves away so it closes; meanwhile windows open and close, and
// one flashes for attention. Gel notes what its island shows and how its parts are doing.
// It fails if Gel stops answering for long, if the island stops following the mouse, if a
// helper gets stuck, an island has to be replaced, the watchdog steps in, or memory keeps growing.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const MINUTES = Number(process.env.GEL_STRESS_MINUTES || 10);
const tmp = process.env.RUNNER_TEMP || os.tmpdir();
const out = path.join(tmp, 'gel-stress-check.txt');
const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const islandPath = path.join(dataDir, 'island.json');
const gelLog = path.join(dataDir, 'gel.log');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = [];
const notesOut = [];
const note = line => { notesOut.push(line); console.log(line); };

// ---------- A pretend mouse (as in island-click-check.js) ----------
const MOUSE = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GelMouse {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  public static void Move(int x, int y) {
    var i = new INPUT[1];
    i[0].type = 0;
    i[0].mi.dx = x * 65535 / (GetSystemMetrics(0) - 1);
    i[0].mi.dy = y * 65535 / (GetSystemMetrics(1) - 1);
    i[0].mi.dwFlags = 0x0001 | 0x8000;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
}
'@
`;
// One PowerShell that stays open and moves the mouse when told, so each move is quick
const mouseProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${MOUSE}\nwhile ($true) { $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }; $p = $l.Split(','); [GelMouse]::Move([int]$p[0], [int]$p[1]) }`], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
let at = [600, 500];
async function glide(to, steps = 10) {
  const from = at;
  for (let i = 1; i <= steps; i++) {
    mouseProc.stdin.write(`${Math.round(from[0] + (to[0] - from[0]) * i / steps)},${Math.round(from[1] + (to[1] - from[1]) * i / steps)}\n`);
    await sleep(20);
  }
  at = to;
}

// ---------- Windows that open, close and flash ----------
const FORM = title => `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.Text = '${title}'; $f.Width = 500; $f.Height = 320; $f.StartPosition = 'Manual'; $f.Left = 200 + (Get-Random -Maximum 400); $f.Top = 200 + (Get-Random -Maximum 300); [System.Windows.Forms.Application]::Run($f)`;
const FLASH = `Add-Type @'
using System; using System.Runtime.InteropServices;
public static class GelFlash {
  [StructLayout(LayoutKind.Sequential)] public struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  public static bool Go(string title) { var f = new FLASHWINFO(); f.cbSize = (uint)Marshal.SizeOf(f); f.hwnd = FindWindow(null, title); f.dwFlags = 15; return f.hwnd != IntPtr.Zero && FlashWindowEx(ref f); }
}
'@
`;
const windows = [];
let made = 0;
function openWindow() {
  const title = `Gel stress ${++made}`;
  windows.push({ title, proc: spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', FORM(title)], { stdio: 'ignore' }) });
}
function closeWindow() { const w = windows.shift(); if (w) { try { w.proc.kill(); } catch (_) { /* gone */ } } }
function flashOne() {
  const w = windows[windows.length - 1];
  if (!w) return;
  try { execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${FLASH}\n[GelFlash]::Go('${w.title}')`], { timeout: 30000, windowsHide: true }); } catch (_) { /* next time */ }
}

// ---------- What Gel noted ----------
let readFrom = 0;
const views = [];
const beats = [];
function readNotes() {
  let text = '';
  try { text = fs.readFileSync(out, 'utf8'); } catch (_) { return; }
  const fresh = text.slice(readFrom);
  const lastNl = fresh.lastIndexOf('\n');
  if (lastNl < 0) return;
  readFrom += lastNl + 1;
  for (const line of fresh.slice(0, lastNl).split(/\r?\n/)) {
    const sp = line.indexOf(' ');
    const t = Number(line.slice(0, sp));
    const what = line.slice(sp + 1);
    if (what.startsWith('view ')) { try { views.push(Object.assign({ t }, JSON.parse(what.slice(5)))); } catch (_) { /* not json */ } }
    if (what.startsWith('beat ')) { try { beats.push(Object.assign({ t }, JSON.parse(what.slice(5)))); } catch (_) { /* not json */ } }
  }
}
const lastView = () => { readNotes(); return views[views.length - 1] || null; };
async function waitView(test, ms) {
  const start = Date.now();
  while (Date.now() - start < ms) { const v = lastView(); if (v && test(v)) return Date.now() - start; await sleep(50); }
  return -1;
}
const isDock = v => /\bdock\b/.test(v.cls) && !/\bclosing\b/.test(v.cls);
const isRest = v => !/\bdock\b/.test(v.cls);

(async () => {
  fs.mkdirSync(dataDir, { recursive: true });
  const islandBefore = fs.existsSync(islandPath) ? fs.readFileSync(islandPath) : null;
  fs.writeFileSync(islandPath, JSON.stringify({ on: true, taskbar: true, popups: { song: false, volume: false, gel: false } }));
  for (const f of ['gel-runs.json', 'gel-restarts.txt']) { try { fs.unlinkSync(path.join(dataDir, f)); } catch (_) { /* none */ } }
  try { fs.unlinkSync(out); } catch (_) { /* first run */ }
  const logStart = (() => { try { return fs.statSync(gelLog).size; } catch (_) { return 0; } })();
  const gel = spawn(electron, [path.join(__dirname, '..', '..'), '--gel-background', '--gel-stress-check', '--gel-watchdog'], {
    env: Object.assign({}, process.env, { GEL_QUIT_CHECK_OUT: out }), stdio: 'ignore',
  });
  let gelGone = null;
  gel.on('exit', code => { gelGone = code; });
  const hovers = { tried: 0, slow: [], missed: 0, closeMissed: 0, previews: 0, previewTries: 0, moved: 0, missedOn: [] };
  try {
    // Ready: the island is up and Gel has noted where it is
    let ready = -1;
    for (let i = 0; i < 60 && ready < 0; i++) { readNotes(); if (beats.length && beats[beats.length - 1].state && beats[beats.length - 1].state.shown) ready = i; else await sleep(1000); }
    if (ready < 0) throw new Error('the island never showed');
    for (let i = 0; i < 3; i++) openWindow();
    await sleep(6000);
    const b = beats[beats.length - 1].state.bounds;
    const pill = [b.x + Math.round(b.width / 2), b.y + 20];
    const away = [pill[0], b.y + b.height + 260];
    await glide(away, 4);
    const end = Date.now() + MINUTES * 60 * 1000;
    let round = 0;
    while (Date.now() < end && gelGone === null) {
      round++;
      // Onto the island: the dock opens
      hovers.tried++;
      await glide(pill);
      const opened = await waitView(isDock, 2500);
      if (opened < 0) hovers.missed++;
      else if (opened > 1200) hovers.slow.push(opened);
      // Rest on an open app for its window previews
      const v = lastView();
      const tile = v && v.tiles ? v.tiles.find(t => t[1]) : null;
      if (opened >= 0 && tile) {
        hovers.previewTries++;
        await glide([b.x + tile[2] + Math.round(tile[4] / 2), b.y + tile[3] + Math.round(tile[5] / 2)], 6);
        if (await waitView(x => /\bpv\b/.test(x.cls), 3000) >= 0) hovers.previews++;
        else {
          // The apps moved (a window opened or closed) and the mouse is on another one: not a miss
          const now = lastView();
          const same = now && now.tiles && now.tiles.find(t => t[1] && t[2] === tile[2] && t[3] === tile[3] && t[0] === tile[0]);
          if (!same) { hovers.previewTries--; hovers.moved++; } else if (hovers.missedOn.length < 6) hovers.missedOn.push(tile[0]);
        }
        await sleep(400);
      }
      // Away: it closes
      await glide(away);
      if (await waitView(isRest, 3000) < 0) hovers.closeMissed++;
      // Windows come and go, and now and then one wants attention
      if (round % 3 === 0) { openWindow(); if (windows.length > 5) closeWindow(); }
      if (round % 5 === 0) flashOne();
      await sleep(1500 + (round % 4) * 500);
    }
    note(`${round} rounds in ${MINUTES} minutes`);
  } catch (err) {
    problems.push(err.message);
  } finally {
    readNotes();
    try { gel.kill(); } catch (_) { /* gone */ }
    while (windows.length) closeWindow();
    try { mouseProc.stdin.end(); mouseProc.kill(); } catch (_) { /* gone */ }
    await sleep(2000);
    try { if (islandBefore) fs.writeFileSync(islandPath, islandBefore); else fs.unlinkSync(islandPath); } catch (_) { /* tidy-up only */ }
    for (const f of ['gel-runs.json', 'gel-restarts.txt', 'gel-watchdog.on']) { try { fs.unlinkSync(path.join(dataDir, f)); } catch (_) { /* none */ } }
  }

  // ---------- What it adds up to ----------
  if (gelGone !== null) problems.push(`Gel ended during the check (exit code ${gelGone})`);
  const lags = beats.map(x => x.lag);
  const maxLag = lags.length ? Math.max(...lags) : 0;
  const mems = beats.map(x => x.mem).filter(Boolean);
  const settled = mems.slice(Math.min(mems.length - 1, 24)); // after the first 2 minutes
  const growth = settled.length > 1 ? settled[settled.length - 1] - Math.min(...settled.slice(0, 6)) : 0;
  const lastBeat = beats[beats.length - 1] || {};
  const restarts = lastBeat.helpers ? (lastBeat.helpers.quick.restarts + lastBeat.helpers.slow.restarts) : null;
  let logged = '';
  try { logged = fs.readFileSync(gelLog, 'utf8').slice(logStart); } catch (_) { /* none */ }
  const trouble = logged.split(/\r?\n/).filter(l => /stuck|too busy|stopped answering|not responding|watchdog:|unexpected error/.test(l));
  note(`hovers ${hovers.tried}: missed ${hovers.missed}, slow ${JSON.stringify(hovers.slow)}, didn't close ${hovers.closeMissed}; previews ${hovers.previews}/${hovers.previewTries} (apps had moved ${hovers.moved} times; no previews on ${JSON.stringify(hovers.missedOn)})`);
  note(`gel.log about helpers and news: ${logged.split(/\r?\n/).filter(l => /news from Windows|helper|previews/.test(l)).slice(0, 12).join(' / ') || 'none'}`);
  note(`longest Gel went without answering: ${maxLag}ms; memory ${mems[0] || '?'} -> ${mems[mems.length - 1] || '?'} MB (growth after settling ${growth} MB); helper restarts ${restarts}; news ${lastBeat.news}; islands ${lastBeat.islands}`);
  note(`problems in gel.log: ${trouble.length ? trouble.slice(-10).join(' / ') : 'none'}`);
  if (hovers.missed > Math.max(1, Math.round(hovers.tried * 0.02))) problems.push(`the dock didn't open for ${hovers.missed} of ${hovers.tried} hovers`);
  if (hovers.closeMissed > Math.max(1, Math.round(hovers.tried * 0.02))) problems.push(`the island didn't close for ${hovers.closeMissed} of ${hovers.tried} times the mouse left`);
  if (hovers.slow.length > Math.max(2, Math.round(hovers.tried * 0.05))) problems.push(`the dock was slow to open ${hovers.slow.length} times`);
  if (hovers.previewTries && hovers.previews < hovers.previewTries * 0.8) problems.push(`window previews showed ${hovers.previews} of ${hovers.previewTries} times`);
  if (maxLag > 2000) problems.push(`Gel went ${maxLag}ms without answering`);
  if (restarts) problems.push(`a helper had to be restarted ${restarts} times`);
  if (trouble.length) problems.push(`gel.log has ${trouble.length} problem lines`);
  if (growth > 200) problems.push(`memory grew by ${growth} MB while it was in use`);
  if (!lastBeat.news) problems.push('Gel never got news from Windows');
  const summary = JSON.stringify({ ok: !problems.length, problems, notes: notesOut });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Ten minutes of use::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  setTimeout(() => process.exit(problems.length ? 1 : 0), 300);
})();
