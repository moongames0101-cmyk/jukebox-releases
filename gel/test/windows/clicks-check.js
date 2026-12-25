// Runs on the Windows build machine: clicks have to reach Gel whatever Windows is doing. Gel runs
// the way its owner has it (animated wallpaper, island as the taskbar, Yui) and a real mouse
// clicks Yui and the island while things go wrong around them. A click counts when it arrives, she
// does something, and the screen shows it: Gel's windows once stood still with all else fine.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const electron = require('electron');

const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const PORT = 9446;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = [], notes = [];
process.exitCode = 1; // until everything has been checked: stopping halfway is no pass
const note = t => { notes.push(t); console.log(t); };

// ---------- A pretend mouse, and a look at how Windows hands out input ----------
const NATIVE = `
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing, System.Core -TypeDefinition @'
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
    sent = SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint f, bool i, uint a);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int i, StringBuilder s, int n, out int need);
  public static string Mouse() {
    POINT p; bool ok = GetCursorPos(out p); int e = Marshal.GetLastWin32Error(); var d = OpenInputDesktop(0, false, 1); int e2 = Marshal.GetLastWin32Error(); var n = new StringBuilder(100); int need; if (d != IntPtr.Zero) GetUserObjectInformation(d, 2, n, 200, out need);
    return "mouse " + ok + " " + p.x + "," + p.y + " (sent " + sent + "), in front " + Name(GetForegroundWindow()) + ", desktop " + n + (d == IntPtr.Zero ? " error " + e2 : "") + ", screen " + GetSystemMetrics(0) + "x" + GetSystemMetrics(1);
  }
  static uint sent;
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
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DEVMODE { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name; public short spec, driver, size, extra; public int fields, px, py, orient, fixedOut; public short color, duplex, yres, tt, collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string form; public short logpix; public int bpp, w, h, flags, freq, icmm, icmi, media, dither, r1, r2, pw, ph; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string d, int i, ref DEVMODE m);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettings(ref DEVMODE m, int flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  public static string Modes() { var m = new DEVMODE(); m.size = (short)Marshal.SizeOf(typeof(DEVMODE)); var sb = new StringBuilder(); for (int i = 0; EnumDisplaySettings(null, i, ref m); i++) { var t = m.w + "x" + m.h; if (sb.ToString().IndexOf(t) < 0) sb.Append(t + " "); } return sb.ToString(); }
  public static string Mode(int w, int h) { var m = new DEVMODE(); m.size = (short)Marshal.SizeOf(typeof(DEVMODE)); for (int i = 0; EnumDisplaySettings(null, i, ref m); i++) if (m.w == w && m.h == h) { m.fields = 0x180000; return "mode " + ChangeDisplaySettings(ref m, 0); } return "no such mode"; }
  public static string Screens(int state) { IntPtr r; SendMessageTimeout(FindWindow("Progman", null), 0x0112, new IntPtr(0xF170), new IntPtr(state), 2, 3000, out r); return "power " + state; }
  // How much a piece of the screen changed since the last look
  static int[] last;
  public static string Look(int x, int y, int w, int h) {
    using (var b = new System.Drawing.Bitmap(w, h)) using (var g = System.Drawing.Graphics.FromImage(b)) {
      g.CopyFromScreen(x, y, 0, 0, b.Size); var now = new int[(w / 4) * (h / 4)]; int n = 0, diff = 0;
      for (int j = 0; j < h / 4; j++) for (int i = 0; i < w / 4; i++) { var c = b.GetPixel(i * 4, j * 4); now[n++] = c.R + c.G + c.B; }
      if (last != null && last.Length == now.Length) for (int i = 0; i < n; i++) if (Math.Abs(now[i] - last[i]) > 24) diff++;
      last = now; return "" + diff;
    }
  }
  static IntPtr[] threads;
  public static string Freeze(int pid) { var l = new System.Collections.Generic.List<IntPtr>(); foreach (ProcessThread t in Process.GetProcessById(pid).Threads) { var h = OpenThread(2, false, (uint)t.Id); if (h != IntPtr.Zero) { SuspendThread(h); l.Add(h); } } threads = l.ToArray(); return "froze " + threads.Length + " threads"; }
  public static string Thaw() { foreach (var h in threads) ResumeThread(h); return "thawed"; }
  static IntPtr held = IntPtr.Zero;
  public static string Suspend() { held = OpenThread(2, false, Desk()); return "suspended " + SuspendThread(held); }
  public static string Resume() { return "resumed " + ResumeThread(held); }
  public static string Desktop() { return "" + SetForegroundWindow(FindWindow("Progman", null)); }
  // Starts a program the way Gel does, while a line that isn't its business is open and can be passed
  // on. Our end of that line closes: does the program let go of it, or keep it open?
  public static string Line(string file, string args, int keep) {
    using (var line = new System.IO.Pipes.AnonymousPipeServerStream(System.IO.Pipes.PipeDirection.In, System.IO.HandleInheritability.Inheritable)) {
      var i = new ProcessStartInfo("powershell.exe", "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \\"" + file + "\\" " + args);
      i.UseShellExecute = false; i.CreateNoWindow = true; i.RedirectStandardInput = true; i.RedirectStandardOutput = true;
      if (keep == 1) i.EnvironmentVariables["GEL_KEEP_PIPES"] = "1";
      var p = Process.Start(i); line.DisposeLocalCopyOfClientHandle();
      var end = System.Threading.Tasks.Task.Run(() => line.ReadByte());
      bool gone = end.Wait(20000), over = p.HasExited; if (!over) { p.Kill(); p.WaitForExit(); }
      return over ? "ended by itself (" + p.ExitCode + ")" : gone ? "let go" : "kept";
    }
  }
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
ps.on('exit', () => { if (!finished) { console.log('::error title=Clicks on real Windows::the pretend mouse stopped'); process.exit(1); } });
readline.createInterface({ input: ps.stdout }).on('line', l => { const f = answers.shift(); if (f) f(l); });
const native = (...a) => new Promise(r => { answers.push(r); if (a.length) ps.stdin.write(`${a.join('|')}\n`); });
let finished = false, at = [500, 400];
async function glide(to, steps = 8) { const from = at; for (let i = 1; i <= steps; i++) { await native('Move', Math.round(from[0] + (to[0] - from[0]) * i / steps), Math.round(from[1] + (to[1] - from[1]) * i / steps)); await sleep(15); } at = to; }

// ---------- Gel's pages ----------
// Connects again by itself when Gel replaces a page; undefined when a page doesn't answer in 5 s
async function page(re, wait = 60) {
  let ws = null, id = 0; const waiting = new Map();
  async function open(tries) {
    for (let i = 0; i < tries; i++) {
      try {
        const t = (await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(3000) })).json()).find(x => re.test(x.url));
        if (t) {
          const w = new WebSocket(t.webSocketDebuggerUrl); await new Promise((ok, no) => { w.onopen = ok; w.onerror = no; setTimeout(no, 3000); });
          w.onmessage = m => { const d = JSON.parse(m.data), f = waiting.get(d.id); if (f) { waiting.delete(d.id); f(d); } };
          w.onclose = () => { if (ws === w) ws = null; };
          ws = w; return true;
        }
      } catch (_) { /* not up yet */ }
      await sleep(500);
    }
    return false;
  }
  if (!(await open(wait * 2))) return null;
  return async code => {
    if (!ws && !(await open(10))) return undefined;
    return new Promise(done => {
      const n = ++id, mine = ws; const t = setTimeout(() => { waiting.delete(n); try { mine.close(); } catch (_) { /* gone */ } if (ws === mine) ws = null; done(undefined); }, 5000);
      waiting.set(n, d => { clearTimeout(t); done(d.result && d.result.result ? d.result.result.value : undefined); });
      try { mine.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true, awaitPromise: true } })); } catch (_) { /* times out */ }
    });
  };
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
async function start({ wallpaper, env = {}, args = [] }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const img = path.join(dataDir, 'clicks-check.png'); fs.writeFileSync(img, png(640, 360));
  keep('gel-runs.json', null); keep('gel-restarts.txt', null);
  keep('companion.json', { on: true, spot: 0.25, size: 300, random: false, walk: false, talk: false });
  keep('island.json', { on: true, taskbar: true, popups: { song: false, volume: false, gel: false }, notes: { on: false, off: [] } });
  keep('live.json', { on: wallpaper, config: { effect: 'stars', colors: ['FFFFFF'], glow: ['FF9EC4'], amount: 1, speed: 1, bg: '0E0A1E', pauseCovered: true, media: false, image: img } });
  gel = spawn(electron, [...args, `--remote-debugging-port=${PORT}`, path.join(__dirname, '..', '..'), '--gel-background', '--gel-watchdog'], { stdio: 'inherit', env: Object.assign({}, process.env, env) });
  yui = await page(/companion\.html/); isl = await page(/island\.html/);
  if (!yui || !isl) throw new Error('Yui or the island never opened');
  for (let i = 0; i < 40 && !(await yui('!!window.gelYui && gelYui.player.running')); i++) await sleep(250);
  await sleep(9000); // her hello, the wallpaper going behind the icons, the taskbar going
  await yui(COUNT); await isl(COUNT);
}
async function stop() { if (gel) { const g = gel; gel = null; try { g.kill(); } catch (_) { /* gone */ } await sleep(3500); } try { execFileSync('taskkill', ['/f', '/im', 'electron.exe'], { stdio: 'ignore' }); await sleep(1500); } catch (_) { /* none left */ } }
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
    const full = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.FormBorderStyle = 'None'; $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $f.TopMost = $false; $t = New-Object Windows.Forms.Timer; $t.Interval = 13000; $t.Add_Tick({ $f.Close() }); $t.Start(); $f.Add_Shown({ $f.Activate() }); [void]$f.ShowDialog()"], { stdio: 'ignore' });
    await new Promise(r => full.on('exit', r)); await sleep(9500);
    const went = fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').trim().split(/\r?\n/).slice(-12); expect(went.some(l => /hidden: a full-screen/.test(l)) && went.some(l => /island on screen .* back/.test(l)), `${label}: the island was out of the way of the full-screen window, and came back`);
    await reacts(`${label}: after a full-screen window`);
    const st = await yui('document.visibilityState'); const r1 = await clickYui({ move: false }); 
    expect(r1 >= 0, `${label}: after a full-screen window, a click without moving the mouse first (${r1} ms, page ${st}, style ${await native('Ex', 'Gel companion')}, under it ${await native('Under', ...f)})`);
    const r2 = await clickYui(); expect(r2 >= 0, `${label}: and coming back to her (${r2} ms)`);

    // Pressed on her and let go somewhere else, in one jump
    const g = await face(); await glide(g); await sleep(350); await native('Down', ...g); await sleep(40); await native('Move', ...AWAY); await sleep(30); await native('Up', ...AWAY); at = AWAY; await sleep(2600);
    const c = await both(); expect(c.yui >= 0 && c.island >= 0, `${label}: after a press let go of elsewhere (Yui ${c.yui} ms, island ${c.island} ms) ${await native('Input', 'Gel companion')}`);
    note(`log: ${fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').trim().split(/\r?\n/).slice(-5).join(' / ').slice(-600)}`);
  } finally { await stop(); }
}

// Does she really react: the click arrives, she does something, and the screen shows it
const RAF = '(new Promise(d => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 1000) requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => d(n), 1400); }))';
async function reacts(label) {
  try { await reactsNow(label); } catch (err) { expect(false, `${label}: nothing answers (${err.message.slice(0, 80)})`); }
}
async function reactsNow(label) {
  await yui(COUNT); await isl(COUNT);
  const w = await spotOf(yui, 'JSON.stringify([screenX, screenY, innerWidth, innerHeight].map(v => Math.round(v * devicePixelRatio)))');
  const seen = JSON.parse(await yui('JSON.stringify([document.visibilityState, gelYui.actor.name, gelYui.actor.frame])'));
  const raf = await yui(RAF), rafIsland = await isl(RAF);
  const ms = await clickYui(); const names = []; let shown = 0; await native('Look', w[0], w[1] + 60, w[2], w[3] - 60);
  for (let i = 0; i < 8; i++) { await sleep(150); names.push(await yui('gelYui.actor.name')); shown = Math.max(shown, Number(await native('Look', w[0], w[1] + 60, w[2], w[3] - 60))); }
  const id = await clickIsland();
  note(`   pages: Yui ${await yui('performance.now() | 0')} ms old, island ${await isl('performance.now() | 0')} ms old`);
  const good = ms >= 0 && id >= 0 && shown > 40 && raf > 5 && rafIsland > 5;
  expect(good, `${label}: Yui ${ms} ms, reacted ${[...new Set(names)].join('/')}, ${shown} spots of the screen changed, ${raf} pictures a second (island ${rafIsland}), island ${id} ms, was ${seen.join(' ')}`);
  await sleep(2500);
}
const pids = async () => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'electron.exe') -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -match 'helper.ps1') } | ForEach-Object { @{ pid = $_.ProcessId; what = $(if ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { $_.Name }) } }) | ConvertTo-Json -Compress"], { encoding: 'utf8' }));
// Everything Gel starts that stays running has to let go of a line that came along by accident
async function lines() {
  note('== lines');
  const dir = path.join(process.env.RUNNER_TEMP || dataDir, 'gel-lines'); fs.mkdirSync(dir, { recursive: true });
  const helper = path.join(__dirname, '..', '..', 'desktop', 'helper.ps1');
  const G = require('../../desktop/guardian'), T = require('../../desktop/taskbar');
  fs.writeFileSync(path.join(dir, 'w.ps1'), G.WATCHDOG_SCRIPT); fs.writeFileSync(path.join(dir, 'g.ps1'), T.GUARD_SCRIPT);
  fs.writeFileSync(path.join(dir, G.WATCHDOG_TOKEN), 'abc'); fs.writeFileSync(path.join(dir, G.HEARTBEAT_FILE), '1'); fs.writeFileSync(path.join(dir, T.GUARD_TOKEN), `abc ${process.pid} 0`);
  const old = await native('Line', helper, '', 1); expect(old === 'kept', `without the fix, Gel's helper keeps Gel's line open: ${old}`);
  const now = await native('Line', helper, '', 0); expect(now === 'let go', `Gel's helper lets go of it: ${now}`);
  const dog = await native('Line', path.join(dir, 'w.ps1'), `-GelPid ${process.pid} -Token abc`, 0); expect(dog === 'let go', `Gel's watchdog lets go of it: ${dog}`);
  const bar = await native('Line', path.join(dir, 'g.ps1'), `-GelPid ${process.pid} -Token abc`, 0); expect(bar === 'let go', `the taskbar's watcher lets go of it: ${bar}`);
}
// Should a line be kept all the same (GEL_KEEP_PIPES: the way it used to be), Gel mends itself
async function mending() {
  for (let i = 1; i <= 2; i++) {
    await start({ wallpaper: true, env: { GEL_KEEP_PIPES: '1' } });
    try {
      note(`== mending ${i}`); const g = (await pids()).find(p => p.what === 'gpu-process'); process.kill(g.pid);
      for (let n = 0; n < 6; n++) { await glide([600 + n * 10, 400]); await sleep(4000); }
      await reacts(`the graphics process ended without Gel being told, 25 s later (${i})`);
      note(`log: ${fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').trim().split(/\r?\n/).filter(l => /graphics/.test(l)).slice(-5).join(' / ')}`);
    } finally { await stop(); }
  }
}
async function trouble() {
  await start({ wallpaper: true });
  try {
    note('== trouble'); await reacts('to begin with');
    let list = await pids(); note(JSON.stringify(list.map(p => p.what)));
    const gpu = () => list.find(p => p.what === 'gpu-process');
    process.kill(gpu().pid); await sleep(5000); await reacts('the graphics process stopped once, 5 s later'); await sleep(35000); await reacts('and 45 s later');
    list = await pids(); note(await native('Freeze', gpu().pid)); await sleep(6000); note(await native('Thaw')); await sleep(3000); await reacts('the graphics process stood still for 6 s');
    list = await pids(); note(await native('Freeze', gpu().pid)); for (let i = 0; i < 25; i++) { await native('Move', 600 + i, 400); await sleep(1000); } try { note(await native('Thaw')); } catch (_) { /* replaced */ } await sleep(8000); await reacts('the graphics process stood still for 25 s');
    note(await native('Modes')); note(await native('Mode', 1280, 720)); await sleep(5000); at = [500, 400]; await reacts('another resolution'); note(await native('Mode', 1024, 768)); await sleep(5000); await reacts('and back');
    note(await native('Screens', 2)); await sleep(12000); await glide([400, 300]); note(await native('Screens', -1)); await sleep(4000); await reacts('the screens slept');
    for (const h of (await pids()).filter(p => p.what === 'powershell.exe')) { try { process.kill(h.pid); } catch (_) { /* gone */ } } await sleep(6000); await reacts("Gel's helpers stopped");
    try { execFileSync('taskkill', ['/f', '/im', 'explorer.exe']); } catch (_) { /* gone */ } await sleep(3000); spawn('explorer.exe', [], { detached: true, stdio: 'ignore' }).unref(); await sleep(15000); await reacts('Explorer started again');
    note(`log: ${fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').trim().split(/\r?\n/).slice(-14).join(' / ')}`);
  } finally { await stop(); }
}

// Looking closer (GEL_CLICKS_ONLY)
async function main(code) {
  try {
    const t = (await (await fetch('http://127.0.0.1:9447/json')).json())[0], w = new WebSocket(t.webSocketDebuggerUrl); await new Promise((ok, no) => { w.onopen = ok; w.onerror = no; });
    return await new Promise(done => { w.onmessage = m => { const d = JSON.parse(m.data); if (d.id === 1) { done(JSON.stringify(d.result.result.value || d.result.exceptionDetails || d.result)); w.close(); } }; w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(() => { const { BrowserWindow, app } = process.mainModule.require('electron'); const all = BrowserWindow.getAllWindows(); ${code} })()`, returnByValue: true } })); setTimeout(() => done('no answer'), 5000); });
  } catch (err) { return err.message; }
}
async function sleepy() {
  for (const args of [[], ['--disable-features=CalculateNativeWinOcclusion']]) {
    await start({ wallpaper: true, args: ['--inspect=9447', ...args] });
    const how = async t => { const f = await face(); await glide(AWAY); await glide(f); await sleep(400); note(`   ${t}: under her ${await native('Under', ...f)} | ${await yui('document.visibilityState')} | ${await main("return all.map(w => [w.getTitle(), w.isVisible(), w.webContents.isFocused(), w.webContents.getBackgroundThrottling()].join(' '))")}`); };
    try {
      note(`== sleep, ${args.join(' ') || 'as it is'}`);
      await reacts('before'); await how('before');
      note(await native('Screens', 2)); await sleep(12000); await glide([400, 300]); note(await native('Screens', -1)); await sleep(4000); await reacts('after the screens slept'); await how('after');
      note(await main("for (const w of all) if (/companion|island/.test(w.getTitle())) { w.hide(); w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); } return 'hidden and shown'")); await sleep(1000); await reacts('hidden and shown'); await how('hidden and shown');
      note(await main("for (const w of all) if (/companion|island/.test(w.getTitle())) { w.webContents.setBackgroundThrottling(true); w.hide(); w.showInactive(); w.webContents.setBackgroundThrottling(false); w.setAlwaysOnTop(true, 'screen-saver'); } return 'throttling on, hidden, shown, off'")); await sleep(1000); await reacts('with throttling on between'); await how('throttling');
    } finally { await stop(); }
  }
}
async function explorer() {
  for (const [wallpaper, ...args] of [[false, '--disable-features=CalculateNativeWinOcclusion'], [true, '--disable-features=CalculateNativeWinOcclusion']]) {
    await start({ wallpaper, args });
    try {
      gel.on('exit', c => note(`   Gel ended: ${c}`));
      try { execFileSync('taskkill', ['/f', '/im', 'explorer.exe']); } catch (_) { /* gone */ } await sleep(3000); spawn('explorer.exe', [], { detached: true, stdio: 'ignore' }).unref(); await sleep(15000); await reacts(`Explorer started again, wallpaper ${wallpaper}`);
      note(`log: ${fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').trim().split(/\r?\n/).slice(-9).join(' / ')}`);
    } catch (err) { note(err.message); } finally { await stop(); }
  }
}

(async () => {
  answers.push(() => {}); // 'ready'
  await sleep(4000);
  try {
    const only = process.env.GEL_CLICKS_ONLY || '';
    for (const [name, part] of Object.entries({ lines, round: () => round('everything on', true, false), trouble, mending, sleepy, explorer })) if (only ? only.split(',').includes(name) : !['sleepy', 'explorer'].includes(name)) await part();
  } catch (err) { problems.push(err.stack || err.message); note(err.stack || err.message); } finally {
    await stop();
    // Ended with End task, so to speak: that must not count as a crash for the next check's Gel
    files['gel-runs.json'] = null; files['gel-restarts.txt'] = null;
    for (const [n, b] of Object.entries(files)) { const f = path.join(dataDir, n); try { if (b) fs.writeFileSync(f, b); else fs.unlinkSync(f); } catch (_) { /* tidy-up only */ } }
    finished = true; try { ps.kill(); } catch (_) { /* gone */ }
  }
  console.log(`::${problems.length ? 'error' : 'notice'} title=Clicks on real Windows::${JSON.stringify({ ok: !problems.length, problems }).replace(/%/g, '%25').slice(0, 4000)}`);
  setTimeout(() => process.exit(problems.length ? 1 : 0), 300);
})();
