// How much CPU and memory Gel uses on the Windows build machine, set up the way a person who uses
// everything would have it: the island as the taskbar with notifications and pop-ups, and the
// animated wallpaper with a moving scene (the black hole) and the now-playing card, while a song
// plays (a pretend one, through Windows' media controls) and then while nothing plays.
//
// It reports each of Gel's processes (which window a page belongs to comes from Gel itself, see
// GEL_METRICS_OUT in main.js), the helpers and watchers, and totals. It only reports; it never fails
// the build. The build machine has no graphics card, so drawing costs CPU there that a real PC
// spends on its graphics card: compare runs with each other, not with a real PC.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');
const { solidPng } = require('../../desktop/selftest');

const tmp = process.env.RUNNER_TEMP || os.tmpdir();
const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const metricsOut = path.join(tmp, 'gel-metrics.jsonl');
const WARM_S = Number(process.env.GEL_MEASURE_WARM || 45);
const PLAY_S = Number(process.env.GEL_MEASURE_PLAY || 120);
const IDLE_S = Number(process.env.GEL_MEASURE_IDLE || 90);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lines = [];
const say = l => { lines.push(l); console.log(l); };

function snapshot() {
  const script = "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('electron.exe','powershell.exe','conhost.exe','csc.exe','dwm.exe') } | ForEach-Object { [pscustomobject]@{ id = $_.ProcessId; parent = $_.ParentProcessId; name = $_.Name; cmd = [string]$_.CommandLine; k = [double]$_.KernelModeTime; u = [double]$_.UserModeTime; ws = [double]$_.WorkingSetSize; priv = [double]$_.PrivatePageCount } } | ConvertTo-Json -Compress";
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  const list = JSON.parse(out || '[]');
  return { t: Date.now(), list: Array.isArray(list) ? list : [list] };
}

// What's really on the screen: how many new pictures it shows a second, around the middle
// (the moving scene) and at the right (the card), and one photo of it all. A page can draw frames
// that never reach the screen, and then its measurements mean nothing.
function watchScreen(photo) {
  const script = `
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices; using System.Diagnostics;
public static class GelLook {
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int x, y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  // Which window is there (something of the build machine's own may be in the way)
  public static string Who(int x, int y) {
    IntPtr h = GetAncestor(WindowFromPoint(new PT { x = x, y = y }), 2);
    var c = new System.Text.StringBuilder(128); var t = new System.Text.StringBuilder(128); GetClassName(h, c, 128); GetWindowText(h, t, 128);
    return c + " '" + t + "'";
  }
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, int op);
  // Looks at a small part of the screen as often as Windows allows, and counts the times it had changed
  public static string Count(int x, int y, int w, int h, int ms) {
    using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) using (var g = Graphics.FromImage(bmp)) {
      IntPtr screen = GetDC(IntPtr.Zero);
      var last = new byte[w * h * 4]; var now = new byte[w * h * 4];
      int looks = 0, changes = 0; var t = Stopwatch.StartNew();
      while (t.ElapsedMilliseconds < ms) {
        IntPtr dc = g.GetHdc(); BitBlt(dc, 0, 0, w, h, screen, x, y, 0x00CC0020); g.ReleaseHdc(dc);
        var d = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        Marshal.Copy(d.Scan0, now, 0, now.Length); bmp.UnlockBits(d);
        bool same = true; for (int i = 0; i < now.Length; i++) if (now[i] != last[i]) { same = false; break; }
        if (!same && looks > 0) changes++;
        looks++; var tmp = last; last = now; now = tmp;
      }
      ReleaseDC(IntPtr.Zero, screen);
      double s = t.Elapsed.TotalSeconds;
      return (changes / s).ToString("0.0") + " a second (" + (looks / s).ToString("0") + " looks a second)";
    }
  }
}
'@
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(0, 0, 0, 0, $bmp.Size)
$bmp.Save('${photo.replace(/'/g, "''")}')
$x = [int]($b.Width * 0.3); $y = [int]($b.Height * 0.4)
$who = [GelLook]::Who($x + 100, $y + 80) + ' in the middle, ' + [GelLook]::Who($b.Width - 200, [int]($b.Height * 0.5)) + ' at the right'
$colours = (0..4 | ForEach-Object { $bmp.GetPixel($x + 50 * $_, $y + 75).Name }) -join ' '
$right = [GelLook]::Count([int]($b.Width - 330), [int]($b.Height * 0.45), 300, 160, 4000)
$mid = [GelLook]::Count($x, $y, 300, 160, 4000)
"new pictures of the scene: $mid; of the card: $right; there: $who; colours $colours"`;
  try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 60000 }).trim(); } catch (err) { return `could not look (${err.message.split('\n')[0]})`; }
}

function lastMetrics() {
  try {
    const ls = fs.readFileSync(metricsOut, 'utf8').trim().split(/\r?\n/);
    return JSON.parse(ls[ls.length - 1]);
  } catch (_) { return null; }
}

// Which of Gel's processes is what
function roleOf(p, gelPid, m, mine) {
  if (p.name === 'electron.exe') {
    if (p.id === gelPid) return 'Gel (main)';
    const type = (/--type=([a-z-]+)/.exec(p.cmd) || [])[1] || '';
    if (type === 'renderer') {
      const w = m && m.wins.filter(x => x.pid === p.id);
      if (w && w.length) return `page: ${[...new Set(w.map(x => x.title || x.url))].join(' + ')}`;
      return 'page (no window)';
    }
    if (type === 'gpu-process') return 'graphics';
    if (type === 'utility') return `utility ${(/--utility-sub-type=([\w.]+)/.exec(p.cmd) || [])[1] || ''}`.trim();
    return type || 'electron';
  }
  if (p.name === 'powershell.exe') {
    if (/helper\.ps1/i.test(p.cmd)) {
      const h = m && m.helpers;
      if (h && h.quick && h.quick.pid === p.id) return 'helper (quick)';
      if (h && h.slow && h.slow.pid === p.id) return 'helper (slow)';
      return 'helper';
    }
    if (/gel-watchdog/i.test(p.cmd)) return 'watchdog';
    if (/taskbar-guard/i.test(p.cmd)) return 'taskbar watcher';
    return 'powershell (Gel)';
  }
  if (p.name === 'conhost.exe') return 'console host';
  return p.name;
}

// Gel's processes: the Electron tree under Gel, and PowerShells that run Gel's scripts (and their consoles)
function gelProcesses(snap, gelPid) {
  const byId = new Map(snap.list.map(p => [p.id, p]));
  const inTree = p => { for (let q = p, i = 0; q && i < 20; q = byId.get(q.parent), i++) if (q.id === gelPid) return true; return false; };
  const ours = snap.list.filter(p => {
    if (p.name === 'electron.exe') return inTree(p);
    if (p.name === 'powershell.exe') return /helper\.ps1|gel-watchdog|taskbar-guard/i.test(p.cmd);
    return false;
  });
  const ids = new Set(ours.map(p => p.id));
  for (const p of snap.list) if ((p.name === 'conhost.exe' || p.name === 'csc.exe') && ids.has(p.parent)) ours.push(p);
  return ours;
}

function measure(label, a, b, gelPid, m) {
  const secs = (b.t - a.t) / 1000;
  const before = new Map(gelProcesses(a, gelPid).map(p => [p.id, p]));
  const rows = [];
  for (const p of gelProcesses(b, gelPid)) {
    const q = before.get(p.id);
    const cpu = q ? ((p.k + p.u) - (q.k + q.u)) / 1e7 / secs * 100 : null; // % of one CPU core
    rows.push({ role: roleOf(p, gelPid, m), id: p.id, cpu, ws: p.ws / 1048576, priv: p.priv / 1048576 });
  }
  rows.sort((x, y) => (y.cpu || 0) - (x.cpu || 0));
  const tot = rows.reduce((t, r) => ({ cpu: t.cpu + (r.cpu || 0), ws: t.ws + r.ws, priv: t.priv + r.priv }), { cpu: 0, ws: 0, priv: 0 });
  say(`\n${label} (${secs.toFixed(0)} s): total CPU ${tot.cpu.toFixed(1)}% of one core, memory ${tot.ws.toFixed(0)} MB in use (${tot.priv.toFixed(0)} MB private)`);
  say('| part | CPU % of a core | memory MB | private MB |');
  say('|---|---|---|---|');
  for (const r of rows) say(`| ${r.role} | ${r.cpu == null ? 'new' : r.cpu.toFixed(2)} | ${r.ws.toFixed(0)} | ${r.priv.toFixed(0)} |`);
  // Windows' own drawing of the desktop, which Gel's frames cause some of (not in the total)
  const dwm = sum => sum.list.filter(p => p.name === 'dwm.exe').reduce((t, p) => t + p.k + p.u, 0);
  say(`Windows' own drawing (dwm): ${((dwm(b) - dwm(a)) / 1e7 / secs * 100).toFixed(2)}% of a core`);
  return { label, tot, rows };
}

(async () => {
  fs.mkdirSync(dataDir, { recursive: true });
  const keep = {};
  for (const f of ['island.json', 'live.json', 'startup.json']) { const p = path.join(dataDir, f); keep[f] = fs.existsSync(p) ? fs.readFileSync(p) : null; }
  for (const f of ['gel-runs.json', 'gel-restarts.txt']) { try { fs.unlinkSync(path.join(dataDir, f)); } catch (_) { /* none */ } }
  try { fs.unlinkSync(metricsOut); } catch (_) { /* first run */ }
  const pic = path.join(dataDir, 'gel-measure.png');
  fs.writeFileSync(pic, solidPng(1920, 1080, [11, 8, 18]));
  fs.writeFileSync(path.join(dataDir, 'island.json'), JSON.stringify({ on: true, taskbar: true, notes: { on: true, off: [] }, popups: { song: true, volume: true, gel: true }, motion: 'calm' }));
  fs.writeFileSync(path.join(dataDir, 'live.json'), JSON.stringify({
    on: true,
    config: Object.assign({
      image: pic, effect: 'none', colors: ['FFB347'], glow: ['FFB347', 'FF5A1F', 'FF8733'], amount: 1, speed: 1.5, drift: true,
      clock: true, clockInk: 'FFF3E6', clockGlow: 'FFB347', bg: '0B0812', pauseCovered: true, media: true, mediaScreen: 'all',
      scene: 'blackhole', palette: ['0B0812', '030205', 'FFB347', 'FF5A1F', 'FFF3E6'], emblem: 'planet',
      // GEL_MEASURE_LIVE changes some of it, to see what each part costs
    }, process.env.GEL_MEASURE_LIVE ? JSON.parse(process.env.GEL_MEASURE_LIVE) : {}),
  }));
  fs.writeFileSync(path.join(dataDir, 'startup.json'), JSON.stringify({ live: true }));

  // A pretend song, playing for as long as the measuring takes
  const cover = path.join(tmp, 'gel-measure-cover.png');
  fs.writeFileSync(cover, solidPng(300, 300, [255, 95, 162]));
  const song = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    "$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
    '$null = [Windows.Media.Playback.MediaPlayer, Windows.Media, ContentType = WindowsRuntime]',
    '$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]',
    '$null = [Windows.Storage.Streams.RandomAccessStreamReference, Windows.Storage.Streams, ContentType = WindowsRuntime]',
    '$p = New-Object Windows.Media.Playback.MediaPlayer',
    '$p.CommandManager.IsEnabled = $false',
    '$smtc = $p.SystemMediaTransportControls',
    '$smtc.IsEnabled = $true; $smtc.IsPlayEnabled = $true; $smtc.IsPauseEnabled = $true; $smtc.IsNextEnabled = $true',
    "$smtc.PlaybackStatus = 'Playing'",
    '$u = $smtc.DisplayUpdater',
    "$u.Type = 'Music'",
    "$u.MusicProperties.Title = 'Gel measure song'",
    "$u.MusicProperties.Artist = 'Gel'",
    `$t = $asTask.MakeGenericMethod([Windows.Storage.StorageFile]).Invoke($null, @([Windows.Storage.StorageFile]::GetFileFromPathAsync('${cover.replace(/'/g, "''")}')))`,
    '$null = $t.Wait(5000)',
    '$u.Thumbnail = [Windows.Storage.Streams.RandomAccessStreamReference]::CreateFromFile($t.Result)',
    '$u.Update()',
    "'ready'",
    // Somebody is there: Gel's wallpaper stands still after 5 minutes without a hand on the mouse
    "Add-Type -Name M -Namespace Gel -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(uint f, int x, int y, uint d, System.IntPtr e);'",
    'for ($i = 0; $i -lt 60; $i++) { [Gel.M]::mouse_event(1, 1 - 2 * ($i % 2), 0, 0, [IntPtr]::Zero); Start-Sleep -Seconds 15 }',
  ].join('\n');
  const player = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', song], { windowsHide: true, stdio: 'ignore' });

  // The desktop showing, as when someone looks at their wallpaper (the build machine may have windows open)
  try { execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject Shell.Application).MinimizeAll()'], { windowsHide: true, timeout: 30000 }); } catch (_) { /* carry on */ }
  const label = process.env.GEL_MEASURE_LABEL ? ` [${process.env.GEL_MEASURE_LABEL}]` : '';
  const gel = spawn(electron, [path.join(__dirname, '..', '..'), '--gel-background', '--gel-watchdog'], {
    env: Object.assign({}, process.env, { GEL_METRICS_OUT: metricsOut }), stdio: 'ignore',
  });
  const results = [];
  try {
    await sleep(WARM_S * 1000);
    const m0 = lastMetrics();
    if (!m0) throw new Error('Gel never wrote its measurements');
    const state = m => m.wins.map(w => `${w.title || w.url} (${w.pid}${w.visible ? '' : ', hidden'}${w.live ? `, ${w.live.paused ? 'paused' : 'running'}, scene ${w.live.scene ? 'moving' : 'still'}${w.live.frames ? `, frames ${JSON.stringify(w.live.frames)}` : ''}${w.live.raf != null ? `, ${w.live.raf} frames drawn in 1 s (${w.live.seen})` : ''}` : ''})`).join(', ');
    say(`Gel's windows: ${state(m0)}`);
    let a = snapshot();
    await sleep(PLAY_S * 1000);
    let b = snapshot();
    const m1 = lastMetrics();
    say(`Gel's windows now: ${state(m1)}`);
    results.push(measure(`While a song plays${label}`, a, b, gel.pid, m1));
    say(`helper requests so far: quick ${JSON.stringify(m1.helpers.quick.counts)}; slow ${JSON.stringify(m1.helpers.slow.counts)}`);
    say(`On the screen${label}: ${watchScreen(path.join(tmp, `gel-screen-${(process.env.GEL_MEASURE_LABEL || 'main').replace(/[^a-z0-9]+/gi, '-')}.png`))}`);
    if (!IDLE_S) throw new Error('done');
    try { player.kill(); } catch (_) { /* gone */ }
    await sleep(10000);
    a = snapshot();
    await sleep(IDLE_S * 1000);
    b = snapshot();
    const m2 = lastMetrics();
    results.push(measure(`With nothing playing${label}`, a, b, gel.pid, m2));
    say(`helper requests so far: quick ${JSON.stringify(m2.helpers.quick.counts)}; slow ${JSON.stringify(m2.helpers.slow.counts)}`);
    // Electron's own view of its processes, for comparison
    const em = m2.metrics.reduce((t, x) => ({ cpu: t.cpu + x.cpu, ws: t.ws + x.ws / 1024, priv: t.priv + x.priv / 1024 }), { cpu: 0, ws: 0, priv: 0 });
    say(`Electron's own count: CPU ${em.cpu.toFixed(1)}%, memory ${em.ws.toFixed(0)} MB (${em.priv.toFixed(0)} MB private)`);
  } catch (err) {
    if (err.message !== 'done') say(`could not measure: ${err.message}`);
  } finally {
    // What Gel said about its helpers and watchers while it ran
    try {
      const said = fs.readFileSync(path.join(dataDir, 'gel.log'), 'utf8').split(/\r?\n/).slice(-400)
        .filter(l => /tidied|watchdog gives|taskbar watcher|helper \(|news from Windows|watching the volume/.test(l)).slice(-12);
      if (said.length) say(`Gel said: ${said.map(l => l.slice(20, 200)).join(' / ')}`);
    } catch (_) { /* no log */ }
    try { gel.kill(); } catch (_) { /* gone */ }
    try { player.kill(); } catch (_) { /* gone */ }
    await sleep(3000);
    for (const [f, v] of Object.entries(keep)) { const p = path.join(dataDir, f); try { if (v) fs.writeFileSync(p, v); else fs.unlinkSync(p); } catch (_) { /* tidy-up only */ } }
    for (const f of ['gel-runs.json', 'gel-restarts.txt', 'gel-watchdog.on', 'gel-measure.png']) { try { fs.unlinkSync(path.join(dataDir, f)); } catch (_) { /* none */ } }
  }
  for (const r of results) console.log(`::notice title=${r.label}::CPU ${r.tot.cpu.toFixed(1)}% of a core, memory ${r.tot.ws.toFixed(0)} MB (${r.tot.priv.toFixed(0)} MB private)`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Gel's CPU and memory\n${lines.join('\n')}\n`);
  fs.appendFileSync(path.join(tmp, 'gel-measure.json'), JSON.stringify(results) + '\n');
  process.exit(0);
})();
