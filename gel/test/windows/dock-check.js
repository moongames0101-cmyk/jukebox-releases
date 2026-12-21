// The island as a full taskbar, on the Windows build machine, with Windows itself:
//   - an app that flashes for you (as the taskbar would turn it orange) is marked as wanting
//     attention, and stops being marked once it has been used
//   - "Close window" closes an app window, and refuses anything that isn't one of the dock's windows
//   - the Tray button brings Windows' taskbar up over your windows, and Gel hides it again after
// (Window previews have their own check: previews-check.js.)
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createHelper } = require('../../desktop/helper');
const { createTaskbar, parseWindows } = require('../../desktop/taskbar');

const tmp = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'gel-dock-'));
const signal = path.join(tmp, 'flash-now');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = [];
const notes = [];
const note = line => { notes.push(line); console.log(line); };

const FORMS = String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class GelFlash {
  [StructLayout(LayoutKind.Sequential)] public struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO f);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static long Front() { return GetForegroundWindow().ToInt64(); }
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
  // Click-through and never taking focus, the way overlays are
  public static void Overlay(IntPtr h) { SetWindowLong(h, -20, GetWindowLong(h, -20) | 0x20 | 0x08000000); }
  public static bool Go(IntPtr h) { var f = new FLASHWINFO(); f.cbSize = (uint)Marshal.SizeOf(f); f.hwnd = h; f.dwFlags = 15; f.uCount = 0; f.dwTimeout = 0; return FlashWindowEx(ref f); }
}
'@
$signal = '${signal.replace(/'/g, "''")}'
$a = New-Object System.Windows.Forms.Form; $a.Text = 'Gel dock check A'; $a.Width = 420; $a.Height = 300; $a.StartPosition = 'Manual'; $a.Left = 80; $a.Top = 80; $a.BackColor = 'SteelBlue'
$b = New-Object System.Windows.Forms.Form; $b.Text = 'Gel dock check B'; $b.Width = 420; $b.Height = 300; $b.StartPosition = 'Manual'; $b.Left = 560; $b.Top = 80; $b.BackColor = 'Salmon'
$t = New-Object System.Windows.Forms.Timer; $t.Interval = 200
$flog = '${path.join(tmp, 'forms.log').replace(/'/g, "''")}'
$retitle = '${(signal + '-title').replace(/'/g, "''")}'
$t.Add_Tick({ if (Test-Path $retitle) { Remove-Item $retitle; $a.Text = 'Gel dock check A, renamed'; Add-Content $flog 'renamed' } })
$t.Add_Tick({ if (Test-Path $signal) { Remove-Item $signal; $ok = [GelFlash]::Go($a.Handle); Add-Content $flog ("flashed " + $a.Handle.ToInt64() + " " + $ok + " front " + [GelFlash]::Front()) } })
# What the covered check asks for, one word at a time
$ask = '${(signal + '-ask').replace(/'/g, "''")}'
$c = $null
$t.Add_Tick({ if (Test-Path $ask) {
  $word = ([string](Get-Content $ask -Raw)).Trim(); Remove-Item $ask
  if ($word -eq 'max') { $a.WindowState = 'Maximized' }
  if ($word -eq 'min') { $a.WindowState = 'Minimized' }
  if ($word -eq 'normal') { $a.WindowState = 'Normal' }
  if ($word -eq 'fill' -or $word -eq 'overlay') {
    $script:c = New-Object System.Windows.Forms.Form; $c.Text = 'Gel dock check C'; $c.FormBorderStyle = 'None'; $c.StartPosition = 'Manual'; $c.ShowInTaskbar = $false
    $c.Bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $c.Show()
    if ($word -eq 'overlay') { [GelFlash]::Overlay($c.Handle) }
  }
  if ($word -eq 'gone' -and $c) { $c.Close(); $script:c = $null }
  Add-Content $flog $word
} })
$b.Add_Shown({ $a.Show(); $t.Start() })
$q = New-Object System.Windows.Forms.Timer; $q.Interval = 120000; $q.Add_Tick({ $b.Close() }); $q.Start()
[System.Windows.Forms.Application]::Run($b)
`;

async function windows(h) { return parseWindows(await h.call('windows', {}, { timeout: 20000 })); }
async function until(fn, ms) {
  const start = Date.now();
  let last;
  while (Date.now() - start < ms) {
    last = await fn();
    if (last) return { ok: true, value: last, after: Date.now() - start };
    await sleep(250);
  }
  return { ok: false, value: last, after: Date.now() - start };
}

(async () => {
  const h = createHelper({ dataDir: tmp });
  let forms = null;
  let before = null;
  try {
    // Gel starts listening for flashing apps the first time it lists windows, and asks for news
    await windows(h);
    const news = { 'windows-changed': 0, 'covered-maybe': 0, attention: 0 };
    for (const ev of Object.keys(news)) h.on(ev, () => { news[ev]++; });
    const watch = await h.call('watch');
    note(`watch: ${JSON.stringify(watch)}`);
    if (!watch || !watch.registered) problems.push("the helper couldn't listen for news from Windows");
    await sleep(1000);
    // Whatever the build machine has open goes out of the way first
    try { execFileSync('powershell.exe', ['-NoProfile', '-Command', '(New-Object -ComObject Shell.Application).MinimizeAll()'], { windowsHide: true, timeout: 30000 }); } catch (err) { note(`could not minimise the other windows: ${err.message}`); }
    await sleep(1000);
    const formsFile = path.join(tmp, 'forms.ps1');
    fs.writeFileSync(formsFile, FORMS);
    forms = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', formsFile], { stdio: 'ignore' });
    const both = await until(async () => {
      const w = await windows(h);
      const a = w.find(x => x.title === 'Gel dock check A');
      const b = w.find(x => x.title === 'Gel dock check B');
      return a && b ? { a, b } : null;
    }, 30000);
    if (!both.ok) throw new Error("the test windows didn't open");
    await sleep(500);
    note(`news after the windows opened: ${JSON.stringify(news)}`);
    if (!news['windows-changed']) problems.push('no news that windows opened');
    const A = both.value.a.hwnd;
    const B = both.value.b.hwnd;
    note(`test windows: A ${A} at ${JSON.stringify(both.value.a.at)}, B ${B}`);
    if (!both.value.a.at || !Number.isFinite(both.value.a.at.x)) problems.push(`no middle point for a window (${JSON.stringify(both.value.a)})`);

    // 1. Attention: nothing wants it just for opening, or for a new title; then B is in front and A flashes
    await h.call('focus', { hwnd: B });
    await sleep(2500);
    let w = await windows(h);
    if (w.some(x => (x.hwnd === A || x.hwnd === B) && x.attention)) problems.push('a window wanted attention just for opening');
    fs.writeFileSync(`${signal}-title`, '1');
    await sleep(1500);
    w = await windows(h);
    note(`after a new title: ${JSON.stringify(w.find(x => x.hwnd === A))}`);
    if (!w.some(x => x.hwnd === A && x.title === 'Gel dock check A, renamed')) problems.push("the test window's new title didn't show");
    if (w.some(x => x.hwnd === A && x.attention)) problems.push('a window wanted attention just for a new title');
    await h.call('focus', { hwnd: B });
    await sleep(500);
    fs.writeFileSync(signal, '1');
    let r = await until(async () => { const a = (await windows(h)).find(x => x.hwnd === A); return a && a.attention ? a : null; }, 10000);
    note(`attention: ${r.ok} after ${r.after}ms; news ${JSON.stringify(news)}`);
    if (!news.attention) problems.push('no news that an app wanted attention');
    if (!news['covered-maybe']) problems.push('no news when the window in front changed');
    note(`forms said: ${(() => { try { return fs.readFileSync(path.join(tmp, 'forms.log'), 'utf8').trim(); } catch (err) { return `nothing (${err.code})`; } })()}`);
    note(`shell hook: ${JSON.stringify(await h.call('hook-state'))}`);
    if (!r.ok) problems.push(`a flashing window wasn't marked as wanting attention (${JSON.stringify(r.value)})`);
    // Using it clears it, even after something else is in front again
    await h.call('focus', { hwnd: A });
    await sleep(700);
    await h.call('focus', { hwnd: B });
    await sleep(700);
    const after = (await windows(h)).find(x => x.hwnd === A);
    note(`after using it: ${JSON.stringify(after)}`);
    if (!after || after.attention) problems.push('a window still wanted attention after it had been used');
    const tb = createTaskbar({ helper: h, shell: {}, nativeImage: {}, spawn: () => ({ on() {} }), dataDir: tmp, loadOriginal: () => ({}), saveOriginal: () => {} });
    const seen = await tb.attention();
    note(`attention() now: ${JSON.stringify(seen)}`);

    // 1b. Which screens are covered, by a window in front or not (the wallpaper there rests)
    const ask = async word => {
      fs.writeFileSync(`${signal}-ask`, word);
      await until(async () => !fs.existsSync(`${signal}-ask`), 5000);
      await sleep(900);
      await h.call('focus', { hwnd: B });
      await sleep(500);
      const c = await h.call('covered');
      note(`covered, ${word}: ${JSON.stringify(c)}`);
      return Array.isArray(c.screens) ? c.screens.length : -1;
    };
    const clear = await ask('normal');
    if (clear !== 0) problems.push(`with two small windows, ${clear} screens were called covered`);
    const newsBefore = news['covered-maybe'];
    if (await ask('max') !== 1) problems.push("a maximised window behind another one wasn't seen covering its screen");
    if (news['covered-maybe'] === newsBefore) problems.push('no news when a window was maximised');
    if (await ask('min') !== 0) problems.push('a minimised window was seen covering its screen');
    if (await ask('normal') !== 0) problems.push('a window put back to normal size was still seen covering its screen');
    if (await ask('fill') !== 1) problems.push("a borderless window filling the screen wasn't seen covering it");
    if (await ask('gone') !== 0) problems.push('a closed window was still seen covering its screen');
    if (await ask('overlay') !== 0) problems.push('a click-through overlay was seen covering the screen');
    await ask('gone');

    // 2. Closing: never something that isn't one of the dock's windows
    const tray = Number(execFileSync('powershell.exe', ['-NoProfile', '-Command',
      "(Add-Type -MemberDefinition '[DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string n);' -Name GelFind -PassThru)::FindWindow('Shell_TrayWnd', $null).ToInt64()"], { encoding: 'utf8' }).trim());
    for (const hwnd of [1234567, tray].filter(Boolean)) {
      const res = await h.call('close-window', { hwnd });
      note(`close-window ${hwnd}: ${res}`);
      if (res !== false) problems.push(`Gel agreed to close a window that isn't an app window (${hwnd})`);
    }
    const closed = await h.call('close-window', { hwnd: A });
    r = await until(async () => !(await windows(h)).some(x => x.hwnd === A), 5000);
    note(`close-window A: ${closed}, gone ${r.ok} after ${r.after}ms`);
    if (closed !== true || !r.ok) problems.push("Close window didn't close an app window");
    if (!(await windows(h)).some(x => x.hwnd === B)) problems.push('closing one window closed another too');

    // 3. The Tray button: Windows' taskbar comes up, then goes again
    before = await h.call('taskbar-state', {}, { timeout: 60000 });
    note(`taskbar before: ${JSON.stringify(before)}`);
    if (before.bars) {
      let saved = {};
      const bar = createTaskbar({ helper: h, shell: {}, nativeImage: {}, spawn: () => ({ on() {} }), dataDir: tmp, loadOriginal: () => saved, saveOriginal: o => { saved = o; } });
      await bar.enable();
      const state = () => h.call('taskbar-state', {}, { timeout: 20000 });
      r = await until(async () => (await state()).visible === 0, 10000);
      if (!r.ok) problems.push("the taskbar didn't hide for the Tray check");
      await bar.tray();
      r = await until(async () => { const s = await state(); return s.visible > 0 ? s : null; }, 4000);
      note(`tray: taskbar up ${r.ok} after ${r.after}ms ${JSON.stringify(r.value)}`);
      if (!r.ok) problems.push("the Tray button didn't bring Windows' taskbar up");
      r = await until(async () => (await state()).visible === 0, 9000);
      note(`tray: hidden again ${r.ok} after ${r.after}ms`);
      if (!r.ok) problems.push("Windows' taskbar didn't go away again after the Tray button");
      await bar.disable();
    }
  } catch (err) {
    problems.push(`the check itself failed: ${err.message}`);
  } finally {
    if (before && before.bars) { try { await h.call('taskbar-hide', { hide: false, autohide: before.autohide }, { timeout: 60000 }); } catch (_) { /* nothing more to do */ } }
    if (forms) { try { forms.kill(); } catch (_) { /* gone */ } }
    h.stop();
  }
  const summary = JSON.stringify({ ok: !problems.length, problems, notes });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Island dock: attention, closing, tray::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(problems.length ? 1 : 0);
})();
