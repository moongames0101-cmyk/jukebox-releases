const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parsePins, parseWindows, buildDock, createTaskbar, GUARD_FILE, GUARD_TOKEN } = require('../desktop/taskbar');

const DIR = 'C:\\Users\\moong\\AppData\\Roaming\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar';
const u16 = s => Buffer.from(s, 'utf16le');
const SPOTIFY = 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify';
const XBOX = 'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App';
const APPS = [{ name: 'Spotify', id: SPOTIFY }, { name: 'Xbox', id: XBOX }, { name: 'Calculator', id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }];

test("pinned apps come in the taskbar's order, shortcuts and Store apps together", () => {
  const blob = Buffer.concat([
    Buffer.from([0, 1, 2, 3, 4]), u16('Discord.lnk'), Buffer.from([9, 9, 9]), // odd offsets are fine
    u16(SPOTIFY), Buffer.from([7, 7]), u16('File Explorer.lnk'), Buffer.from([5]),
  ]);
  const pins = parsePins({ dir: DIR, lnks: ['File Explorer.lnk', 'Discord.lnk', 'Opera GX Browser .lnk'], favorites: blob.toString('base64'), apps: APPS });
  assert.deepEqual(pins.map(p => p.name), ['Discord', 'Spotify', 'File Explorer', 'Opera GX Browser'], 'a shortcut Windows has no order for goes last');
  assert.deepEqual(pins[0], { kind: 'lnk', name: 'Discord', path: `${DIR}\\Discord.lnk` });
  assert.deepEqual(pins[1], { kind: 'app', name: 'Spotify', aumid: SPOTIFY });
});

test('without a usable record of the order, the shortcuts come in name order', () => {
  for (const favorites of [null, '', '!!!not base64!!!']) {
    const pins = parsePins({ dir: DIR, lnks: ['Surfshark.lnk', 'Discord.lnk'], favorites, apps: APPS });
    assert.deepEqual(pins.map(p => p.name), ['Discord', 'Surfshark']);
  }
  assert.deepEqual(parsePins(null), []);
});

test('open windows are read from the helper, and odd lines are skipped', () => {
  const wins = parseWindows([
    `131330\tRave Love - Spotify\tC:\\Program Files\\WindowsApps\\Spotify.exe\t${SPOTIFY}\t0\t1`,
    '65874\tgeneral | Discord\tC:\\Users\\moong\\AppData\\Local\\Discord\\app-1.0\\Discord.exe\t\t1\t0',
    'garbage line',
    '',
  ].join('\n'));
  assert.deepEqual(wins, [
    { hwnd: 131330, title: 'Rave Love - Spotify', exe: 'C:\\Program Files\\WindowsApps\\Spotify.exe', aumid: SPOTIFY, minimized: false, front: true, attention: false, at: null },
    { hwnd: 65874, title: 'general | Discord', exe: 'C:\\Users\\moong\\AppData\\Local\\Discord\\app-1.0\\Discord.exe', aumid: '', minimized: true, front: false, attention: false, at: null },
  ]);
  assert.deepEqual(parseWindows(null), []);
});

test('the dock: pins first with their open windows, then other open apps, one each', () => {
  const pins = [
    { kind: 'lnk', name: 'Discord', path: `${DIR}\\Discord.lnk`, target: 'C:\\Users\\moong\\AppData\\Local\\Discord\\Update.exe' },
    { kind: 'app', name: 'Spotify', aumid: SPOTIFY },
    { kind: 'lnk', name: 'File Explorer', path: `${DIR}\\File Explorer.lnk`, target: 'C:\\Windows\\explorer.exe' },
  ];
  const wins = [
    { hwnd: 11, title: 'Rave Love', exe: 'C:\\WindowsApps\\Spotify.exe', aumid: SPOTIFY, minimized: false, front: true },
    { hwnd: 12, title: 'general | Discord', exe: 'C:\\Users\\moong\\AppData\\Local\\Discord\\app-1.0\\Discord.exe', aumid: '', minimized: false, front: false },
    { hwnd: 13, title: 'Downloads', exe: 'C:\\WINDOWS\\explorer.exe', aumid: '', minimized: false, front: false },
    { hwnd: 14, title: 'Google', exe: 'C:\\Chrome\\chrome.exe', aumid: '', minimized: false, front: false },
    { hwnd: 15, title: 'Gmail', exe: 'C:\\Chrome\\chrome.exe', aumid: '', minimized: true, front: false },
  ];
  const dock = buildDock(pins, wins);
  assert.deepEqual(dock.map(d => [d.id, d.name, d.windows, d.front]), [
    ['p0', 'Discord', [12], false],
    ['p1', 'Spotify', [11], true],
    ['p2', 'File Explorer', [13], false],
    ['w14', 'Google', [14, 15], false],
  ]);
  assert.equal(dock[0].running, true, "Discord's shortcut opens Update.exe, but the window's Discord.exe in the same app folder");
});

// ---------- Turning it on and off ----------
function setup(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-taskbar-'));
  const calls = [];
  let bar = { autohide: 0, bars: 3, visible: 3, keeping: false };
  let hideFails = false;
  const helper = {
    call: async (cmd, args = {}) => {
      calls.push([cmd, args]);
      if (cmd === 'taskbar-state') return bar;
      if (cmd === 'taskbar-hide') {
        if (hideFails && !args.hide) throw new Error('Windows took too long to answer (taskbar-hide).');
        if (args.autohide === 0 || args.autohide === 1) bar.autohide = args.autohide;
        bar = Object.assign({}, bar, { visible: args.hide ? 0 : 3, keeping: !!args.hide });
        return bar;
      }
      if (cmd === 'windows') return extra.windows || '';
      if (cmd === 'pins-raw') return extra.raw || { dir: DIR, lnks: ['Discord.lnk'], favorites: null, apps: APPS };
      if (extra.answers && cmd in extra.answers) return extra.answers[cmd];
      if (cmd === 'focus' || cmd === 'minimize' || cmd === 'launch' || cmd === 'close-window' || cmd === 'keys') return true;
      throw new Error(`unexpected ${cmd}`);
    },
  };
  const spawned = [];
  const killed = [];
  const timers = [];
  const opened = [];
  const iconAsks = [];
  const imageAsks = [];
  let original = {};
  const tb = createTaskbar({
    helper, dataDir: dir, appDir: path.join(__dirname, '..'), gelPid: 4242,
    spawn: (cmd, args, opts) => { const p = { pid: 9000 + spawned.length, unref() {} }; spawned.push({ cmd, args, opts }); return p; },
    killPid: pid => killed.push(pid),
    shell: { openPath: async p => { opened.push(p); return ''; }, readShortcutLink: extra.link || (() => ({ target: 'C:\\Users\\moong\\AppData\\Local\\Discord\\Update.exe' })) },
    getFileIcon: async p => { iconAsks.push(p); if (extra.noIcon && extra.noIcon.test(p)) throw new Error('Failed to get file icon'); return { toDataURL: () => 'data:image/png;base64,AAA' }; },
    nativeImage: { createFromPath: p => { imageAsks.push(p); const empty = !!(extra.noImage && extra.noImage.test(p)); return { isEmpty: () => empty, toDataURL: () => (empty ? '' : 'data:image/png;base64,BBB') }; } },
    exists: extra.exists || (() => true),
    loadOriginal: () => original, saveOriginal: o => { original = JSON.parse(JSON.stringify(o)); },
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.live = false; },
    env: extra.env || {},
    pointerNearBottom: extra.near,
    keeper: extra.keeper,
  });
  return {
    tb, calls, spawned, killed, timers, opened, iconAsks, imageAsks, dir, original: () => original, bar: () => bar,
    failHide: () => { hideFails = true; }, setBar: patch => { bar = Object.assign({}, bar, patch); },
  };
}

test('turning it on saves auto-hide as it was, hides every taskbar and starts a watcher for if Gel dies', async () => {
  const s = setup();
  await s.tb.enable();
  assert.equal(s.tb.on(), true);
  assert.deepEqual(s.original().taskbarHide, { autohide: 0 });
  assert.deepEqual(s.calls.find(c => c[0] === 'taskbar-hide')[1], { hide: true, autohide: 1 });
  assert.equal(s.spawned.length, 1);
  const g = s.spawned[0];
  // A detached PowerShell never runs its script, so Gel starts a hidden one that starts the
  // watcher on its own (outside Gel's process group) and then ends
  assert.notEqual(g.opts.detached, true);
  assert.equal(g.opts.windowsHide, true);
  assert.ok(g.args.includes(path.join(s.dir, GUARD_FILE)), 'it runs from Gel\'s data folder, not the app folder an update replaces');
  // Which Gel hid it and how auto-hide was, so whichever watcher is there can put it back
  const [token, pid, autohide] = fs.readFileSync(path.join(s.dir, GUARD_TOKEN), 'utf8').split(' ');
  assert.match(token, /^[0-9a-f]{16}$/);
  assert.equal(pid, '4242');
  assert.equal(autohide, '0');
  assert.deepEqual(g.args.slice(-7), ['-GelPid', '4242', '-AutoHide', '0', '-Token', token, '-Hop']);
  assert.ok(fs.existsSync(path.join(s.dir, GUARD_FILE)));
  await s.tb.enable();
  assert.deepEqual(s.original().taskbarHide, { autohide: 0 }, 'turning it on twice keeps the first saved state');
  assert.equal(s.spawned.length, 1, 'and one watcher');
  assert.ok(s.timers.some(t => t.live && t.ms === 5000), 'Gel re-checks every few seconds');
});

test('turning it off puts the taskbar back exactly and stops the watcher', async () => {
  const s = setup();
  await s.tb.enable();
  await s.tb.disable();
  assert.equal(s.tb.on(), false);
  assert.deepEqual(s.calls.filter(c => c[0] === 'taskbar-hide').at(-1)[1], { hide: false, autohide: 0 });
  assert.equal(s.bar().visible, 3);
  assert.equal(fs.existsSync(path.join(s.dir, GUARD_TOKEN)), false);
  assert.equal(s.original().taskbarHide, undefined);
  assert.equal(s.timers.filter(t => t.live).length, 0);
  await s.tb.disable();
  assert.equal(s.calls.filter(c => c[0] === 'taskbar-hide').length, 2, 'turning it off again does nothing');
  assert.equal(fs.existsSync(path.join(s.dir, GUARD_TOKEN)), false, 'the watcher is told to stand down');
});

test('show taskbar for a moment: it comes up over your windows, and goes once your mouse has left it', async () => {
  let near = false;
  const s = setup({ near: () => near });
  await s.tb.enable();
  let now = 1000000;
  s.tb._clock(() => now);
  await s.tb.peek();
  assert.deepEqual(s.calls.filter(c => c[0] === 'taskbar-hide').at(-1)[1], { hide: false, autohide: 1 }, 'auto-hide stays on, so windows are not pushed up');
  assert.deepEqual(s.calls.filter(c => c[0] === 'keys').at(-1)[1], { name: 'taskbar' }, 'and Windows brings it up');
  const step = async ms => { now += ms; const t = s.timers.filter(x => x.live && x.ms === 400).at(-1); t.live = false; await t.fn(); };
  near = true;
  await step(400);
  await step(5000);
  assert.deepEqual(s.calls.filter(c => c[0] === 'taskbar-hide').at(-1)[1], { hide: false, autohide: 1 }, 'still up while the mouse is on it');
  near = false;
  await step(400);
  await step(1000);
  assert.equal(s.calls.filter(c => c[0] === 'taskbar-hide').at(-1)[1].hide, false, 'a moment to come back');
  await step(1200);
  assert.deepEqual(s.calls.filter(c => c[0] === 'taskbar-hide').at(-1)[1], { hide: true, autohide: 1 }, 'gone again');
  assert.equal(s.timers.filter(x => x.live && x.ms === 400).length, 0);
});

test('the tray button brings the taskbar up at its tray icons', async () => {
  const s = setup({ near: () => false });
  await s.tb.enable();
  await s.tb.tray();
  assert.deepEqual(s.calls.filter(c => c[0] === 'keys').at(-1)[1], { name: 'tray' });
  const s2 = setup();
  assert.equal(await s2.tb.tray(), false, 'only while the island is the taskbar');
});

test('clicking an app: opens it, brings it forward, or minimises it when it is already in front', async () => {
  const SP = `131\tRave Love\tC:\\WindowsApps\\Spotify.exe\t${SPOTIFY}\t0\t1`;
  const s = setup({ windows: SP });
  const dock = await s.tb.dock();
  const discord = dock.find(d => d.name === 'Discord');
  const spotify = dock.find(d => d.name === 'Spotify');
  assert.equal(discord.icon, 'data:image/png;base64,AAA');
  assert.equal(spotify.icon, 'data:image/png;base64,AAA', 'an open Store app not pinned still gets an icon');
  assert.equal(spotify.name, 'Spotify', "named from Windows' list of apps, not the window title");
  assert.deepEqual(await s.tb.act(discord.id), { ok: true, did: 'open' });
  assert.deepEqual(s.opened, [`${DIR}\\Discord.lnk`]);
  assert.deepEqual(await s.tb.act(spotify.id), { ok: true, did: 'minimize' });
  assert.deepEqual(s.calls.find(c => c[0] === 'minimize')[1], { hwnd: 131 });
  assert.deepEqual(await s.tb.act('nope'), { ok: false });
  assert.deepEqual(await s.tb.act('p99'), { ok: false });
});

test('a window that closed before the click: no error, the page refreshes the dock', async () => {
  const s = setup({ windows: '77\tGone soon\tC:\\Apps\\thing.exe\t\t0\t0', answers: { focus: false } });
  await s.tb.dock();
  assert.deepEqual(await s.tb.act('w77'), { ok: false, gone: true });
});

test('a pinned Store app that is not open starts through Windows, by its checked app id', async () => {
  const s = setup({ raw: { dir: DIR, lnks: [], favorites: u16(SPOTIFY).toString('base64'), apps: APPS } });
  const dock = await s.tb.dock();
  assert.deepEqual(dock.map(d => [d.id, d.name, d.running]), [['p0', 'Spotify', false]]);
  assert.deepEqual(await s.tb.act('p0'), { ok: true, did: 'open' });
  assert.deepEqual(s.calls.find(c => c[0] === 'launch')[1], { aumid: SPOTIFY });
});

test('only the four fixed keys go to Windows', async () => {
  const s = setup({ answers: { keys: true } });
  for (const name of ['start', 'quick', 'notifications', 'desktop']) assert.deepEqual(await s.tb.key(name), { ok: true });
  for (const name of ['r', 'run', '', null, 'constructor', 'toString']) assert.deepEqual(await s.tb.key(name), { ok: false });
  assert.deepEqual(s.calls.filter(c => c[0] === 'keys').map(c => c[1].name), ['start', 'quick', 'notifications', 'desktop']);
});

test('if putting the taskbar back fails, the watcher is left running so it still comes back', async () => {
  const s = setup();
  await s.tb.enable();
  s.failHide();
  assert.equal(await s.tb.disable(), false);
  assert.equal(fs.existsSync(path.join(s.dir, GUARD_TOKEN)), true, 'the watcher still has its say');
  assert.deepEqual(s.original().taskbarHide, { autohide: 0 }, 'and the saved state stays for next time');
});

test('the 5-second check re-hides a taskbar that came back, but not while it is shown on purpose', async () => {
  const s = setup();
  await s.tb.enable();
  const check = () => s.timers.filter(t => t.live && t.ms === 5000).at(-1);
  s.setBar({ visible: 1, keeping: false });
  const before = s.calls.filter(c => c[0] === 'taskbar-hide').length;
  await check().fn();
  assert.equal(s.calls.filter(c => c[0] === 'taskbar-hide').length, before + 1);
  assert.ok(check(), 'and checks again');
  await s.tb.peek(10000);
  const during = s.calls.filter(c => c[0] === 'taskbar-hide').length;
  await check().fn();
  assert.equal(s.calls.filter(c => c[0] === 'taskbar-hide').length, during, 'peeking: left alone');
});

test('switching on and off quickly ends the way it was last asked', async () => {
  const s = setup();
  const a = s.tb.enable();
  const b = s.tb.disable();
  await Promise.all([a, b]);
  assert.equal(s.tb.on(), false);
  assert.equal(s.bar().visible, 3, 'the taskbar is showing');
  assert.equal(s.original().taskbarHide, undefined);
  assert.equal(fs.existsSync(path.join(s.dir, GUARD_TOKEN)), false, 'and the watcher stands down');
});

test("Vyro has Gel's own picture of its icon: pinned, just open, and when it wants attention", async () => {
  const { ownIcon } = require('../desktop/app-icons');
  const EXE = 'C:\\Users\\moong\\AppData\\Local\\Programs\\VYRO\\VYRO.exe';
  const isOwn = f => /[\\/]desktop[\\/]icons[\\/]vyro\.png$/.test(f);
  // Pinned (its shortcut)
  const s = setup({ raw: { dir: DIR, lnks: ['VYRO.lnk'], favorites: null, apps: [] }, link: () => ({ target: EXE, args: '', icon: EXE }) });
  const [pinned] = await s.tb.dock();
  assert.equal(pinned.name, 'VYRO');
  assert.equal(pinned.icon, 'data:image/png;base64,BBB');
  assert.equal(s.iconAsks.length, 0, "Windows' icon for it isn't used");
  assert.ok(s.imageAsks.length === 1 && isOwn(s.imageAsks[0]));
  // Open and flashing, not pinned
  const o = setup({ raw: { dir: DIR, lnks: [], favorites: null, apps: [] }, windows: `77\tVYRO\t${EXE}\tapp.vyro.desktop\t0\t0\t1` });
  const open = (await o.tb.dock()).find(i => /vyro/i.test(i.name));
  assert.equal(open.icon, 'data:image/png;base64,BBB');
  const [wants] = await o.tb.attention();
  assert.equal(wants.icon, 'data:image/png;base64,BBB');
  assert.ok(o.imageAsks.every(isOwn));
  // Only Vyro itself
  assert.equal(ownIcon('app.vyro.desktop').name, 'VYRO');
  assert.equal(ownIcon('', EXE).name, 'VYRO');
  for (const other of ['', null, undefined, 'com.squirrel.Discord.Discord', 'C:\\Games\\notvyro.exe', 'C:\\VYRO\\Uninstall VYRO.exe', 'app.vyro.desktop.evil']) assert.equal(ownIcon(other), null, String(other));
  // The picture is there, and see-through at its corners
  const png = fs.readFileSync(ownIcon('app.vyro.desktop').file);
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [128, 128, 6]);
  assert.ok(png.length < 60000, `${png.length} bytes`);
});

test("a shortcut's icon comes from its own icon file or program, not from a library of icons", async () => {
  const s = setup({
    raw: { dir: DIR, lnks: ['Windows PowerShell 5.1.lnk', 'Discord.lnk'], favorites: null, apps: APPS },
    link: p => (/PowerShell/.test(p)
      ? { target: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', icon: '%SystemRoot%\\system32\\imageres.dll' }
      : { target: 'C:\\Users\\moong\\AppData\\Local\\Discord\\Update.exe', args: '--processStart Discord.exe', icon: 'C:\\Users\\moong\\AppData\\Local\\Discord\\app.ico' }),
    noIcon: /\\Discord\\Discord\.exe$/,
  });
  await s.tb.dock();
  // An .ico file is read as a picture (asking Windows for its icon gives the icon of .ico files)
  assert.ok(s.imageAsks.includes('C:\\Users\\moong\\AppData\\Local\\Discord\\app.ico'));
  assert.deepEqual(s.iconAsks, ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']);
});

test("a shortcut whose icon file has gone, or can't be read, shows its program's icon instead", async () => {
  const opera = 'C:\\Users\\moong\\AppData\\Local\\Programs\\Opera GX\\opera.exe';
  const custom = 'C:\\Users\\moong\\AppData\\Roaming\\Opera Software\\Opera GX Stable\\Default\\Opera Custom Icon.ico';
  for (const how of ['gone', 'unreadable']) {
    const s = setup({
      link: () => ({ target: opera, icon: '%APPDATA%\\Opera Software\\Opera GX Stable\\Default\\Opera Custom Icon.ico' }),
      env: { APPDATA: 'C:\\Users\\moong\\AppData\\Roaming' },
      exists: p => !(how === 'gone' && p === custom),
      noImage: how === 'unreadable' ? /Custom Icon\.ico$/ : null,
    });
    const items = await s.tb.dock();
    assert.equal(items[0].icon, 'data:image/png;base64,AAA', how);
    assert.deepEqual(s.iconAsks, [opera], how);
  }
  // A program that isn't there any more isn't asked for (Windows would give a blank page)
  const s = setup({ link: () => ({ target: 'C:\\Gone\\app.exe' }), exists: p => p !== 'C:\\Gone\\app.exe' });
  await s.tb.dock();
  assert.equal(s.iconAsks.includes('C:\\Gone\\app.exe'), false);
});

test('middle-click on an open app that is not pinned starts another of the same program', async () => {
  const s = setup({ windows: '88\tNotes\tC:\\Apps\\notes.exe\t\t0\t0' });
  await s.tb.dock();
  assert.deepEqual(await s.tb.act('w88', 'new'), { ok: true, did: 'open' });
  assert.deepEqual(s.opened, ['C:\\Apps\\notes.exe']);
});

test('the pinned list is read ahead and refreshed in the background, so the dock opens at once', async () => {
  const s = setup();
  await s.tb.enable();
  await new Promise(r => setImmediate(r));
  assert.equal(s.calls.filter(c => c[0] === 'pins-raw').length, 1, 'read when the mode goes on');
  await s.tb.dock();
  assert.equal(s.calls.filter(c => c[0] === 'pins-raw').length, 1, 'and not again straight away');
});

test('an icon path written with %folders% is filled in first', async () => {
  const s = setup({ link: () => ({ target: 'C:\\Apps\\a.exe', icon: '%LocalAppData%\\Discord\\app.ico' }), env: { LOCALAPPDATA: 'C:\\Users\\moong\\AppData\\Local' } });
  await s.tb.dock();
  assert.ok(s.imageAsks.includes('C:\\Users\\moong\\AppData\\Local\\Discord\\app.ico'));
});

test('a new watcher each time the mode goes on, and the old one is told it is no longer wanted', async () => {
  const s = setup();
  await s.tb.enable();
  const first = fs.readFileSync(path.join(s.dir, GUARD_TOKEN), 'utf8');
  await s.tb.disable();
  await s.tb.enable();
  const second = fs.readFileSync(path.join(s.dir, GUARD_TOKEN), 'utf8');
  assert.notEqual(first, second);
  assert.equal(s.spawned.length, 2);
});

test("with Gel's watchdog already watching, it keeps an eye on the taskbar too: no second PowerShell", async () => {
  const s = setup({ keeper: () => 'ready' });
  await s.tb.enable();
  assert.equal(s.spawned.length, 0);
  assert.match(fs.readFileSync(path.join(s.dir, GUARD_TOKEN), 'utf8'), /^[0-9a-f]{16} 4242 0$/);
  await s.tb.disable();
  assert.equal(fs.existsSync(path.join(s.dir, GUARD_TOKEN)), false, 'and it is told the taskbar is back');
});

test('the watchdog still starting: Gel waits for it a little, then starts its own watcher if it never comes', async () => {
  let k = 'starting';
  const s = setup({ keeper: () => k });
  await s.tb.enable();
  assert.equal(s.spawned.length, 0);
  const run = () => { const t = s.timers.find(x => x.live && x.ms === 250); if (t) { t.live = false; t.fn(); } return !!t; };
  for (let i = 0; i < 8; i++) run();
  k = 'ready';
  run();
  assert.equal(s.spawned.length, 0, 'the watchdog came');
  assert.equal(run(), false, 'and Gel stops waiting');
  const t = setup({ keeper: () => 'starting' });
  await t.tb.enable();
  let n = 0;
  while ((() => { const x = t.timers.find(y => y.live && y.ms === 250); if (x) { x.live = false; x.fn(); } return !!x; })()) n++;
  assert.ok(n >= 30 && n <= 50, `about 10 seconds (${n} checks)`);
  assert.equal(t.spawned.length, 1, 'no watchdog: its own watcher as before');
});

test('if the watchdog goes away while the taskbar is hidden, Gel starts its own watcher at the next check', async () => {
  let k = 'ready';
  const s = setup({ keeper: () => k });
  await s.tb.enable();
  k = 'gone';
  await s.timers.find(t => t.live && t.ms === 5000).fn();
  assert.equal(s.spawned.length, 1);
  await s.timers.filter(t => t.live && t.ms === 5000).at(-1).fn();
  assert.equal(s.spawned.length, 1, 'once');
});

test('turned off while waiting for the watchdog: nothing is started later', async () => {
  const s = setup({ keeper: () => 'starting' });
  await s.tb.enable();
  await s.tb.disable();
  assert.equal(s.timers.filter(t => t.live).length, 0);
  assert.equal(s.spawned.length, 0);
});

test("the watcher's script stands down when its token goes and starts itself again on its own", () => {
  const { GUARD_SCRIPT } = require('../desktop/taskbar');
  assert.match(GUARD_SCRIPT, /\[switch\]\$Hop/);
  assert.match(GUARD_SCRIPT, /Start-Process/);
  assert.match(GUARD_SCRIPT, /WaitForExit\(1000\)/);
  assert.match(GUARD_SCRIPT, new RegExp(GUARD_TOKEN.replace('.', '\\.')));
  assert.equal(/[^\x09\x0a\x0d\x20-\x7e]/.test(GUARD_SCRIPT), false, 'plain ASCII for Windows PowerShell');
});

// ---------- A full taskbar: windows, your own pins, menus ----------
const WINS = [
  `131\tRave Love\tC:\\WindowsApps\\Spotify.exe\t${SPOTIFY}\t0\t0\t0\t300,400`,
  '201\tgeneral | Discord\tC:\\Users\\moong\\AppData\\Local\\Discord\\app-1.0\\Discord.exe\t\t0\t0\t1\t2400,500',
  '301\tDownloads\tC:\\Windows\\explorer.exe\t\t0\t0\t0\t500,500',
  '302\tPictures\tC:\\Windows\\explorer.exe\t\t1\t0\t0\t2500,800',
  '401\tNotes\tC:\\Apps\\notes.exe\t\t0\t1\t0\t2600,300',
].join('\n');
const pinsDir = { dir: DIR, lnks: ['Discord.lnk', 'File Explorer.lnk'], favorites: null, apps: APPS };
const linkFor = p => (/Discord/.test(p) ? { target: 'C:\\Users\\moong\\AppData\\Local\\Discord\\Update.exe' } : { target: 'C:\\Windows\\explorer.exe' });

test('the windows list also says which windows want attention and where they are', () => {
  const w = parseWindows(WINS);
  assert.equal(w[1].attention, true);
  assert.equal(w[0].attention, false);
  assert.deepEqual(w[1].at, { x: 2400, y: 500 });
  assert.deepEqual(parseWindows('5\tA\tC:\\a.exe\t\t0\t0')[0].attention, false, 'older helpers without the extra columns still work');
});

test('an app that wants attention is marked, and its windows are listed for previews', async () => {
  const s = setup({ windows: WINS, raw: pinsDir, link: linkFor });
  const dock = await s.tb.dock();
  const discord = dock.find(d => d.name === 'Discord');
  assert.equal(discord.attention, true);
  const ex = dock.find(d => d.name === 'File Explorer');
  assert.equal(ex.count, 2);
  assert.deepEqual(s.tb.windowsOf(ex.id).map(w => [w.index, w.hwnd, w.title, w.minimized]), [[0, 301, 'Downloads', false], [1, 302, 'Pictures', true]]);
  assert.deepEqual(s.tb.windowsOf('nope'), []);
});

test('the open apps on the screen you are using come first', async () => {
  const s = setup({ windows: WINS, raw: pinsDir, link: linkFor });
  const left = await s.tb.dock({ near: { x: 0, y: 0, width: 1920, height: 1080 } });
  assert.deepEqual(left.filter(d => !d.pinned).map(d => d.name), ['Spotify', 'Notes']);
  const right = await s.tb.dock({ near: { x: 1920, y: 0, width: 1366, height: 768 } });
  assert.deepEqual(right.filter(d => !d.pinned).map(d => d.name), ['Notes', 'Spotify']);
  assert.deepEqual(right.filter(d => d.pinned).map(d => d.name), ['Discord', 'File Explorer'], 'pins keep their order');
});

test('clicking an app with several windows goes to the one on your screen; a preview goes to that window', async () => {
  const s = setup({ windows: WINS, raw: pinsDir, link: linkFor });
  const ex = (await s.tb.dock()).find(d => d.name === 'File Explorer');
  await s.tb.act(ex.id, 'click', { near: { x: 1920, y: 0, width: 1366, height: 1080 } });
  assert.deepEqual(s.calls.filter(c => c[0] === 'focus').at(-1)[1], { hwnd: 302 });
  assert.deepEqual(await s.tb.act(ex.id, 'focus', { index: 0 }), { ok: true, did: 'focus' });
  assert.deepEqual(s.calls.filter(c => c[0] === 'focus').at(-1)[1], { hwnd: 301 });
  assert.deepEqual(await s.tb.act(ex.id, 'focus', { index: 9 }), { ok: false });
});

test('closing one window, or all of an app', async () => {
  const s = setup({ windows: WINS, raw: pinsDir, link: linkFor });
  const ex = (await s.tb.dock()).find(d => d.name === 'File Explorer');
  assert.deepEqual(await s.tb.act(ex.id, 'close', { index: 1 }), { ok: true, did: 'close' });
  assert.deepEqual(s.calls.filter(c => c[0] === 'close-window').map(c => c[1]), [{ hwnd: 302 }]);
  assert.deepEqual(await s.tb.act(ex.id, 'closeAll'), { ok: true, did: 'close' });
  assert.deepEqual(s.calls.filter(c => c[0] === 'close-window').map(c => c[1].hwnd), [302, 302, 301]);
});

test('your own pins: pin an open app, unpin, move, and back to the Windows pins', async () => {
  const s = setup({ windows: WINS, raw: pinsDir, link: linkFor });
  let dock = await s.tb.dock();
  const notes = dock.find(d => d.name === 'Notes');
  assert.deepEqual(await s.tb.act(notes.id, 'pin'), { ok: true, did: 'pin' });
  dock = await s.tb.dock();
  assert.deepEqual(dock.filter(d => d.pinned).map(d => d.name), ['Discord', 'File Explorer', 'Notes']);
  const saved = JSON.parse(fs.readFileSync(path.join(s.dir, 'dock.json'), 'utf8'));
  assert.deepEqual(saved.pins.at(-1), { kind: 'exe', path: 'C:\\Apps\\notes.exe', name: 'Notes' });
  const spotify = dock.find(d => d.name === 'Spotify');
  await s.tb.act(spotify.id, 'pin');
  dock = await s.tb.dock();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.dir, 'dock.json'), 'utf8')).pins.at(-1), { kind: 'app', aumid: SPOTIFY, name: 'Spotify' });
  const ex = dock.find(d => d.name === 'File Explorer');
  assert.deepEqual(await s.tb.act(ex.id, 'unpin'), { ok: true, did: 'unpin' });
  dock = await s.tb.dock();
  assert.deepEqual(dock.filter(d => d.pinned).map(d => d.name), ['Discord', 'Notes', 'Spotify']);
  assert.ok(dock.some(d => !d.pinned && d.name === 'Downloads'), 'its open windows are still in the dock');
  const sp = dock.find(d => d.pinned && d.name === 'Spotify');
  assert.deepEqual(await s.tb.move(sp.id, 0), { ok: true });
  dock = await s.tb.dock();
  assert.deepEqual(dock.filter(d => d.pinned).map(d => d.name), ['Spotify', 'Discord', 'Notes']);
  assert.deepEqual(await s.tb.move('w999', 0), { ok: false });
  await s.tb.resetPins();
  dock = await s.tb.dock();
  assert.deepEqual(dock.filter(d => d.pinned).map(d => d.name), ['Discord', 'File Explorer']);
});

test("an open app that's already pinned can't be pinned twice, and a pin that isn't there can't be unpinned", async () => {
  const s = setup({ windows: WINS, raw: pinsDir, link: linkFor });
  const dock = await s.tb.dock();
  assert.deepEqual(await s.tb.act(dock.find(d => d.name === 'Discord').id, 'pin'), { ok: false });
  assert.deepEqual(await s.tb.act(dock.find(d => d.name === 'Notes').id, 'unpin'), { ok: false });
  assert.deepEqual(await s.tb.act(dock.find(d => d.name === 'Notes').id, 'dance'), { ok: false });
});

test('a pinned program that is not open starts when clicked', async () => {
  const s = setup({ windows: '', raw: pinsDir, link: linkFor });
  fs.writeFileSync(path.join(s.dir, 'dock.json'), JSON.stringify({ pins: [{ kind: 'exe', path: 'C:\\Apps\\notes.exe', name: 'Notes' }, { kind: 'exe', path: 'notes.exe' }, { kind: 'bogus' }] }));
  const dock = await s.tb.dock();
  assert.deepEqual(dock.map(d => d.name), ['Notes'], 'only real entries');
  assert.deepEqual(await s.tb.act(dock[0].id), { ok: true, did: 'open' });
  assert.deepEqual(s.opened, ['C:\\Apps\\notes.exe']);
});

test('Search and Task view are keys too', async () => {
  const s = setup();
  for (const k of ['search', 'taskview']) assert.deepEqual(await s.tb.key(k), { ok: true });
});

test('attention: each app that starts wanting you is reported once, with its name and icon', async () => {
  let wins = WINS;
  const s = setup({ windows: null, raw: pinsDir, link: linkFor, answers: { windows: null } });
  s.tb._windows(() => wins);
  assert.deepEqual((await s.tb.attention()).map(a => a.name), ['Discord']);
  assert.equal((await s.tb.attention()).length, 0, 'not again while it still flashes');
  wins = WINS.replace('\t0\t0\t1\t2400,500', '\t0\t0\t0\t2400,500');
  assert.equal((await s.tb.attention()).length, 0);
  wins = WINS;
  const again = await s.tb.attention();
  assert.equal(again.length, 1, 'but again if it flashes again later');
  assert.equal(again[0].icon, 'data:image/png;base64,AAA');
});
