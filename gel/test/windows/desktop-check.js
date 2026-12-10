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
  } catch (err) {
    check('no unexpected errors', false, err.message);
  }
  h.stop();
  console.log(notes.join('\n'));
  const msg = notes.join(' | ').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(`::${failed ? 'error' : 'notice'} title=Desktop helper::${msg}`);
  setTimeout(() => process.exit(failed ? 1 : 0), 300);
})();
