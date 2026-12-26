// Runs on the Windows build machine (see .github/workflows/gel.yml): talks to the real
// PowerShell helper and checks every kind of request Gel's Desktop section makes.
const os = require('os');
const fs = require('fs');
const path = require('path');
const { createHelper } = require('../../desktop/helper');
const { solidPng } = require('../../desktop/selftest');
const S = require('../../desktop/settings');

const notes = [];
let failed = false;
const check = (name, cond, detail) => {
  notes.push(`${cond ? 'ok' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!cond) failed = true;
};
const rejects = async (name, p, pattern) => {
  try { await p; check(name, false, 'was allowed'); } catch (err) { check(name, pattern.test(err.message), err.message); }
};
const ALL = S.itemsOf('colours').concat(S.itemsOf('align'), S.itemsOf('wallpaper'));
const clean = list => list.filter(v => v.name !== 'WallPaper').map(v => `${v.name}=${v.kind}:${v.value}`);

// Plays a pretend song through Windows' media controls (no sound needed) to check Gel reads its
// title, artist and cover. Build machines without media support just get a note.
async function checkPretendSong(h) {
  const { spawn } = require('child_process');
  const cover = path.join(os.tmpdir(), 'gel-check-cover.png');
  fs.writeFileSync(cover, solidPng(96, 96, [255, 95, 162]));
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    "$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
    '$null = [Windows.Media.Playback.MediaPlayer, Windows.Media, ContentType = WindowsRuntime]',
    '$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]',
    '$null = [Windows.Storage.Streams.RandomAccessStreamReference, Windows.Storage.Streams, ContentType = WindowsRuntime]',
    '$p = New-Object Windows.Media.Playback.MediaPlayer',
    '$p.CommandManager.IsEnabled = $false',
    '$smtc = $p.SystemMediaTransportControls',
    '$smtc.IsEnabled = $true; $smtc.IsPlayEnabled = $true; $smtc.IsPauseEnabled = $true',
    "$smtc.PlaybackStatus = 'Playing'",
    '$u = $smtc.DisplayUpdater',
    "$u.Type = 'Music'",
    "$u.MusicProperties.Title = 'Gel check song'",
    "$u.MusicProperties.Artist = 'Gel'",
    `$t = $asTask.MakeGenericMethod([Windows.Storage.StorageFile]).Invoke($null, @([Windows.Storage.StorageFile]::GetFileFromPathAsync('${cover.replace(/'/g, "''")}')))`,
    '$null = $t.Wait(5000)',
    '$u.Thumbnail = [Windows.Storage.Streams.RandomAccessStreamReference]::CreateFromFile($t.Result)',
    '$u.Update()',
    "'ready'",
    'Start-Sleep -Seconds 30',
  ].join('\n');
  const player = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
  let said = '';
  player.stdout.on('data', d => { said += d; });
  player.stderr.on('data', d => { said += d; });
  let found = null;
  for (let i = 0; i < 12 && !found; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const m = await h.call('media', { known: '' }, { timeout: 30000 }).catch(err => ({ state: 'error', error: err.message }));
    if (m.title === 'Gel check song') found = m;
  }
  if (found) {
    check('reads the song title and artist', found.artist === 'Gel' && found.state === 'playing', `${found.title} / ${found.artist} / ${found.state} / ${found.app}`);
    check('reads the album cover', !!(found.cover && Buffer.from(found.cover.data, 'base64').subarray(1, 4).toString() === 'PNG'), found.cover ? `${found.cover.mime}, ${found.cover.data.length} chars` : `no cover: ${found.coverError || 'none given'}`);
    check('says which music buttons the app supports', !!found.can && ['toggle', 'next', 'previous', 'seek'].every(k => typeof found.can[k] === 'boolean'), JSON.stringify(found.can));
    const pressed = await h.call('media-control', { action: 'toggle' }, { timeout: 30000 });
    check('presses play/pause on the song', typeof pressed.ok === 'boolean', JSON.stringify(pressed));
    await rejects('a place before the song starts is refused', h.call('media-control', { action: 'seek', position: -5 }), /outside it/);
    const again = await h.call('media', { known: found.key }, { timeout: 30000 });
    check('the cover is only sent again when the song changes', again.cover == null || again.title !== 'Gel check song');
    try { player.kill(); } catch (_) { /* gone */ }
    await new Promise(r => setTimeout(r, 1500));
    const gone = await h.call('media', { known: found.key }, { timeout: 30000 });
    check('an app closing mid-song is fine', typeof gone.state === 'string', JSON.stringify(gone).slice(0, 120));
  } else {
    try { player.kill(); } catch (_) { /* gone */ }
    notes.push(`note: this build machine didn't show the pretend song (${said.trim().split('\n').slice(-2).join(' ').slice(0, 300) || 'no output'})`);
  }
}

// Spicetify and TranslucentTB that the build put in vendor\ (they go into the installer)
async function checkBundled(h) {
  const { execFileSync } = require('child_process');
  const vendor = path.join(__dirname, '..', '..', 'vendor');
  if (!fs.existsSync(path.join(vendor, 'vendor.json'))) { notes.push('note: no bundled programs in this build'); return; }
  const info = JSON.parse(fs.readFileSync(path.join(vendor, 'vendor.json'), 'utf8').replace(/^\uFEFF/, ''));
  const v = execFileSync(path.join(vendor, 'spicetify', 'spicetify.exe'), ['-v'], { encoding: 'utf8', windowsHide: true, timeout: 30000 }).trim();
  check('the bundled Spicetify runs', v.includes(info.spicetify.version), `${v} (expected ${info.spicetify.version})`);
  check('licences are included', fs.existsSync(path.join(vendor, 'spicetify', 'LICENSE.txt')) && fs.existsSync(path.join(vendor, 'translucenttb', 'LICENSE.txt')));

  // Put TranslucentTB where Gel runs it from, then start, find, add to start-up and stop it
  const home = path.join(process.env.LOCALAPPDATA, 'Gel', 'TranslucentTB');
  const exe = path.join(home, 'TranslucentTB.exe');
  fs.mkdirSync(home, { recursive: true });
  fs.cpSync(path.join(vendor, 'translucenttb'), home, { recursive: true, force: true });
  await rejects('only Gel\'s own TranslucentTB can be stopped', h.call('ttb-stop', { exe: 'C:\\Windows\\notepad.exe' }), /isn't Gel's/);
  await rejects('only Gel\'s own TranslucentTB can start with Windows', h.call('ttb-startup', { exe: 'C:\\Windows\\System32\\cmd.exe', on: true }), /isn't Gel's/);
  check('adds TranslucentTB to start-up', (await h.call('ttb-startup', { exe, on: true })) === true);
  check('takes TranslucentTB out of start-up', (await h.call('ttb-startup', { exe, on: false })) === false);
  await h.call('ttb-launch', { exe });
  let found = null;
  for (let i = 0; i < 8 && !found; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const t = await h.call('ttb', {}, { timeout: 60000 });
    if (t.running && t.exe && t.exe.toLowerCase() === exe.toLowerCase()) found = t;
  }
  if (found) {
    check('finds Gel\'s TranslucentTB running', true, found.exe);
    const stopped = await h.call('ttb-stop', { exe });
    await new Promise(r => setTimeout(r, 1500));
    const after = await h.call('ttb', {}, { timeout: 60000 });
    check('stops Gel\'s TranslucentTB', stopped >= 1 && !(after.running && after.exe && after.exe.toLowerCase() === exe.toLowerCase()), `stopped ${stopped}`);
  } else {
    notes.push(`note: TranslucentTB ${info.translucenttb.version} didn't stay running on this build machine (it needs Windows 11)`);
  }
}

// The island as your taskbar: hide every taskbar, keep it hidden, and always put it back
async function checkTaskbar(h) {
  const { execFileSync } = require('child_process');
  const before = await h.call('taskbar-state', {}, { timeout: 60000 });
  check('finds the taskbars', before.bars >= 1, JSON.stringify(before));
  if (before.bars < 1) return;
  try {
    const hidden = await h.call('taskbar-hide', { hide: true, autohide: 1 }, { timeout: 60000 });
    check('hides every taskbar and sets auto-hide', hidden.visible === 0 && hidden.autohide === 1 && hidden.keeping === true, JSON.stringify(hidden));
    // Windows showing it again (Explorer restarting, say): the helper hides it again by itself
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Add-Type -Name W -Namespace G -MemberDefinition '[DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t); [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h, int c);'; [void][G.W]::ShowWindow([G.W]::FindWindow('Shell_TrayWnd', $null), 8)"], { timeout: 60000, windowsHide: true });
    await new Promise(r => setTimeout(r, 1000));
    const again = await h.call('taskbar-state', {});
    check('a taskbar Windows shows again is hidden again', again.visible === 0, JSON.stringify(again));
  } finally {
    const back = await h.call('taskbar-hide', { hide: false, autohide: before.autohide }, { timeout: 60000 });
    check('puts every taskbar back, with auto-hide as it was', back.visible === back.bars && back.autohide === before.autohide && back.keeping === false, JSON.stringify(back));
  }
  const pins = await h.call('pins-raw', {}, { timeout: 60000 });
  check('reads the pinned apps', Array.isArray(pins.lnks) && Array.isArray(pins.apps), `${pins.lnks.length} shortcuts, ${pins.apps.length} Start apps, favourites ${pins.favorites ? 'yes' : 'no'}`);
  const wins = await h.call('windows', {}, { timeout: 60000 });
  check('lists the open app windows', typeof wins === 'string', JSON.stringify(wins).slice(0, 200));
  check("a window that's gone can't be brought forward", (await h.call('focus', { hwnd: 1 })) === false);
  await rejects('odd keys are refused', h.call('keys', { name: 'alt-f4' }), /Unknown keys/);
  await rejects('only app ids can be launched', h.call('launch', { aumid: 'calc.exe & del *' }), /isn't an app id/);
  await rejects('only app ids get a logo', h.call('app-logo', { aumid: '..\\..\\x' }), /isn't an app id/);
}

(async () => {
  const h = createHelper({ dataDir: 'C:\\Gel Zoë 桜' });
  try {
    const ping = await h.call('ping');
    check('the helper starts', ping.pong === true);
    check('names with accents and other scripts survive', ping.dataDir === 'C:\\Gel Zoë 桜', ping.dataDir);
    check('64-bit PowerShell', ping.bits === 64, String(ping.bits));

    const before = await h.call('reg-get', { items: ALL });
    check('reads the registry', Array.isArray(before) && before.length === ALL.length, before.map(v => `${v.name}=${v.kind}`).join(' '));
    const one = await h.call('reg-get', { items: [ALL[0]] });
    check('one value still comes back as a list', Array.isArray(one) && one.length === 1, JSON.stringify(one));

    const plan = S.coloursPlan({ mode: 'dark', accent: 'FF5FA2', accentBars: true, accentTitles: true, transparency: true }, S.kindsOf(before));
    await h.call('reg-set', { items: plan.concat(S.alignPlan('left'), S.wallpaperStylePlan()) });
    const after = await h.call('reg-get', { items: ALL });
    const v = n => (after.find(x => x.name === n) || {}).value;
    check('dark mode written', v('AppsUseLightTheme') === 0 && v('SystemUsesLightTheme') === 0);
    check('accent colour written', (v('AccentColorMenu') >>> 0) === (S.abgr('FF5FA2') >>> 0), String(v('AccentColorMenu')));
    check('accent palette written', Buffer.from(v('AccentPalette') || '', 'base64').equals(S.accentPalette('FF5FA2')));
    check('title bar colour written', (v('ColorizationColor') >>> 0) === (S.argb('FF5FA2', 0xC4) >>> 0));
    check('taskbar icons left', v('TaskbarAl') === 0);
    check('wallpaper fills the screen', v('WallpaperStyle') === '10');
    check('Windows told about colours', typeof (await h.call('broadcast', { area: 'ImmersiveColorSet' })) === 'boolean');
    check('Windows told about the taskbar', typeof (await h.call('broadcast', { area: 'TraySettings' })) === 'boolean');

    await h.call('reg-set', { items: S.restorePlan(before, ['WallPaper']) });
    const back = await h.call('reg-get', { items: ALL });
    check('everything put back exactly', JSON.stringify(clean(back)) === JSON.stringify(clean(before)), clean(back).join(' '));

    await rejects('other registry keys are refused', h.call('reg-set', { items: [{ path: 'HKCU:\\Software\\Classes', name: 'x', kind: 'String', value: 'y' }] }), /doesn't change/);
    await rejects('other values in allowed keys are refused', h.call('reg-set', { items: [{ path: S.KEY.advanced, name: 'TaskbarDa', kind: 'DWord', value: 0 }] }), /doesn't change/);
    await rejects('unknown broadcasts are refused', h.call('broadcast', { area: 'Evil' }), /Unknown/);
    await rejects('only pictures can be wallpapers', h.call('set-wallpaper', { path: 'C:\\Windows\\notepad.exe' }), /isn't a picture/);
    await rejects('odd TranslucentTB names are refused', h.call('ttb-launch', { family: 'x;calc', appId: 'App' }), /doesn't look like/);

    const was = (before.find(x => x.name === 'WallPaper') || {}).value;
    const png = path.join(os.tmpdir(), 'gel-check.png');
    fs.writeFileSync(png, solidPng(64, 36, [20, 15, 43]));
    try {
      await h.call('set-wallpaper', { path: png });
      const now = (await h.call('reg-get', { items: [S.itemsOf('wallpaper')[0]] }))[0].value;
      check('wallpaper set', String(now).toLowerCase() === png.toLowerCase(), now);
    } catch (err) {
      notes.push(`note: setting the wallpaper didn't work on this build machine (${err.message})`);
    }
    try {
      if (was && fs.existsSync(was)) await h.call('set-wallpaper', { path: was });
      else if (was === '') await h.call('clear-wallpaper');
    } catch (_) { /* the build machine's wallpaper doesn't matter */ }

    notes.push(`desktop: ${await h.call('desktop-mode')}`);
    const cov = await h.call('covered');
    check('full-screen check answers', typeof cov.full === 'boolean', JSON.stringify(cov));
    check('says when a window fills its whole screen', typeof cov.whole === 'boolean', JSON.stringify(cov));
    check('says when the window in front is maximised', typeof cov.zoomed === 'boolean', JSON.stringify(cov));

    // Two windows side by side hide the wallpaper between them; one of them alone doesn't
    const sides = async n => {
      const p = require('child_process').spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', `Add-Type -AssemblyName System.Windows.Forms; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $w = [int]($b.Width / 2); 0..${n - 1} | ForEach-Object { $f = New-Object Windows.Forms.Form; $f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.Bounds = New-Object Drawing.Rectangle ($b.X + $_ * $w), $b.Y, $w, $b.Height; $f.Show() }; [Windows.Forms.Application]::Run()`], { stdio: 'ignore', windowsHide: true });
      await new Promise(r => setTimeout(r, 6000));
      const c = await h.call('covered'); p.kill(); await new Promise(r => setTimeout(r, 1500));
      return c.screens.length;
    };
    if ((await h.call('covered')).screens.length === 0) {
      const one = await sides(1), two = await sides(2);
      check('two windows side by side cover a screen, one of them does not', one === 0 && two === 1, `${one} then ${two}`);
    } else notes.push('note: something already covers the screen of this machine');

    // The island's volume pop-up: Windows' main volume, or no sound device on this machine
    const vol = await h.call('volume', {}, { timeout: 30000 });
    if (vol.ok) {
      check('reads the volume', vol.level >= 0 && vol.level <= 1 && typeof vol.muted === 'boolean', JSON.stringify(vol));
      const same = await h.call('volume', { level: vol.level }, { timeout: 30000 });
      check('sets the volume', same.ok && Math.abs(same.level - vol.level) < 0.02, JSON.stringify(same));
    } else {
      check('says when there is no sound device', vol.reason === 'no-device', JSON.stringify(vol));
      notes.push('note: this build machine has no sound device');
    }
    // Watching it: the helper says how it is now, then only when it changes
    const said = [];
    h.on('volume', v => said.push(v));
    await h.keep('volume-watch', { on: true });
    await new Promise(r => setTimeout(r, 2500));
    check('says the volume once when it starts watching', said.length === 1 && said[0].ok === vol.ok, JSON.stringify(said));
    if (vol.ok) {
      const other = vol.level > 0.5 ? vol.level - 0.2 : vol.level + 0.2;
      await h.call('volume', { level: other });
      await new Promise(r => setTimeout(r, 1000));
      check('says when the volume changes', said.length === 2 && Math.abs(said[1].level - other) < 0.03, JSON.stringify(said));
      await h.call('volume', { level: vol.level });
    }
    await h.keep('volume-watch', { on: false });
    const tidy = await h.call('tidy', {}, { timeout: 30000 });
    check('tidies up its memory', tidy.before > 0 && tidy.after > 0, JSON.stringify(tidy));
    await rejects('the volume only goes from 0 to 1', h.call('volume', { level: 2 }), /0 to 1/);
    await rejects('odd music buttons are refused', h.call('media-control', { action: 'dance' }), /Unknown music action/);
    const ttb = await h.call('ttb', {}, { timeout: 60000 });
    check('TranslucentTB check answers', typeof ttb.installed === 'boolean', JSON.stringify(ttb));

    await checkBundled(h);
    await checkTaskbar(h);

    // What's playing: Windows' media controls must answer, playing or not
    const idle = await h.call('media', { known: '' }, { timeout: 30000 });
    check("asks Windows what's playing", typeof idle.state === 'string', JSON.stringify(idle).slice(0, 200));
    await checkPretendSong(h);
  } catch (err) {
    check('no unexpected errors', false, err.message);
  }
  h.stop();
  console.log(notes.join('\n'));
  const msg = notes.join(' | ').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(`::${failed ? 'error' : 'notice'} title=Desktop helper::${msg}`);
  setTimeout(() => process.exit(failed ? 1 : 0), 300);
})();
