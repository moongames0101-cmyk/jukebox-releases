// Runs on the Windows build machine: Yui with real Windows and a real mouse. Gel starts in the
// background with her on. She has to sit on the taskbar's top edge, let clicks beside her through,
// notice a pat, let herself be dragged and dropped, and cost next to nothing sitting still.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const electron = require('electron');

const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const file = path.join(dataDir, 'companion.json');
const PORT = 9444;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const HELP = `
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GelMouse {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSEINPUT mi; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x; public int y; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  static GelMouse() { SetProcessDPIAware(); }
  static void Send(uint flags, int x, int y) {
    var i = new INPUT[1]; i[0].type = 0;
    i[0].mi.dx = x * 65535 / (GetSystemMetrics(0) - 1); i[0].mi.dy = y * 65535 / (GetSystemMetrics(1) - 1); i[0].mi.dwFlags = flags | 0x8000;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Move(int x, int y) { Send(0x0001, x, y); }
  public static void Down(int x, int y) { Send(0x0002, x, y); }
  public static void Up(int x, int y) { Send(0x0004, x, y); }
  public static uint Owner(int x, int y) { POINT p; p.x = x; p.y = y; uint pid; GetWindowThreadProcessId(WindowFromPoint(p), out pid); return pid; }
}
'@
`;
const ps = lines => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', HELP + lines.join('\n')], { timeout: 60000, windowsHide: true, maxBuffer: 1 << 26 }).toString().trim();
const glide = (from, to, steps = 10) => Array.from({ length: steps }, (_, i) => `[GelMouse]::Move(${Math.round(from[0] + (to[0] - from[0]) * (i + 1) / steps)}, ${Math.round(from[1] + (to[1] - from[1]) * (i + 1) / steps)}); Start-Sleep -Milliseconds 30`);

// Talking to her page (Gel is started with its debugging port open, for this check only)
async function page() {
  for (let i = 0; i < 80; i++) {
    try {
      const t = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(x => /companion\.html/.test(x.url));
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
        let id = 0; const waiting = new Map();
        ws.onmessage = m => { const d = JSON.parse(m.data); const w = waiting.get(d.id); if (w) { waiting.delete(d.id); w(d); } };
        return code => new Promise(done => { const n = ++id; waiting.set(n, d => done(d.result && d.result.result ? d.result.result.value : undefined)); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true, awaitPromise: true } })); });
      }
    } catch (_) { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('her window never opened');
}

(async () => {
  const problems = [], notes = [];
  const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ on: true, spot: 0.3, size: 300, random: false, walk: false }));
  try { fs.unlinkSync(path.join(dataDir, 'gel-runs.json')); } catch (_) { /* none */ }
  const gel = spawn(electron, [`--remote-debugging-port=${PORT}`, path.join(__dirname, '..', '..'), '--gel-background'], { stdio: 'inherit' });
  const expect = (ok, what) => { notes.push(`${ok ? 'ok' : 'NOT OK'}: ${what}`); if (!ok) problems.push(what); };
  try {
    const js = await page();
    for (let i = 0; i < 40 && !(await js('!!window.gelYui && gelYui.player.running')); i++) await sleep(250);
    const where = async () => JSON.parse(await js(`JSON.stringify({ x: screenX, y: screenY, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, floor: screen.availTop + screen.availHeight, screenW: screen.width, screenH: screen.height, name: gelYui.actor.name, frame: gelYui.actor.frame, face: gelYui.player.face(), seen: document.visibilityState, bubble: document.getElementById('bubble').textContent })`));
    await sleep(7000); // her hello
    const a = await where(); notes.push(JSON.stringify(a));
    expect(a.seen === 'visible' && a.frame > 1, 'she is showing');
    expect(Math.abs(a.y + a.h - a.floor) <= 1, `she sits on the taskbar's top edge (${a.y + a.h}, the edge is at ${a.floor})`);
    expect(a.floor < a.screenH, 'this machine has a taskbar to sit on');
    const px = (x, y) => [Math.round(x * a.dpr), Math.round(y * a.dpr)];
    const top = a.y + a.h - Math.round(await js('document.getElementById("yui").offsetHeight'));
    const face = px(a.x + a.face.x, top + a.face.y), beside = px(a.x + 14, top + 60), belly = px(a.x + a.face.x, top + a.face.y + 90);

    // What's under the pointer: beside her it's whatever is behind, on her it's her
    const pid = gel.pid;
    const at = (from, to) => { ps(glide(from, to)); return Number(ps([`[GelMouse]::Owner(${to[0]}, ${to[1]})`]).split(/\s+/).pop()); };
    const far = [Math.round(a.screenW * a.dpr * 0.8), Math.round(a.screenH * a.dpr * 0.3)];
    expect(at(far, beside) !== pid, 'a click beside her goes to what is behind her');
    expect(at(beside, face) === pid, 'a click on her is hers');
    ps([`[GelMouse]::Down(${face[0]}, ${face[1]}); Start-Sleep -Milliseconds 60; [GelMouse]::Up(${face[0]}, ${face[1]})`]);
    const names = []; for (let i = 0; i < 12; i++) { names.push(await js('gelYui.actor.name')); await sleep(80); }
    expect(names.includes('pat'), `a click on her head is a pat (${[...new Set(names)].join(', ')})`);
    await sleep(500);
    // A picture of her on a real Windows desktop, in the log
    const shot = path.join(process.env.RUNNER_TEMP || dataDir, 'yui.jpg');
    try {
      ps(['Add-Type -AssemblyName System.Drawing', `$b = New-Object Drawing.Bitmap ${Math.round((a.w + 120) * a.dpr)}, ${Math.round((a.h + 60) * a.dpr)}; $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(${Math.round((a.x - 60) * a.dpr)}, ${Math.round(a.y * a.dpr)}, 0, 0, $b.Size)`, `$e = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }; $p = New-Object Drawing.Imaging.EncoderParameters 1; $p.Param[0] = New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality), ([long]72); $b.Save('${shot}', $e, $p)`]);
      const b64 = fs.readFileSync(shot).toString('base64'); for (let i = 0; i < b64.length; i += 3000) console.log(`YUISHOT ${b64.slice(i, i + 3000)}`);
    } catch (err) { notes.push(`no picture: ${err.message.slice(0, 200)}`); }
    await sleep(3000);

    // Pick her up, carry her to the right and let go
    const to = [Math.min(belly[0] + Math.round(330 * a.dpr), Math.round(a.screenW * a.dpr) - 40), belly[1] - Math.round(150 * a.dpr)];
    ps(glide(far, belly)); await sleep(300);
    ps([`[GelMouse]::Down(${belly[0]}, ${belly[1]}); Start-Sleep -Milliseconds 80`, ...glide(belly, to, 16), 'Start-Sleep -Milliseconds 300']);
    const up = await where();
    expect(up.name === 'held' && up.x - a.x > 200 && a.y - up.y > 80, `she's carried with the mouse (${up.name}, moved ${up.x - a.x}, ${up.y - a.y})`);
    ps([`[GelMouse]::Up(${to[0]}, ${to[1]})`]); await sleep(2500);
    const down = await where();
    expect(Math.abs(down.y + down.h - down.floor) <= 1 && Math.abs(down.x - up.x) < 60, `let go, she drops back onto the taskbar (${down.x}, ${down.y + down.h})`);
    expect(Math.abs(JSON.parse(fs.readFileSync(file, 'utf8')).spot - 0.3) > 0.05, 'and that is where she lives now');
    ps(glide(to, far));

    // Sitting still for 20 seconds: how much of a processor core all of Gel uses, and her own memory
    await sleep(4000);
    const use = () => JSON.parse(ps(["$p = Get-Process electron -ErrorAction SilentlyContinue; @{ cpu = ($p | Measure-Object CPU -Sum).Sum; mem = [math]::Round(($p | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB) } | ConvertTo-Json -Compress"]));
    const frames = async () => Number(await js('window.__n || 0'));
    await js('(() => { const c = CanvasRenderingContext2D.prototype, d = c.drawImage; window.__n = 0; c.drawImage = function (...x) { window.__n++; return d.apply(this, x); }; })()');
    const u0 = use(), t0 = Date.now(), n0 = await frames(); await sleep(20000); const n1 = await frames(), u1 = use(), secs = (Date.now() - t0) / 1000;
    const cpu = Math.round((u1.cpu - u0.cpu) / secs * 1000) / 10;
    expect(cpu < 40, `sitting still, all of Gel uses ${cpu}% of one core, ${u1.mem} MB, ${((n1 - n0) / secs).toFixed(1)} new pictures a second`);
  } catch (err) { problems.push(err.message); } finally {
    try { gel.kill(); } catch (_) { /* gone */ }
    try { if (before) fs.writeFileSync(file, before); else fs.unlinkSync(file); } catch (_) { /* tidy-up only */ }
    // Ending Gel here isn't a crash: the checks after this one mustn't start in safe mode
    await sleep(1500);
    try { fs.unlinkSync(path.join(dataDir, 'gel-runs.json')); } catch (_) { /* none */ }
  }
  console.log(notes.join('\n'));
  console.log(`::${problems.length ? 'error' : 'notice'} title=Yui on real Windows::${JSON.stringify({ ok: !problems.length, problems, notes }).replace(/%/g, '%25').replace(/\n/g, '%0A').slice(0, 6000)}`);
  setTimeout(() => process.exit(problems.length ? 1 : 0), 300);
})();
