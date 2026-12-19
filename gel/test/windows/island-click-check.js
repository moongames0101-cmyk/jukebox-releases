// Runs on the Windows build machine: the island's music buttons must work with a real mouse.
// A pretend song plays, Gel starts with the island on, and a pretend mouse (Windows SendInput)
// hovers over the island, waits for it to open, and clicks Next and Play/pause. Gel notes what
// its page heard and what reached Windows' media controls.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const tmp = process.env.RUNNER_TEMP || os.tmpdir();
const out = path.join(tmp, 'gel-island-check.txt');
const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const islandPath = path.join(dataDir, 'island.json');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- A pretend song that says Next works ----------
function pretendSong() {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$null = [Windows.Media.Playback.MediaPlayer, Windows.Media, ContentType = WindowsRuntime]',
    '$p = New-Object Windows.Media.Playback.MediaPlayer',
    '$p.CommandManager.IsEnabled = $false',
    '$smtc = $p.SystemMediaTransportControls',
    '$smtc.IsEnabled = $true; $smtc.IsPlayEnabled = $true; $smtc.IsPauseEnabled = $true; $smtc.IsNextEnabled = $true; $smtc.IsPreviousEnabled = $true',
    "$smtc.PlaybackStatus = 'Playing'",
    '$u = $smtc.DisplayUpdater',
    "$u.Type = 'Music'",
    "$u.MusicProperties.Title = 'Island check song'",
    "$u.MusicProperties.Artist = 'Gel'",
    '$u.Update()',
    'Start-Sleep -Seconds 100',
  ].join('\n');
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
}

// ---------- A pretend mouse ----------
const MOUSE = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GelMouse {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  static void Send(uint flags, int x, int y) {
    var i = new INPUT[1];
    i[0].type = 0;
    i[0].mi.dx = x * 65535 / (GetSystemMetrics(0) - 1);
    i[0].mi.dy = y * 65535 / (GetSystemMetrics(1) - 1);
    i[0].mi.dwFlags = flags | 0x8000;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Move(int x, int y) { Send(0x0001, x, y); }
  public static void Click(int x, int y) { Send(0x0001, x, y); System.Threading.Thread.Sleep(60); Send(0x0002, x, y); System.Threading.Thread.Sleep(60); Send(0x0004, x, y); }
}
'@
`;
function mouse(lines) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', MOUSE + lines.join('\n')], { timeout: 60000, windowsHide: true });
}
// Glide to a point in small steps, the way a hand would
function glide(from, to, steps = 12) {
  const lines = [];
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(from[0] + (to[0] - from[0]) * i / steps);
    const y = Math.round(from[1] + (to[1] - from[1]) * i / steps);
    lines.push(`[GelMouse]::Move(${x}, ${y}); Start-Sleep -Milliseconds 25`);
  }
  mouse(lines);
}

const notes = () => {
  let text = '';
  try { text = fs.readFileSync(out, 'utf8'); } catch (_) { return []; }
  return text.split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf(' '); return { t: Number(l.slice(0, i)), what: l.slice(i + 1) }; });
};
const find = start => notes().filter(n => n.what.startsWith(start));
async function waitFor(start, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) { const f = find(start); if (f.length) return f; await sleep(250); }
  return [];
}

(async () => {
  const problems = [];
  fs.mkdirSync(dataDir, { recursive: true });
  const islandBefore = fs.existsSync(islandPath) ? fs.readFileSync(islandPath) : null;
  fs.writeFileSync(islandPath, JSON.stringify({ on: true, popups: { song: false, volume: false, gel: false } }));
  try { fs.unlinkSync(out); } catch (_) { /* first run */ }
  // Earlier checks end Gel on purpose; that mustn't put this one in safe mode
  try { fs.unlinkSync(path.join(dataDir, 'gel-runs.json')); } catch (_) { /* none */ }
  const song = pretendSong();
  await sleep(4000);
  const started = Date.now();
  const gel = spawn(electron, [path.join(__dirname, '..', '..'), '--gel-background', '--gel-island-check'], {
    env: Object.assign({}, process.env, { GEL_QUIT_CHECK_OUT: out }), stdio: 'inherit',
  });
  try {
    const shown = await waitFor('island shown', 30000);
    if (!shown.length) throw new Error('the island never showed');
    const b = JSON.parse(shown[0].what.slice('island shown '.length)).bounds;
    await sleep(3500); // a couple of media updates: the pill with the pretend song

    // Hover: from below the island up onto the pill
    const pill = [b.x + Math.round(b.width / 2), b.y + 26];
    glide([pill[0], b.y + b.height + 120], pill);
    await sleep(900);
    const opened = notes().filter(n => n.what.startsWith('view ')).pop();
    if (!opened || !/\bopen\b/.test(opened.what)) problems.push(`hovering didn't open the player (${opened ? opened.what.slice(0, 80) : 'no view'})`);
    if (!find('hover {"inside":true}').length) problems.push('Gel never saw the pointer over the island');

    // Click Next, then Play/pause, where the page says they are
    const rects = JSON.parse(opened.what.split(' | ')[1]);
    for (const act of ['next', 'toggle']) {
      const r = rects[act];
      const at = [b.x + r[0] + Math.round(r[2] / 2), b.y + r[1] + Math.round(r[3] / 2)];
      glide(pill, at, 6);
      await sleep(400);
      mouse([`[GelMouse]::Click(${at[0]}, ${at[1]})`]);
      const got = await waitFor(`control {"action":"${act}"`, 6000);
      if (!got.length) problems.push(`clicking ${act} never reached Gel`);
      else if (!JSON.parse(got[0].what.slice('control '.length)).res.ok) problems.push(`${act} reached Gel but Windows said no: ${got[0].what}`);
    }
  } catch (err) {
    problems.push(err.message);
  } finally {
    try { gel.kill(); } catch (_) { /* gone */ }
    try { song.kill(); } catch (_) { /* gone */ }
    try { if (islandBefore) fs.writeFileSync(islandPath, islandBefore); else fs.unlinkSync(islandPath); } catch (_) { /* tidy-up only */ }
  }
  const timeline = notes().map(n => `${((n.t - started) / 1000).toFixed(1)}s ${n.what}`.slice(0, 400));
  console.log(timeline.join('\n'));
  const summary = JSON.stringify({ ok: !problems.length, problems, timeline: timeline.slice(-60) });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Island buttons with a real mouse::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  setTimeout(() => process.exit(problems.length ? 1 : 0), 300);
})();
