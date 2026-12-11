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
    const ttb = await h.call('ttb', {}, { timeout: 60000 });
    check('TranslucentTB check answers', typeof ttb.installed === 'boolean', JSON.stringify(ttb));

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
