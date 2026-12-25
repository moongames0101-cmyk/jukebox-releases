// Runs on the Windows build machine: clicks have to reach Gel whatever Windows is doing. Gel runs
// the way its owner has it (animated wallpaper, island as the taskbar, Yui) and a real mouse
// clicks Yui and the island while things go wrong around them.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const electron = require('electron');

const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const PORT = 9446;
const EXPLORE = process.env.GEL_CLICKS_EXPLORE === '1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = [], notes = [];
const note = t => { notes.push(t); console.log(t); };

// ---------- A pretend mouse, and a look at how Windows hands out input ----------
const NATIVE = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class G {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSEINPUT mi; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] public struct GTI { public int cbSize; public uint flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public RECT rc; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int InternalGetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint t, ref GTI g);
  [DllImport("user32.dll", SetLastError = true)] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr OpenThread(uint access, bool inherit, uint id);
  [DllImport("kernel32.dll")] static extern int SuspendThread(IntPtr h);
  [DllImport("kernel32.dll")] static extern int ResumeThread(IntPtr h);
  static G() { SetProcessDPIAware(); }
  static void Send(uint flags, int x, int y) {
    var i = new INPUT[1]; i[0].type = 0;
    i[0].mi.dx = x * 65535 / (GetSystemMetrics(0) - 1); i[0].mi.dy = y * 65535 / (GetSystemMetrics(1) - 1); i[0].mi.dwFlags = flags | 0x8000;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static string Move(int x, int y) { Send(1, x, y); return "ok"; }
  public static string Down(int x, int y) { Send(3, x, y); return "ok"; }
  public static string Up(int x, int y) { Send(5, x, y); return "ok"; }
  static string Name(IntPtr h) { if (h == IntPtr.Zero) return "-"; var c = new StringBuilder(200); GetClassName(h, c, 200); var t = new StringBuilder(200); InternalGetWindowText(h, t, 200); return c + ":" + t; }
  public static string Under(int x, int y) { POINT p; p.x = x; p.y = y; var h = WindowFromPoint(p); return Name(h) + " ex " + GetWindowLong(h, -20).ToString("x"); }
  static uint Desk() { uint pid; return GetWindowThreadProcessId(FindWindow("Progman", null), out pid); }
  static uint Gel(string title) { uint pid; var h = FindWindow(null, title); return h == IntPtr.Zero ? 0 : GetWindowThreadProcessId(h, out pid); }
  public static string Threads(string title) { return "desktop thread " + Desk() + ", Gel's thread " + Gel(title); }
  static string Info(uint t) { var g = new GTI(); g.cbSize = Marshal.SizeOf(typeof(GTI)); if (!GetGUIThreadInfo(t, ref g)) return "none"; return "flags " + g.flags.ToString("x") + " active " + Name(g.active) + " focus " + Name(g.focus) + " capture " + Name(g.capture); }
  public static string Input(string title) { return "Gel: " + Info(Gel(title)) + " | desktop: " + Info(Desk()); }
  public static string Detach(string title) { uint a = Gel(title), b = Desk(); bool one = AttachThreadInput(a, b, false); int e1 = Marshal.GetLastWin32Error(); bool two = AttachThreadInput(b, a, false); int e2 = Marshal.GetLastWin32Error(); return one + " " + e1 + ", " + two + " " + e2; }
  static IntPtr held = IntPtr.Zero;
  public static string Suspend() { held = OpenThread(2, false, Desk()); return "suspended " + SuspendThread(held); }
  public static string Resume() { return "resumed " + ResumeThread(held); }
  public static string Desktop() { return "" + SetForegroundWindow(FindWindow("Progman", null)); }
  public static string Ex(string title) { var h = FindWindow(null, title); return h == IntPtr.Zero ? "gone" : GetWindowLong(h, -20).ToString("x"); }
}
'@
[Console]::Out.WriteLine('ready')
while ($true) {
  $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }
  $p = $l.Split('|'); $m = [G].GetMethod($p[0]); $a = @()
  $i = 1; foreach ($q in $m.GetParameters()) { if ($q.ParameterType -eq [int]) { $a += [int]$p[$i] } else { $a += $p[$i] }; $i++ }
  try { $r = $m.Invoke($null, [object[]]$a) } catch { $r = 'error ' + $_.Exception.InnerException.Message }
  [Console]::Out.WriteLine($r)
}
`;
const script = path.join(process.env.RUNNER_TEMP || dataDir, 'gel-clicks.ps1');
fs.writeFileSync(script, NATIVE);
const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = [];
readline.createInterface({ input: ps.stdout }).on('line', l => { const f = answers.shift(); if (f) f(l); });
const native = (...a) => new Promise(r => { answers.push(r); if (a.length) ps.stdin.write(`${a.join('|')}\n`); });
let at = [500, 400];
async function glide(to, steps = 8) { const from = at; for (let i = 1; i <= steps; i++) { await native('Move', Math.round(from[0] + (to[0] - from[0]) * i / steps), Math.round(from[1] + (to[1] - from[1]) * i / steps)); await sleep(15); } at = to; }

// ---------- Gel's pages ----------
async function page(re, wait = 60) {
  for (let i = 0; i < wait * 2; i++) {
    try {
      const t = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(x => re.test(x.url));
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
        let id = 0; const waiting = new Map();
        ws.onmessage = m => { const d = JSON.parse(m.data), w = waiting.get(d.id); if (w) { waiting.delete(d.id); w(d); } };
        return code => new Promise(done => { const n = ++id; waiting.set(n, d => done(d.result && d.result.result ? d.result.result.value : undefined)); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true, awaitPromise: true } })); });
      }
    } catch (_) { /* not up yet */ }
    await sleep(500);
  }
  return null;
}
const COUNT = "window.__down = window.__down || 0; if (!window.__counting) { window.__counting = true; window.addEventListener('pointerdown', () => { window.__down++; }, true); } window.__down";

// A plain picture for the wallpaper (a PNG made here)
function png(w, h) {
  const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; } return ~c >>> 0; };
  const part = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const b = Buffer.concat([Buffer.from(t), d]), c = Buffer.alloc(4); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.alloc(1 + w * 3, 60); row[0] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), part('IEND', Buffer.alloc(0))]);
}

const files = {};
const keep = (name, data) => { const f = path.join(dataDir, name); files[name] = fs.existsSync(f) ? fs.readFileSync(f) : null; if (data === null) { try { fs.unlinkSync(f); } catch (_) { /* none */ } } else fs.writeFileSync(f, JSON.stringify(data)); };
let gel = null, yui = null, isl = null;
async function start({ wallpaper }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const img = path.join(dataDir, 'clicks-check.png'); fs.writeFileSync(img, png(640, 360));
  keep('gel-runs.json', null); keep('gel-restarts.txt', null);
  keep('companion.json', { on: true, spot: 0.25, size: 300, random: false, walk: false, talk: false });
  keep('island.json', { on: true, taskbar: true, popups: { song: false, volume: false, gel: false }, notes: { on: false, off: [] } });
  keep('live.json', { on: wallpaper, config: { effect: 'stars', colors: ['FFFFFF'], glow: ['FF9EC4'], amount: 1, speed: 1, bg: '0E0A1E', pauseCovered: true, media: false, image: img } });
  gel = spawn(electron, [`--remote-debugging-port=${PORT}`, path.join(__dirname, '..', '..'), '--gel-background'], { stdio: 'inherit' });
  yui = await page(/companion\.html/); isl = await page(/island\.html/);
  if (!yui || !isl) throw new Error('Yui or the island never opened');
  for (let i = 0; i < 40 && !(await yui('!!window.gelYui && gelYui.player.running')); i++) await sleep(250);
  await sleep(9000); // her hello, the wallpaper going behind the icons, the taskbar going
  await yui(COUNT); await isl(COUNT);
}
async function stop() { if (gel) { const g = gel; gel = null; try { g.kill(); } catch (_) { /* gone */ } await sleep(3500); } }
const alive = () => { try { return Date.now() - fs.statSync(path.join(dataDir, 'gel-alive')).mtimeMs < 5000; } catch (_) { return false; } };

const AWAY = [820, 420];
async function spotOf(js, code) { return JSON.parse(await js(code)); }
async function face() { return spotOf(yui, `JSON.stringify((() => { const f = gelYui.player.face(), c = document.getElementById('yui'); return [Math.round((screenX + f.x) * devicePixelRatio), Math.round((screenY + c.offsetTop + f.y) * devicePixelRatio)]; })())`); }
async function wait(js, before, ms = 2500) { const t = Date.now(); while (Date.now() - t < ms) { if (await js(COUNT) > before) return Date.now() - t; await sleep(40); } return -1; }
async function clickYui({ from = AWAY, move = true } = {}) {
  const f = await face(); if (move) { await glide(from); await sleep(250); await glide(f); await sleep(350); }
  const n = await yui(COUNT); await native('Down', ...f); await sleep(60); await native('Up', ...f);
  return wait(yui, n);
}
async function clickIsland() {
  const top = await spotOf(isl, 'JSON.stringify([Math.round((screenX + innerWidth / 2) * devicePixelRatio), Math.round((screenY + 8) * devicePixelRatio)])');
  await glide(AWAY); await sleep(300); await glide(top); await sleep(900);
  const n = await isl(COUNT), spot = [top[0], top[1] + 6]; await native('Move', ...spot); at = spot; await sleep(80);
  await native('Down', ...spot); await sleep(60); await native('Up', ...spot);
  const r = await wait(isl, n); await glide(AWAY); return r;
}
const both = async () => ({ yui: await clickYui(), island: await clickIsland() });
const expect = (ok, what) => { note(`${ok ? 'ok' : 'NOT OK'}: ${what}`); if (!ok) problems.push(what); };

async function round(label, wallpaper, detach) {
  await start({ wallpaper });
  try {
    note(`== ${label}`);
    note(await native('Threads', 'Gel companion'));
    note(`log: ${fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').trim().split(/\r?\n/).slice(-6).join(' / ').slice(-700)}`);
    const a = await both(); expect(a.yui >= 0 && a.island >= 0, `${label}: clicks arrive (Yui ${a.yui} ms, island ${a.island} ms)`);
    await native('Desktop'); await sleep(400); note(`input, desktop in front: ${await native('Input', 'Gel companion')}`);
    if (detach) note(`detach: ${await native('Detach', 'Gel companion')}; input now: ${await native('Input', 'Gel companion')}`);
    note(await native('Suspend')); await sleep(300);
    let s; try { s = await both(); } finally { note(await native('Resume')); }
    expect(s.yui >= 0 && s.island >= 0, `${label}: with Explorer's desktop stalled, clicks still arrive (Yui ${s.yui} ms, island ${s.island} ms, Gel itself ${alive() ? 'answering' : 'NOT answering'})`);
    await sleep(1500);
    const b = await both(); expect(b.yui >= 0 && b.island >= 0, `${label}: and after it recovers (Yui ${b.yui} ms, island ${b.island} ms)`);

    // The mouse resting on her while a full-screen window comes and goes
    const f = await face(); await glide(f); await sleep(500);
    const full = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.FormBorderStyle = 'None'; $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $f.TopMost = $false; $t = New-Object Windows.Forms.Timer; $t.Interval = 5000; $t.Add_Tick({ $f.Close() }); $t.Start(); $f.Add_Shown({ $f.Activate() }); [void]$f.ShowDialog()"], { stdio: 'ignore' });
    await new Promise(r => full.on('exit', r)); await sleep(9500);
    const st = await yui('document.visibilityState'); const r1 = await clickYui({ move: false }); 
    expect(r1 >= 0, `${label}: after a full-screen window, a click without moving the mouse first (${r1} ms, page ${st}, style ${await native('Ex', 'Gel companion')}, under it ${await native('Under', ...f)})`);
    const r2 = await clickYui(); expect(r2 >= 0, `${label}: and coming back to her (${r2} ms)`);

    // Pressed on her and let go somewhere else, in one jump
    const g = await face(); await glide(g); await sleep(350); await native('Down', ...g); await sleep(40); await native('Move', ...AWAY); await sleep(30); await native('Up', ...AWAY); at = AWAY; await sleep(2600);
    const c = await both(); expect(c.yui >= 0 && c.island >= 0, `${label}: after a press let go of elsewhere (Yui ${c.yui} ms, island ${c.island} ms) ${await native('Input', 'Gel companion')}`);
    note(`log: ${fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').trim().split(/\r?\n/).slice(-5).join(' / ').slice(-600)}`);
  } finally { await stop(); }
}

(async () => {
  answers.push(() => {}); // 'ready'
  await sleep(4000);
  try {
    if (EXPLORE) { await round('no wallpaper', false, false); await round('wallpaper', true, false); await round('wallpaper, input taken apart', true, true); } else await round('everything on', true, false);
  } catch (err) { problems.push(err.stack || err.message); note(err.stack || err.message); } finally {
    await stop();
    for (const [n, b] of Object.entries(files)) { const f = path.join(dataDir, n); try { if (b) fs.writeFileSync(f, b); else fs.unlinkSync(f); } catch (_) { /* tidy-up only */ } }
    try { ps.kill(); } catch (_) { /* gone */ }
  }
  console.log(`::${problems.length ? 'error' : 'notice'} title=Clicks on real Windows::${JSON.stringify({ ok: !problems.length, problems }).replace(/%/g, '%25').slice(0, 4000)}`);
  setTimeout(() => process.exit(problems.length ? 1 : 0), 300);
})();
