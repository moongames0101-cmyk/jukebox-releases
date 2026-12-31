// The glass desktop on the Windows build machine, with Windows itself:
//   - its parts get ready and answer: sound outputs, app volumes, app pictures, Start's apps, files,
//     brightness, Bluetooth and the listener for AirPods (there may be no speakers or Bluetooth
//     here: then they have to say so, not fail)
//   - Gel starts with it on: Windows' taskbar goes, the dock and bar show, Search opens an app list,
//     and the taskbar is back once Gel has gone
// Pictures of the screen are kept for looking at afterwards.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');
const { createHelper } = require('../../desktop/helper');

const tmp = process.env.RUNNER_TEMP || os.tmpdir();
const shots = path.join(tmp, 'gel-glass-shots');
const out = path.join(tmp, 'gel-glass-check.txt');
const dataDir = path.join(process.env.APPDATA, 'Gel', 'desktop');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const problems = [], notes = [];
const note = (n, v) => { const l = `${n}: ${typeof v === 'string' ? v : JSON.stringify(v)}`.slice(0, 420); notes.push(l); console.log(l); };
const shot = name => { try { execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; $g = [Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $i.Save('${path.join(shots, `${name}.png`)}')`], { timeout: 30000, windowsHide: true }); } catch (err) { note(`shot ${name}`, err.message); } };
// Into the log, small, so the pictures can be looked at from there
const print = name => { try { const b = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Drawing; $i = [Drawing.Image]::FromFile('${path.join(shots, `${name}.png`)}'); $m = New-Object IO.MemoryStream; $i.Save($m, [Drawing.Imaging.ImageFormat]::Jpeg); [Convert]::ToBase64String($m.ToArray())`], { timeout: 30000, windowsHide: true, maxBuffer: 1e8 }).toString().replace(/\s/g, ''); for (let i = 0; i < b.length; i += 4000) console.log(`SHOT ${name} ${b.slice(i, i + 4000)}`); } catch (err) { console.log(`no picture of ${name}: ${err.message.slice(0, 200)}`); } };
const area = () => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $w = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea; "$($w.X),$($w.Y),$($w.Width),$($w.Height)"'], { timeout: 30000, windowsHide: true }).toString().trim(); } catch (err) { return err.message.slice(0, 100); } };
const lines = () => { try { return fs.readFileSync(out, 'utf8').split(/\r?\n/).filter(Boolean).map(l => l.slice(l.indexOf(' ') + 1)); } catch (_) { return []; } };
const said = async (start, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const l = lines().find(x => x.startsWith(start)); if (l) return l; await sleep(250); } return null; };

(async () => {
  fs.mkdirSync(shots, { recursive: true });
  const h = createHelper({ dataDir: tmp });
  const ask = async (cmd, args = {}, ok = () => true) => {
    try { const t = Date.now(), v = await h.call(cmd, args, { timeout: 60000 }); note(`${cmd} (${Date.now() - t}ms)`, typeof v === 'string' && v.length > 200 ? `${v.length} characters` : v); if (!ok(v)) problems.push(`${cmd} answered ${JSON.stringify(v).slice(0, 200)}`); return v; } catch (err) { problems.push(`${cmd}: ${err.message.slice(0, 700)}`); return null; }
  };
  const ps = c => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', c], { timeout: 30000, windowsHide: true }).toString().trim(); } catch (err) { return `failed: ${err.message.slice(0, 200)}`; } };
  const before = await ask('taskbar-state');
  const free = area(); note('free part of the screen before', free);
  const win = process.env.WINDIR;
  await ask('glass-sound', {}, v => v && typeof v.outputs === 'string' && typeof v.apps === 'string');
  await ask('glass-icon', { what: path.join(win, 'explorer.exe'), size: 128 }, v => typeof v === 'string' && v.startsWith('iVBOR'));
  const apps = await ask('glass-apps', {}, v => Array.isArray(v) && v.length > 5 && v.every(a => a.id && a.name));
  if (apps && apps.length) { note('apps', apps.length); await ask('glass-icon', { what: `shell:AppsFolder\\${apps[0].id}`, size: 128 }, v => typeof v === 'string' && v.startsWith('iVBOR')); }
  await ask('glass-bin', {}, v => typeof v === 'number');
  await ask('glass-brightness', {}, v => typeof v === 'number');
  await ask('glass-bluetooth', {}, v => v && typeof v.there === 'boolean');
  // Windows Search is off on the build machine; on, so there's an index to ask
  try { execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Set-Service WSearch -StartupType Manual; Start-Service WSearch; Start-Sleep 6; (Get-Service WSearch).Status'], { timeout: 60000 }); } catch (err) { note('Windows Search', err.message.slice(0, 200)); }
  // What the settings menu shows and changes (put back as it was)
  await ask('glass-network', {}, v => Array.isArray(v));
  await ask('glass-drives', {}, v => Array.isArray(v) && v.length > 0 && v.every(x => /^[A-Z]:$/.test(x.letter) && x.size > 0 && x.free >= 0));
  const mouse = await ask('glass-mouse', {}, v => v && v.speed >= 1 && v.speed <= 20 && typeof v.swap === 'boolean');
  if (mouse) { await ask('glass-mouse', { speed: 15, lines: 5 }, v => v && v.speed === 15 && v.lines === 5); await ask('glass-mouse', { speed: mouse.speed, lines: mouse.lines }, v => v && v.speed === mouse.speed && v.lines === mouse.lines); }
  const idle = await ask('glass-idle', {}, v => v && Number.isInteger(v.screen) && v.screen >= 0);
  if (idle) { await ask('glass-idle', { what: 'screen', minutes: 45 }, v => v && v.screen === 45); await ask('glass-idle', { what: 'screen', minutes: idle.screen }, v => v && v.screen === idle.screen); }
  const RUN = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', mine0 = v => (Array.isArray(v) ? v : []).find(x => x.id === 'Run|Gel check');
  ps(`if (-not (Test-Path '${RUN}')) { New-Item -Path '${RUN}' | Out-Null }; New-ItemProperty -Path '${RUN}' -Name 'Gel check' -Value 'notepad.exe' -Force | Out-Null`);
  await ask('glass-startup', {}, v => { const m = mine0(v); return m && m.on && !m.fixed; });
  await ask('glass-startup', { id: 'Run|Gel check', on: false }, v => v === true); await ask('glass-startup', {}, v => { const m = mine0(v); return m && !m.on; });
  await ask('glass-startup', { id: 'Run|Gel check', on: true }, v => v === true); await ask('glass-startup', {}, v => { const m = mine0(v); return m && m.on; });
  ps(`Remove-ItemProperty -Path '${RUN}' -Name 'Gel check'; Remove-ItemProperty -Path '${RUN.replace('Run', 'Explorer\\StartupApproved\\Run')}' -Name 'Gel check' -ErrorAction SilentlyContinue`);
  await ask('glass-files', { text: "win's 'x", most: 5 }, v => Array.isArray(v));
  await ask('glass-pods', { start: true });
  await ask('glass-pods', {});
  await ask('glass-pods', { stop: true });
  await ask('windows', {}, v => typeof v === 'string');
  // The bar's menus: paste, select all and copy land in the window they're for (and nothing is sent when it's gone)
  const pad = spawn('notepad.exe', [], { stdio: 'ignore' }); await sleep(3000);
  const padWin = String(await h.call('windows', {})).split('\n').map(l => l.split('\t')).find(p => /notepad/i.test(p[1]) || /notepad/i.test(p[2]));
  if (!padWin) problems.push('Notepad has no window'); else {
    const hwnd = Number(padWin[0]);
    ps("Set-Clipboard 'gel menus work'");
    await ask('shortcut', { hwnd, name: 'paste' }, v => v === true); await sleep(500);
    ps("Set-Clipboard 'nothing'");
    await ask('shortcut', { hwnd, name: 'all' }, v => v === true); await ask('shortcut', { hwnd, name: 'copy' }, v => v === true); await sleep(500);
    const got = ps('Get-Clipboard'); note('copied back', got); if (got !== 'gel menus work') problems.push(`the bar's menus: Notepad gave back "${got}"`);
    await ask('shortcut', { hwnd, name: 'zoom' }, v => typeof v === 'boolean');
    pad.kill(); await sleep(800);
    await ask('shortcut', { hwnd, name: 'paste' }, v => v === false);
  }
  // The black pointer, and your own back again exactly
  const pointers = () => ps("$k = Get-Item 'HKCU:\\Control Panel\\Cursors'; ($k.GetValueNames() | Sort-Object | ForEach-Object { $_ + '=' + $k.GetValue($_, '', 'DoNotExpandEnvironmentNames') }) -join ';'"), mine = pointers();
  await ask('glass-pointer', { on: true }, v => v > 8); const black = pointers(); if (!/Arrow=[^;]*arrow_r\.cur/.test(black)) problems.push(`the pointer didn't change: ${black.slice(0, 200)}`);
  await ask('glass-pointer', { on: false }); const again0 = pointers(); if (again0 !== mine) problems.push(`the pointer didn't go back: ${again0.slice(0, 300)} was ${mine.slice(0, 300)}`);

  // The real Gel with it on
  const files = ['glass.json', 'island.json', 'gel-runs.json'].map(f => path.join(dataDir, f)), saved = files.map(f => (fs.existsSync(f) ? fs.readFileSync(f) : null));
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(files[0], JSON.stringify({ on: true, winKey: 'settings', mac: true, pointer: true })); fs.writeFileSync(files[1], JSON.stringify({ on: true })); try { fs.unlinkSync(files[2]); } catch (_) { /* none */ }
  try { fs.unlinkSync(out); } catch (_) { /* first run */ }
  const notepad = spawn('notepad.exe', [], { stdio: 'ignore' });
  const gel = spawn(electron, [path.join(__dirname, '..', '..'), '--gel-background', '--gel-glass-check'], { env: Object.assign({}, process.env, { GEL_QUIT_CHECK_OUT: out }), stdio: 'inherit' });
  try {
    const dock = await said('glass dock ', 45000);
    note('dock', dock || 'never said anything');
    if (!dock) problems.push('the dock never showed');
    else { const d = JSON.parse(dock.slice(11)); if (!(d.apps > 0 && d.pictures > 0)) problems.push(`the dock is empty: ${dock}`); if (!d.back) problems.push('the glass has no wallpaper behind it'); }
    const during = area(); note('with the bar', during);
    if (Number(during.split(',')[1]) < 30) problems.push(`Windows didn't make room for the bar: ${during}`);
    shot('1-desktop');
    for (const v of ['control', 'sound', 'search', 'share', 'settings', 'menu', 'launch']) { const l = await said(`glass panel ${v} `, 25000); note(v, l || 'nothing'); if (!l) problems.push(`${v} never opened`); else if (l.includes('"closed"')) problems.push(`${v} closed by itself`); else if (v === 'search' && !(JSON.parse(l.slice(19)).results > 0)) problems.push(`Search found nothing: ${l}`); shot(`2-${v}`); await sleep(300); }
    const state = await ask('taskbar-state');
    if (before && before.bars && state && state.visible !== 0) problems.push("Windows' taskbar is still showing");
    // The Windows key: opens the menu (with the keyboard), closes it, and stays out of shortcuts
    const front = () => { try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -Name F -Namespace G -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);'; $p = 0; $null = [G.F]::GetWindowThreadProcessId([G.F]::GetForegroundWindow(), [ref]$p); (Get-Process -Id $p).ProcessName"], { timeout: 30000, windowsHide: true }).toString().trim(); } catch (err) { return err.message.slice(0, 80); } };
    const press = keys => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Name K -Namespace G -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'; ${keys.map(([k, up]) => `[G.K]::keybd_event(${k}, 0, ${(k === 0x5B ? 1 : 0) | (up ? 2 : 0)}, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40`).join('; ')}`], { timeout: 30000, windowsHide: true });
    const WIN = [[0x5B, false], [0x5B, true]];
    const WITH = k => [[0x5B, false], [k, false], [k, true], [0x5B, true]], OPENED = /^glass key \w+ settings with the/, CLOSED = /^glass key \w+ closed/;
    const click = (x, y) => ps(`Add-Type -Name M -Namespace G -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, System.UIntPtr e);'; $null = [G.M]::SetCursorPos(${x}, ${y}); Start-Sleep -Milliseconds 200; [G.M]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [G.M]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 900`);
    // (with Notepad, the desktop, then the Run box in front)
    const steps = [['first', WIN, OPENED, [500, 400], 'notepad'], ['second', WIN, CLOSED], ['third', WITH(0x49), OPENED, [900, 700], 'explorer'], ['fourth', WITH(0x49), CLOSED], ['fifth', WITH(0x52), CLOSED], ['sixth', WITH(0x49), OPENED, null, 'explorer'], ['seventh', WITH(0x49), CLOSED]];
    for (const [n, keys, want, at0, there] of steps) {
      const at = steps.findIndex(x => x[0] === n) + 1;
      if (!await said(`glass key ready ${at}`, 40000)) { problems.push('the check never got to the Windows key'); break; }
      if (at0) click(...at0);
      if (there) { const f = front(); if (!f.includes(there)) problems.push(`${there} wasn't in front for the Windows key, ${n} time: ${f}`); }
      press(keys);
      const l = await said(`glass key ${n} `, 25000); const f = front(); note(`Windows key, ${n}`, `${l}; in front: ${f}`); if (want === OPENED && !f.includes('electron')) problems.push(`the keyboard stayed with ${f}, ${n} time`); shot(`3-key-${n}`);
      if (!want.test(l || '')) problems.push(`the Windows key, ${n} time: ${l}`);
    }
    note('heard', lines().filter(x => /^glass heard|^glass key ready/.test(x)).map(x => x.replace(/^glass (key )?/, '')).join(' | '));
    press([[0x1B, false], [0x1B, true]]);
    const end = await said('glass done', 30000);
    if (!end) problems.push('the check in Gel never finished');
    await Promise.race([new Promise(r => gel.once('exit', r)), sleep(25000)]);
    await sleep(1500);
    const after = await ask('taskbar-state');
    if (before && before.bars && after && after.visible !== before.visible) problems.push(`Windows' taskbar didn't come back: ${JSON.stringify(after)}`);
    const back = area(); note('after Gel quit', back);
    if (back !== free) problems.push(`the room for the bar wasn't given back: ${back}, was ${free}`);
    // Again, and this time Gel is ended on the spot
    fs.unlinkSync(out);
    const again = spawn(electron, [path.join(__dirname, '..', '..'), '--gel-background', '--gel-glass-check'], { env: Object.assign({}, process.env, { GEL_QUIT_CHECK_OUT: out }), stdio: 'ignore' });
    await said('glass dock ', 45000); await sleep(1500);
    note('second time', area());
    execFileSync('taskkill.exe', ['/F', '/PID', String(again.pid)]);
    await sleep(9000);
    const killed = area(), bars = await ask('taskbar-state'); note('after Gel was ended', killed);
    if (killed !== free) problems.push(`ending Gel left the room for the bar: ${killed}, was ${free}`);
    if (before && before.bars && bars && bars.visible !== before.visible) problems.push(`ending Gel left the taskbar hidden: ${JSON.stringify(bars)}`);
  } catch (err) { problems.push(err.message); } finally {
    try { gel.kill(); } catch (_) { /* gone */ }
    try { notepad.kill(); } catch (_) { /* gone */ }
    files.forEach((f, i) => { try { if (saved[i]) fs.writeFileSync(f, saved[i]); else fs.unlinkSync(f); } catch (_) { /* tidy-up only */ } });
    h.stop();
  }
  for (const l of lines()) console.log(l);
  for (const f of fs.readdirSync(shots)) print(f.replace('.png', ''));
  const summary = JSON.stringify({ ok: !problems.length, problems, notes });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Glass desktop::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  setTimeout(() => process.exit(problems.length ? 1 : 0), 300);
})();
