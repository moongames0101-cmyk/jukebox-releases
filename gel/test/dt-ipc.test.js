const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { registerDesktop, photoType } = require('../desktop/ipc');
const S = require('../desktop/settings');

const APP_DIR = path.join(__dirname, '..');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);
const PNG2 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 9)]);

let root, userData, appData, localAppData, handlers, sent, calls, registry, ttb, liveCalls, liveState, startup, opened, desktop, startupShortcut;

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
const call = (ch, ...args) => handlers[ch]({ sender: {} }, ...args);
const named = cmd => calls.filter(c => c.cmd === cmd);
const ttbFile = () => path.join(localAppData, 'Packages', 'Tb.Family_abc', 'RoamingState', 'settings.json');

// A pretend Windows: a registry, a wallpaper and TranslucentTB, all in memory.
function fakeHelper() {
  return {
    running: () => true,
    stop: () => {},
    call: async (cmd, args = {}) => {
      calls.push({ cmd, args: JSON.parse(JSON.stringify(args)) });
      switch (cmd) {
        case 'reg-get': return args.items.map(it => Object.assign({ path: it.path, name: it.name }, registry[`${it.path}|${it.name}`] || { kind: null, value: null }));
        case 'reg-set':
          for (const it of args.items) {
            if (it.kind == null) delete registry[`${it.path}|${it.name}`];
            else registry[`${it.path}|${it.name}`] = { kind: it.kind, value: it.value };
          }
          return true;
        case 'set-wallpaper':
          registry[`${S.KEY.desktop}|WallPaper`] = { kind: 'String', value: args.path };
          return true;
        case 'clear-wallpaper':
          registry[`${S.KEY.desktop}|WallPaper`] = { kind: 'String', value: '' };
          return true;
        case 'broadcast': case 'refresh-wallpaper': return true;
        case 'desktop-mode': return 'raised';
        case 'ttb': return Object.assign({}, ttb);
        case 'ttb-launch':
          ttb.running = true;
          if (args.exe) Object.assign(ttb, { installed: true, exe: args.exe });
          return true;
        case 'ttb-stop':
          if (ttb.exe && ttb.exe === args.exe) ttb.running = false;
          return 1;
        case 'ttb-startup': startupShortcut = args.on ? args.exe : null; return !!args.on;
        case 'media-control': return { ok: true };
        case 'volume': return { ok: true, level: args.level == null ? 0.5 : args.level, muted: false };
        case 'pins-raw': return { dir: '', lnks: [], favorites: null, apps: [{ name: 'Discord', id: 'com.squirrel.Discord.Discord' }, { name: 'Spotify', id: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify' }] };
        case 'app-logo': return null;
        case 'launch-app': return true;
        case 'foreground': return 655360;
        case 'discord-reply': return { ok: true };
        default: throw new Error(`unexpected ${cmd}`);
      }
    },
  };
}

function fakeLive() {
  return {
    start: async cfg => { liveCalls.push(['start', cfg]); liveState = { on: true, running: true, screens: 2, mode: 'raised', error: null, paused: false }; return liveState; },
    stop: async () => { liveCalls.push(['stop']); liveState = { on: false, running: false, screens: 0, mode: null, error: null, paused: false }; },
    pause: on => { liveCalls.push(['pause', on]); liveState = Object.assign({}, liveState, { paused: on }); },
    state: () => liveState,
    wanted: () => liveState.on,
  };
}

let islandLog = [];
function fakeIsland() {
  return {
    start: async () => { islandLog.push('start'); },
    stop: async () => { islandLog.push('stop'); },
    drop: () => { islandLog.push('drop'); },
    refresh: () => { islandLog.push('refresh'); },
    hit: (rect, sender) => { islandLog.push(['hit', rect].concat(sender && sender.n ? [sender.n] : [])); },
    screenOf: sender => (sender && sender.screen) || null,
    popup: (kind, data) => { islandLog.push(['popup', kind, data]); },
    tell: data => { islandLog.push(['tell', data]); },
    typing: (on, sender) => { islandLog.push(['typing', on].concat(sender && sender.n ? [sender.n] : [])); return true; },
    state: () => ({ shown: true, hidden: false, bounds: null, screenId: '1' }),
  };
}

function register(extra = {}) {
  handlers = {};
  desktop = registerDesktop(Object.assign({
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; }, on: (ch, fn) => { handlers[ch] = fn; } },
    app: {
      getPath: () => userData,
      getLoginItemSettings: () => ({ openAtLogin: startup }),
      setLoginItemSettings: o => { startup = o.openAtLogin; },
    },
    shell: { openExternal: async url => { opened.push(url); } },
    getWin: () => ({ isDestroyed: () => false, webContents: { send: (ch, msg) => sent.push([ch, msg]) } }),
    appDir: APP_DIR,
    platform: 'win32',
    osRelease: '10.0.26100',
    appData,
    localAppData,
    helper: fakeHelper(),
    live: fakeLive(),
    vendorDir: path.join(root, 'no-vendor'),
    island: fakeIsland(),
    setTimer: () => 0,
    clearTimer: () => {},
  }, extra));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-desktop-'));
  userData = path.join(root, 'userData');
  appData = path.join(root, 'Roaming');
  localAppData = path.join(root, 'Local');
  write(path.join(appData, 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper'), 'the old wallpaper');
  write(path.join(root, 'Pictures', 'beach.jpg'), 'beach');
  registry = {
    [`${S.KEY.desktop}|WallPaper`]: { kind: 'String', value: path.join(root, 'Pictures', 'beach.jpg') },
    [`${S.KEY.desktop}|WallpaperStyle`]: { kind: 'String', value: '6' },
    [`${S.KEY.personalize}|AppsUseLightTheme`]: { kind: 'DWord', value: 1 },
    [`${S.KEY.personalize}|SystemUsesLightTheme`]: { kind: 'DWord', value: 1 },
    [`${S.KEY.accent}|AccentColorMenu`]: { kind: 'DWord', value: S.abgr('0078D4') },
    [`${S.KEY.advanced}|TaskbarAl`]: { kind: 'DWord', value: 1 },
  };
  ttb = { installed: false, running: false, store: false, family: null, appId: null, exe: null };
  calls = []; sent = []; liveCalls = []; opened = [];
  liveState = { on: false, running: false, screens: 0, mode: null, error: null, paused: false };
  startup = false;
  startupShortcut = null;
  islandLog = [];
  register();
});

const reg = (key, name) => (registry[`${key}|${name}`] || {}).value;

test('a still wallpaper is saved, set to fill the screen, and the old one is kept to put back', async () => {
  const res = await call('desktop:apply', { name: 'Gel Glass', wallpaper: { still: PNG, motion: 'still' } });
  assert.equal(res.ok, true, res.message);
  assert.equal(res.message, '"Gel Glass" is on your desktop.');
  const set = named('set-wallpaper')[0].args.path;
  assert.ok(set.startsWith(path.join(userData, 'desktop', 'wallpaper')));
  assert.deepEqual(fs.readFileSync(set), PNG);
  assert.equal(reg(S.KEY.desktop, 'WallpaperStyle'), '10');
  const orig = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'original.json'), 'utf8'));
  assert.equal(orig.wallpaper.values.find(v => v.name === 'WallpaperStyle').value, '6');
  assert.equal(fs.readFileSync(orig.wallpaper.backup, 'utf8'), 'the old wallpaper');
  assert.equal(liveCalls.length, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'live.json'), 'utf8')).on, false);

  // Applying again keeps the first copy of how things were, not Gel's own values
  await call('desktop:apply', { name: 'Again', wallpaper: { still: PNG2, motion: 'still' } });
  assert.equal(named('reg-get').length, 1);
  const orig2 = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'original.json'), 'utf8'));
  assert.equal(orig2.wallpaper.values.find(v => v.name === 'WallpaperStyle').value, '6');
  assert.equal(fs.readdirSync(path.join(userData, 'desktop', 'wallpaper')).length, 2, 'old pictures are tidied up');
});

test('an animated wallpaper starts behind the icons with its own picture and settings', async () => {
  const res = await call('desktop:apply', {
    name: 'Sakura Moon',
    wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'petals', colors: ['FF8FB8'], glow: ['FF8FB8', 'C69BFF', 'DF95DB'], amount: 0.6, speed: 1.2, clock: true, bg: '2A1534' } },
  });
  assert.equal(res.ok, true, res.message);
  assert.equal(res.message, '"Sakura Moon" is on your desktop.');
  const [kind, cfg] = liveCalls.find(c => c[0] === 'start');
  assert.equal(kind, 'start');
  assert.deepEqual(fs.readFileSync(cfg.image), PNG2, 'the moving version has no frozen particles');
  assert.equal(cfg.effect, 'petals');
  assert.equal(cfg.clock, true);
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'live.json'), 'utf8'));
  assert.equal(saved.on, true);
  assert.equal(saved.config.image, cfg.image);
  assert.equal(desktop.keepsRunning(), true);
});

test('when Gel starts again it brings the animated wallpaper back', async () => {
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'snow', colors: ['FFFFFF'] } } });
  liveCalls = [];
  register();
  assert.equal(desktop.start(), true);
  await new Promise(r => setImmediate(r));
  assert.equal(liveCalls[0][0], 'start');
});

test('dark mode and the accent colour are written and Windows is told', async () => {
  const res = await call('desktop:apply', { name: 'x', windows: { mode: 'dark', accent: 'FF5FA2', accentBars: false, accentTitles: true } });
  assert.equal(res.ok, true, res.message);
  assert.equal(reg(S.KEY.personalize, 'AppsUseLightTheme'), 0);
  assert.equal(reg(S.KEY.accent, 'AccentColorMenu') >>> 0, S.abgr('FF5FA2') >>> 0);
  assert.equal(reg(S.KEY.dwm, 'ColorPrevalence'), 1);
  assert.deepEqual(named('broadcast').map(c => c.args.area), ['ImmersiveColorSet']);
  assert.match(res.steps[0].message, /dark mode and your accent colour/);
});

test('taskbar icons move left, and Windows 10 is told it needs Windows 11', async () => {
  const res = await call('desktop:apply', { name: 'x', taskbar: { glass: false, align: 'left' } });
  assert.equal(res.ok, true, res.message);
  assert.equal(reg(S.KEY.advanced, 'TaskbarAl'), 0);
  assert.ok(named('broadcast').some(c => c.args.area === 'TraySettings'));
  register({ osRelease: '10.0.19045' });
  registry[`${S.KEY.advanced}|TaskbarAl`] = { kind: 'DWord', value: 1 };
  const r10 = await call('desktop:apply', { name: 'x', taskbar: { glass: false, align: 'left' } });
  assert.match(r10.steps.find(s => s.area === 'align').message, /needs Windows 11/);
  assert.equal(reg(S.KEY.advanced, 'TaskbarAl'), 1);
});

test('the glass taskbar asks for TranslucentTB when it is missing', async () => {
  const res = await call('desktop:apply', { name: 'x', taskbar: { glass: true, look: 'acrylic', color: '0C0A1A73', solid: '0C0A1A', maximised: 'keep' } });
  assert.equal(res.ok, true, 'waiting is not a failure');
  const step = res.steps.find(s => s.area === 'taskbar');
  assert.deepEqual([step.waiting, step.need], [true, 'ttb-install']);
  assert.match(res.message, /TranslucentTB/);
  const st = await call('desktop:status');
  assert.equal(st.waiting, 'ttb-install');
  await call('desktop:ttb', 'get');
  assert.match(opened[0], /^ms-windows-store:\/\/pdp\/\?ProductId=9PF4KZ2VN4W9$/);
});

test('a fresh TranslucentTB is opened so you can press Agree, and Gel never writes its settings first', async () => {
  ttb = { installed: true, running: false, store: true, family: 'Tb.Family_abc', appId: 'App', exe: null };
  const res = await call('desktop:apply', { name: 'x', taskbar: { glass: true, look: 'acrylic', color: '0C0A1A73', solid: '0C0A1A', maximised: 'keep' } });
  const step = res.steps.find(s => s.area === 'taskbar');
  assert.deepEqual([step.waiting, step.need], [true, 'ttb-agree']);
  assert.deepEqual(named('ttb-launch')[0].args, { family: 'Tb.Family_abc', appId: 'App', exe: '' });
  assert.equal(fs.existsSync(ttbFile()), false, "TranslucentTB's welcome and licence screen is left for you");
  const orig = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'original.json'), 'utf8'));
  assert.deepEqual(orig.ttb, { existed: false, content: null, setUpByGel: true, bundled: false });
});

test('once TranslucentTB is set up, Gel writes its colours and keeps your own TranslucentTB settings', async () => {
  ttb = { installed: true, running: true, store: true, family: 'Tb.Family_abc', appId: 'App', exe: null };
  const mine = JSON.stringify({ hide_tray: true, desktop_appearance: { accent: 'clear', color: '#00000000' } });
  write(ttbFile(), mine);
  const res = await call('desktop:apply', { name: 'x', taskbar: { glass: true, look: 'blur', color: 'FF5FA266', solid: '0C0A1A', maximised: 'solid' } });
  assert.equal(res.ok, true, res.message);
  const now = JSON.parse(fs.readFileSync(ttbFile(), 'utf8'));
  assert.equal(now.hide_tray, true);
  assert.equal(now.desktop_appearance.accent, 'blur');
  assert.equal(now.desktop_appearance.color, '#FF5FA266');
  assert.equal(now.maximized_window_appearance.accent, 'opaque');
  assert.equal(named('ttb-launch').length, 0, 'already running, so it just notices');
  const orig = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'original.json'), 'utf8'));
  assert.deepEqual(orig.ttb, { existed: true, content: mine, setUpByGel: false });

  // Turning glass off puts your own TranslucentTB settings back
  await call('desktop:apply', { name: 'x', taskbar: { glass: false } });
  assert.equal(fs.readFileSync(ttbFile(), 'utf8'), mine);
});

test('back to normal puts every value, the wallpaper and TranslucentTB back as they were', async () => {
  ttb = { installed: true, running: true, store: true, family: 'Tb.Family_abc', appId: 'App', exe: null };
  await call('desktop:apply', { name: 'x', taskbar: { glass: true, look: 'acrylic', color: '0C0A1A73', solid: '0C0A1A', maximised: 'keep' } });
  write(ttbFile(), JSON.stringify({ language: 'en' }));
  await call('desktop:apply', {
    name: 'Gel Glass',
    wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'none' } },
    windows: { mode: 'dark', accent: 'FF5FA2', accentBars: true, accentTitles: true },
    taskbar: { glass: true, look: 'acrylic', color: '0C0A1A73', solid: '0C0A1A', maximised: 'keep', align: 'left' },
  });
  startup = true;
  const res = await call('desktop:restore');
  assert.equal(res.ok, true, res.message);
  assert.equal(reg(S.KEY.desktop, 'WallPaper'), path.join(root, 'Pictures', 'beach.jpg'));
  assert.equal(reg(S.KEY.desktop, 'WallpaperStyle'), '6');
  assert.equal(reg(S.KEY.desktop, 'TileWallpaper'), undefined, 'a value that was missing is removed again');
  assert.equal(reg(S.KEY.personalize, 'AppsUseLightTheme'), 1);
  assert.equal(reg(S.KEY.accent, 'AccentColorMenu') >>> 0, S.abgr('0078D4') >>> 0);
  assert.equal(reg(S.KEY.accent, 'AccentPalette'), undefined);
  assert.equal(reg(S.KEY.dwm, 'ColorPrevalence'), undefined);
  assert.equal(reg(S.KEY.advanced, 'TaskbarAl'), 1);
  assert.equal(JSON.parse(fs.readFileSync(ttbFile(), 'utf8')).desktop_appearance.accent, 'normal', 'Gel set TranslucentTB up, so it goes back to the normal look');
  assert.ok(liveCalls.some(c => c[0] === 'stop'));
  assert.equal(startup, false);
  assert.equal(fs.existsSync(path.join(userData, 'desktop', 'original.json')), false);
  assert.match(res.message, /TranslucentTB is still installed/);
});

test('back to normal uses the saved copy when the old wallpaper file is gone, and handles a plain colour', async () => {
  fs.unlinkSync(path.join(root, 'Pictures', 'beach.jpg'));
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, motion: 'still' } });
  await call('desktop:restore');
  assert.equal(reg(S.KEY.desktop, 'WallPaper'), path.join(userData, 'desktop', 'original-wallpaper.jpg'));

  registry[`${S.KEY.desktop}|WallPaper`] = { kind: 'String', value: '' };
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, motion: 'still' } });
  await call('desktop:restore');
  assert.equal(named('clear-wallpaper').length, 1);
});

test('one part failing does not stop the others, and the message says which', async () => {
  const h = fakeHelper();
  const real = h.call;
  h.call = async (cmd, args) => { if (cmd === 'set-wallpaper') throw new Error("Windows didn't take the new wallpaper."); return real(cmd, args); };
  register({ helper: h });
  const res = await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, motion: 'still' }, windows: { mode: 'dark' } });
  assert.equal(res.ok, false);
  assert.match(res.message, /^Wallpaper: Windows didn't take the new wallpaper\.$/);
  assert.equal(reg(S.KEY.personalize, 'AppsUseLightTheme'), 0, 'the colours still changed');
});

test('outside Windows nothing is touched', async () => {
  register({ platform: 'linux' });
  const res = await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, motion: 'still' } });
  assert.equal(res.preview, true);
  assert.equal(calls.length, 0);
  assert.equal(fs.existsSync(path.join(userData, 'desktop')), false);
  const st = await call('desktop:status');
  assert.equal(st.windows, false);
});

test('your own pictures are checked, stored once and read back by id only', async () => {
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50, 1)]);
  assert.equal(photoType(jpg), 'jpg');
  assert.equal(photoType(PNG), 'png');
  assert.equal(photoType(Buffer.from('RIFF0000WEBPVP8 ')), 'webp');
  assert.equal(photoType(Buffer.from('GIF89a......')), 'gif');
  assert.equal(photoType(Buffer.from('<svg></svg>')), null);
  const a = await call('desktop:save-photo', { name: 'me.jpg', bytes: jpg });
  assert.equal(a.ok, true);
  assert.match(a.id, /^mine:[0-9a-f]{40}\.jpg$/);
  const b = await call('desktop:save-photo', { name: 'again.jpg', bytes: jpg });
  assert.equal(b.id, a.id);
  const data = await call('desktop:photo-data', a.id);
  assert.deepEqual([data.ok, data.mime, Buffer.from(data.bytes).equals(jpg)], [true, 'image/jpeg', true]);
  assert.equal((await call('desktop:photo-data', 'mine:../../secrets.jpg')).ok, false);
  assert.equal((await call('desktop:save-photo', { bytes: Buffer.from('#!/bin/sh') })).ok, false);
});

test('the animated wallpaper can be paused and turned off from Gel', async () => {
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'stars' } } });
  await call('desktop:startup', true);
  assert.equal(startup, true);
  const paused = await call('desktop:live', 'pause');
  assert.equal(paused.state.paused, true);
  const off = await call('desktop:live', 'off');
  assert.equal(off.state.on, false);
  assert.equal(startup, false, 'nothing to start with Windows any more');
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'live.json'), 'utf8')).on, false);
  assert.equal(desktop.keepsRunning(), false);
});

test('only known Windows settings pages can be opened', async () => {
  assert.equal((await call('desktop:open-settings', 'colours')).ok, true);
  assert.equal(opened.pop(), 'ms-settings:colors');
  assert.equal((await call('desktop:open-settings', 'file:///C:/Windows/System32/cmd.exe')).ok, false);
});

test('screens are listed left to right with their names, and the preview can ask what is playing', async () => {
  const screen = {
    getPrimaryDisplay: () => ({ id: 7 }),
    getAllDisplays: () => [
      { id: 9, label: 'BenQ GL2450H', bounds: { x: 1920, y: 0 }, size: { width: 1920, height: 1080 }, scaleFactor: 1 },
      { id: 7, label: 'VG240Y S', bounds: { x: 0, y: 0 }, size: { width: 1280, height: 720 }, scaleFactor: 1.5 },
    ],
  };
  const h = fakeHelper();
  const real = h.call;
  h.call = async (cmd, args) => (cmd === 'media' ? { state: 'playing', title: 'Song', key: 'k', cover: { mime: 'image/png', data: 'AAAA' } } : real(cmd, args));
  register({ screen, helper: h });
  const list = await call('desktop:displays');
  assert.deepEqual(list.map(d => [d.id, d.label, d.primary, d.width, d.height]), [['7', 'VG240Y S', true, 1920, 1080], ['9', 'BenQ GL2450H', false, 1920, 1080]]);
  const m = await call('desktop:media');
  assert.equal(m.title, 'Song');
  assert.equal(m.cover, 'data:image/png;base64,AAAA');
  register({ platform: 'linux' });
  assert.deepEqual(await call('desktop:media'), { state: 'none' });
});

// ---------- The TranslucentTB that comes with Gel ----------
function withBundledTtb(version = '2026.2') {
  const vendor = path.join(root, 'vendor');
  write(path.join(vendor, 'translucenttb', 'TranslucentTB.exe'), `exe ${version}`);
  write(path.join(vendor, 'translucenttb', 'ExplorerTAP.dll'), `dll ${version}`);
  write(path.join(vendor, 'vendor.json'), JSON.stringify({ translucenttb: { version } }));
  register({ vendorDir: vendor });
  return path.join(localAppData, 'Gel', 'TranslucentTB');
}
const GLASS = { glass: true, look: 'acrylic', color: '0C0A1A73', solid: '0C0A1A', maximised: 'keep' };

test('on Windows 11 the glass taskbar uses the TranslucentTB that comes with Gel, with nothing to download', async () => {
  const home = withBundledTtb();
  const st = await call('desktop:status');
  assert.deepEqual([st.ttb.installed, st.ttb.bundled, st.ttb.bundledAvailable, st.ttb.settingsExists], [true, true, true, false]);
  const res = await call('desktop:apply', { name: 'x', taskbar: GLASS });
  const step = res.steps.find(s => s.area === 'taskbar');
  assert.deepEqual([step.waiting, step.need], [true, 'ttb-agree']);
  assert.match(step.message, /comes with Gel/);
  assert.equal(fs.readFileSync(path.join(home, 'TranslucentTB.exe'), 'utf8'), 'exe 2026.2', 'copied into Gel\'s own data folder');
  assert.equal(fs.existsSync(path.join(home, 'ExplorerTAP.dll')), true);
  assert.equal(fs.existsSync(path.join(home, 'settings.json')), false, 'its welcome and licence screen is still left for you');
  assert.equal(startupShortcut, path.join(home, 'TranslucentTB.exe'), 'it starts with Windows');
  assert.equal(named('ttb-launch')[0].args.exe, path.join(home, 'TranslucentTB.exe'));
  assert.equal(opened.length, 0, 'no Microsoft Store');
  const orig = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'original.json'), 'utf8'));
  assert.equal(orig.ttb.bundled, true);

  // You press Agree; TranslucentTB writes its settings. The next apply sets the colours.
  write(path.join(home, 'settings.json'), JSON.stringify({ language: 'en' }));
  const again = await call('desktop:apply', { name: 'x', taskbar: GLASS });
  assert.equal(again.ok, true, again.message);
  const now = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'));
  assert.deepEqual([now.language, now.desktop_appearance.accent], ['en', 'acrylic']);
  assert.equal(named('ttb-launch').length, 1, 'already running, so it just reloads');
});

test("a Gel update with a newer TranslucentTB swaps it in and keeps its settings", async () => {
  let home = withBundledTtb('2026.2');
  await call('desktop:apply', { name: 'x', taskbar: GLASS });
  write(path.join(home, 'settings.json'), JSON.stringify({ language: 'en' }));
  home = withBundledTtb('2026.3');
  const res = await call('desktop:apply', { name: 'x', taskbar: GLASS });
  assert.equal(res.ok, true, res.message);
  assert.ok(named('ttb-stop').length >= 1, 'the old one is closed first');
  assert.equal(fs.readFileSync(path.join(home, 'TranslucentTB.exe'), 'utf8'), 'exe 2026.3');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8')).language, 'en');
  assert.equal(named('ttb-launch').length, 2, 'and the new one started');
});

test("back to normal closes Gel's TranslucentTB and takes it out of start-up", async () => {
  const home = withBundledTtb();
  await call('desktop:apply', { name: 'x', taskbar: GLASS });
  write(path.join(home, 'settings.json'), JSON.stringify({}));
  await call('desktop:apply', { name: 'x', taskbar: GLASS });
  const res = await call('desktop:restore');
  assert.equal(res.ok, true, res.message);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8')).desktop_appearance.accent, 'normal');
  assert.equal(ttb.running, false);
  assert.equal(startupShortcut, null);
  assert.doesNotMatch(res.message, /still installed/);
});

test('your own TranslucentTB from the Store comes first, and Windows 10 still uses the Store', async () => {
  withBundledTtb();
  ttb = { installed: true, running: false, store: true, family: 'Tb.Family_abc', appId: 'App', exe: null };
  const st = await call('desktop:status');
  assert.equal(st.ttb.bundled, undefined);
  assert.equal(st.ttb.store, true);

  ttb = { installed: false, running: false, store: false, family: null, appId: null, exe: null };
  register({ vendorDir: path.join(root, 'vendor'), osRelease: '10.0.19045' });
  const res = await call('desktop:apply', { name: 'x', taskbar: GLASS });
  assert.equal(res.steps.find(s => s.area === 'taskbar').need, 'ttb-install');
  assert.equal(fs.existsSync(path.join(localAppData, 'Gel', 'TranslucentTB')), false);
});

test('quitting takes the animated wallpaper down first, keeps it saved for next time and repaints the desktop', async () => {
  let dropped = 0;
  const live = Object.assign(fakeLive(), {
    dropAll: () => { dropped += 1; liveState = Object.assign({}, liveState, { on: false, running: false, screens: 0 }); return { refresh: true }; },
  });
  register({ live });
  const livePath = path.join(userData, 'desktop', 'live.json');
  write(livePath, JSON.stringify({ on: true, config: { image: path.join(root, 'x.png') } }));
  await live.start({ image: path.join(root, 'x.png') });
  desktop.beforeQuit();
  assert.equal(dropped, 1);
  assert.equal(desktop.needsCleanup(), true, 'the helper still has to be stopped');
  await desktop.shutdown();
  assert.equal(named('refresh-wallpaper').length, 1);
  assert.equal(liveCalls.filter(c => c[0] === 'stop').length, 0);
  assert.equal(JSON.parse(fs.readFileSync(livePath, 'utf8')).on, true, 'it comes back the next time Gel starts');
});

test('quitting without the animated wallpaper is a no-op', async () => {
  desktop.beforeQuit();
  await desktop.shutdown();
  assert.equal(named('refresh-wallpaper').length, 0);
});

test('an animated wallpaper keeps a picture for each screen shape and tells the wallpaper which is which', async () => {
  const res = await call('desktop:apply', {
    name: 'Snow Day',
    wallpaper: { still: PNG, base: PNG, motion: 'animated', live: { effect: 'snow' }, screens: [{ ids: ['3062662662'], base: PNG2 }] },
  });
  assert.equal(res.ok, true, res.message);
  const cfg = liveCalls.find(c => c[0] === 'start')[1];
  assert.match(path.basename(cfg.image), /^gel-[0-9a-z]+-moving\.png$/);
  assert.deepEqual(Object.keys(cfg.images), ['3062662662']);
  assert.match(path.basename(cfg.images['3062662662']), /^gel-[0-9a-z]+-moving-1\.png$/);
  assert.deepEqual(fs.readFileSync(cfg.images['3062662662']), PNG2);
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'live.json'), 'utf8'));
  assert.deepEqual(saved.config.images, cfg.images, 'they come back after a restart too');

  // Old pictures for other screens are tidied up with the rest
  for (let i = 0; i < 3; i++) await call('desktop:apply', { name: 'Again', wallpaper: { still: PNG, base: PNG, motion: 'animated', live: {}, screens: [{ ids: ['7'], base: PNG2 }] } });
  const files = fs.readdirSync(path.join(userData, 'desktop', 'wallpaper'));
  assert.equal(files.length, 6, files.join(', '));
});

// ---------- The island ----------
const islandFile = () => path.join(userData, 'desktop', 'island.json');

test('island settings are saved and start or stop the island', async () => {
  const res = await call('island:settings', { action: 'set', patch: { on: true, idle: 'hide' } });
  assert.equal(res.ok, true);
  assert.equal(res.settings.on, true);
  assert.equal(res.settings.idle, 'hide');
  assert.ok(islandLog.includes('start'));
  assert.equal(JSON.parse(fs.readFileSync(islandFile(), 'utf8')).on, true);
  assert.equal((await call('island:settings', { action: 'get' })).settings.idle, 'hide');
  await call('island:settings', { action: 'set', patch: { on: false } });
  assert.ok(islandLog.includes('stop'));
  assert.equal(desktop.islandOn(), false);
});

test('keeps running and starts with Windows when only the island is on', async () => {
  await call('island:settings', { action: 'set', patch: { on: true } });
  assert.equal(desktop.keepsRunning(), true);
  assert.equal(startup, true);
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'stars' } } });
  await call('desktop:startup', false);
  assert.equal(startup, true, "the animated wallpaper not starting with Windows doesn't stop the island");
  await call('island:gel', { action: 'live-off' });
  assert.equal(startup, true, 'turning the animated wallpaper off keeps the island starting with Windows');
  await call('island:settings', { action: 'set', patch: { on: false } });
  assert.equal(startup, false);
  assert.equal(desktop.keepsRunning(), false);
});

test('turning the island off leaves the animated wallpaper starting with Windows', async () => {
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'stars' } } });
  await call('desktop:startup', true);
  await call('island:settings', { action: 'set', patch: { on: true } });
  await call('island:settings', { action: 'set', patch: { on: false } });
  assert.equal(startup, true);
});

test('the island comes back when Gel starts', () => {
  write(islandFile(), JSON.stringify({ on: true }));
  islandLog = [];
  register();
  desktop.start();
  assert.equal(desktop.islandOn(), true);
  assert.ok(islandLog.includes('start'));
});

test('quitting takes the island down at once', async () => {
  await call('island:settings', { action: 'set', patch: { on: true } });
  desktop.beforeQuit();
  assert.ok(islandLog.includes('drop'));
});

test("the island's music buttons and volume go to Windows through the helper", async () => {
  assert.deepEqual(await call('island:control', { action: 'next' }), { ok: true });
  assert.deepEqual(named('media-control')[0].args, { action: 'next' });
  await call('island:control', { action: 'seek', position: 42 });
  assert.deepEqual(named('media-control')[1].args, { action: 'seek', position: 42 });
  assert.equal((await call('island:control', { action: 'dance' })).ok, false);
  assert.equal(named('media-control').length, 2, 'odd buttons never reach Windows');
  const v = await call('island:volume', { level: 0.3 });
  assert.equal(v.level, 0.3);
  assert.deepEqual(named('volume')[0].args, { level: 0.3 });
  handlers['island:hit']({ sender: {} }, { x: 1, y: 2, width: 300, height: 60, junk: 'x' });
  assert.deepEqual(islandLog.at(-1), ['hit', { x: 1, y: 2, width: 300, height: 60 }]);
  handlers['island:hit']({ sender: {} }, 'nonsense');
  assert.deepEqual(islandLog.at(-1), ['hit', { x: 1, y: 2, width: 300, height: 60 }], 'odd shapes are ignored');
});

test('Gel pop-ups reach the island only when it is on and wants them', async () => {
  desktop.islandPopup('update', { version: '1.3.40' });
  assert.equal(islandLog.filter(x => x[0] === 'popup').length, 0, 'the island is off');
  await call('island:settings', { action: 'set', patch: { on: true } });
  desktop.islandPopup('update', { version: '1.3.40' });
  assert.deepEqual(islandLog.filter(x => x[0] === 'popup').at(-1), ['popup', 'update', { version: '1.3.40' }]);
  await call('island:settings', { action: 'set', patch: { popups: { gel: false } } });
  desktop.islandPopup('update', { version: '1.3.41' });
  assert.equal(islandLog.filter(x => x[0] === 'popup').at(-1)[2].version, '1.3.40');
  desktop.islandPopup('open');
  assert.deepEqual(islandLog.filter(x => x[0] === 'popup').at(-1), ['popup', 'open', {}], 'the shortcut always opens it');
});

test('the island can pause and turn off the animated wallpaper, open Gel, and tell Gel about a new theme', async () => {
  let opened = 0;
  register({ openMain: () => { opened += 1; } });
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'stars' } } });
  assert.equal((await call('island:gel', { action: 'live-pause' })).state.paused, true);
  assert.equal((await call('island:gel', { action: 'live-pause' })).state.paused, false, 'pressing again plays it');
  assert.equal((await call('island:gel', { action: 'live-off' })).state.on, false);
  await call('island:gel', { action: 'open-gel' });
  assert.equal(opened, 1);
  sent = [];
  await call('island:gel', { action: 'applied' });
  assert.deepEqual(sent.at(-1), ['desktop:event', { type: 'theme-changed' }]);
  assert.equal((await call('island:gel', { action: 'dance' })).ok, false);
  const ready = await call('island:ready');
  assert.equal(ready.settings.on, false);
  assert.equal(typeof ready.live.on, 'boolean');
});

// ---------- The island as the taskbar ----------
let tbLog = [];
function fakeTaskbar({ restoreFails = false } = {}) {
  let on = false;
  return {
    enable: async () => { tbLog.push('enable'); on = true; return true; },
    disable: async () => { tbLog.push('disable'); if (restoreFails) return false; on = false; return true; },
    on: () => on,
    peek: async ms => { tbLog.push(['peek', ms]); return true; },
    dock: async opts => { tbLog.push('dock'); tbLog.push(['near', opts && opts.near]); return [{ id: 'p0', name: 'Discord', pinned: true, running: false, front: false, count: 0 }]; },
    act: async (id, action, opts) => { tbLog.push(['act', id, action].concat(opts && opts.index != null ? [opts.index] : [])); return { ok: true, did: 'open' }; },
    key: async name => { tbLog.push(['key', name]); return { ok: true }; },
    tray: async () => { tbLog.push('tray'); return true; },
    move: async (id, to) => { tbLog.push(['move', id, to]); return { ok: true }; },
    resetPins: async () => { tbLog.push('reset'); return { ok: true }; },
    windowsOf: id => (id === 'p1' ? [{ index: 0, hwnd: 301, title: 'Downloads', minimized: false }, { index: 1, hwnd: 302, title: 'Pictures', minimized: true }] : []),
    attention: async () => (attentionQueue.length ? [attentionQueue.shift()] : []),
  };
}
let attentionQueue = [];

test('the taskbar switch turns the island on and hides the taskbar; island off brings it back', async () => {
  tbLog = [];
  register({ taskbar: fakeTaskbar() });
  const res = await call('island:settings', { action: 'set', patch: { taskbar: true } });
  assert.equal(res.settings.on, true);
  assert.equal(res.settings.taskbar, true);
  assert.deepEqual(tbLog, ['enable']);
  assert.ok(islandLog.includes('start'));
  assert.equal(desktop.taskbarOn(), true);
  await call('island:settings', { action: 'set', patch: { on: false } });
  assert.deepEqual(tbLog, ['enable', 'disable']);
  assert.equal(desktop.taskbarOn(), false);
});

test('the dock, app clicks, the four keys and peeking only work while the island is the taskbar', async () => {
  tbLog = [];
  register({ taskbar: fakeTaskbar() });
  assert.deepEqual(await call('island:dock'), { ok: false, items: [] });
  assert.deepEqual(await call('island:app', { id: 'p0' }), { ok: false });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  assert.equal((await call('island:dock')).items[0].name, 'Discord');
  assert.deepEqual(await call('island:app', { id: 'p0' }), { ok: true, did: 'open' });
  await call('island:app', { id: 'w65874', action: 'new' });
  for (const bad of [{ id: 'C:\\Windows\\notepad.exe' }, { id: 'p0', action: 'close' }, { id: 7 }, null, 'p0']) {
    assert.deepEqual(await call('island:app', bad), { ok: false }, JSON.stringify(bad));
  }
  assert.deepEqual(tbLog.filter(x => x[0] === 'act'), [['act', 'p0', 'click'], ['act', 'w65874', 'new']]);
  await call('island:key', { name: 'start' });
  assert.deepEqual(await call('island:key', 'start'), { ok: false });
  await call('island:peek');
  assert.deepEqual(tbLog.filter(x => x[0] === 'key' || x[0] === 'peek'), [['key', 'start'], ['peek', 10000]]);
});

test('the taskbar comes back when Gel quits, before the helper stops, and hides again when Gel starts', async () => {
  tbLog = [];
  const order = [];
  const h = fakeHelper();
  h.stop = () => order.push('helper stop');
  const tb = fakeTaskbar();
  const dis = tb.disable;
  tb.disable = async () => { order.push('restore'); return dis(); };
  register({ taskbar: tb, helper: h });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  await desktop.shutdown();
  assert.deepEqual(order, ['restore', 'helper stop']);
  assert.equal(JSON.parse(fs.readFileSync(islandFile(), 'utf8')).taskbar, true, 'still on for next time');
  tbLog = [];
  register({ taskbar: fakeTaskbar() });
  desktop.start();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(tbLog, ['enable']);
});

test('back to my normal desktop also gives Windows its taskbar back', async () => {
  tbLog = [];
  register({ taskbar: fakeTaskbar() });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  const res = await call('desktop:restore');
  assert.equal(res.ok, true);
  assert.deepEqual(tbLog, ['enable', 'disable']);
  assert.equal((await call('island:settings', { action: 'get' })).settings.taskbar, false);
  assert.equal(desktop.islandOn(), true, 'the island itself stays');
});

test('if Windows could not take the taskbar back, the switch says so and stays on', async () => {
  tbLog = [];
  register({ taskbar: fakeTaskbar({ restoreFails: true }) });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  const res = await call('island:settings', { action: 'set', patch: { taskbar: false } });
  assert.equal(res.ok, false);
  assert.match(res.message, /taskbar/);
  assert.equal(res.settings.taskbar, true);
});

test('scrolling on the island turns the volume up or down a step from where it is', async () => {
  register();
  const up = await call('island:volume', { step: 1 });
  assert.equal(up.level, 0.54);
  assert.deepEqual(named('volume').slice(-2).map(c => c.args), [{}, { level: 0.54 }], 'reads it, then sets it');
  const down = await call('island:volume', { step: -3 });
  assert.equal(down.level, 0.38);
  // A fast scroll sends a few steps at once; a wild number is five at most
  await call('island:volume', { step: 500 });
  assert.equal(named('volume').at(-1).args.level, 0.7);
  const before = named('volume').length;
  assert.equal((await call('island:volume', { step: 'loud' })).ok, false);
  assert.equal(named('volume').length, before, 'nothing asked of Windows for a step that is not a number');
});

// ---------- Notifications on the island ----------
let notesLog = [];
function makeNotes(rows = []) {
  const n = {
    rows, on: false, opts: null,
    factory: o => {
      n.opts = o;
      return {
        start: () => { notesLog.push('start'); n.on = true; },
        stop: () => { notesLog.push('stop'); n.on = false; },
        running: () => n.on,
        recent: limit => n.rows.filter(r => !o.isMuted(r.app)).slice(0, limit),
        apps: () => [...new Set(n.rows.map(r => r.app))],
      };
    },
  };
  return n;
}
const DISCORD = 'com.squirrel.Discord.Discord';
const nrow = (id, app, title) => ({ id, app, at: 1797340937678, title, body: 'hi', image: '' });

test('notifications are looked for only while the island is on and they are switched on', async () => {
  notesLog = [];
  const n = makeNotes();
  register({ createNotes: n.factory });
  await call('island:settings', { action: 'set', patch: { on: true } });
  assert.deepEqual(notesLog, ['start']);
  await call('island:settings', { action: 'set', patch: { notes: { on: false } } });
  assert.deepEqual(notesLog, ['start', 'stop']);
  await call('island:settings', { action: 'set', patch: { notes: { on: true } } });
  await call('island:settings', { action: 'set', patch: { on: false } });
  assert.deepEqual(notesLog, ['start', 'stop', 'start', 'stop']);
});

test('a new notification goes to the island with its app name', async () => {
  notesLog = [];
  const n = makeNotes();
  register({ createNotes: n.factory });
  await call('island:settings', { action: 'set', patch: { on: true } });
  islandLog = [];
  await n.opts.onNew(nrow(9, DISCORD, 'Sam'));
  const told = islandLog.filter(x => x[0] === 'tell').map(x => x[1].note);
  assert.equal(told.length, 1);
  assert.deepEqual({ id: told[0].id, name: told[0].name, title: told[0].title }, { id: 9, name: 'Discord', title: 'Sam' });
  assert.equal('app' in told[0], false, "the page never gets the app's id");
});

test("Vyro's messages show Vyro's icon and name everywhere, whatever picture came with them", async () => {
  notesLog = [];
  const VYRO = 'app.vyro.desktop';
  const theirs = path.join(root, 'from-the-message.png');
  write(theirs, PNG);
  const n = makeNotes([Object.assign(nrow(5, VYRO, 'Sam'), { image: theirs }), nrow(4, VYRO, 'Alex'), Object.assign(nrow(3, DISCORD, 'Kai'), { image: theirs })]);
  const asked = [];
  const nativeImage = { createFromPath: f => { asked.push(f); return { isEmpty: () => false, resize() { return this; }, toDataURL: () => `data:image/png;base64,${path.basename(f) === 'vyro.png' ? 'VYRO' : 'OTHER'}` }; } };
  register({ createNotes: n.factory, nativeImage });
  await call('island:settings', { action: 'set', patch: { on: true } });
  islandLog = [];
  await n.opts.onNew(Object.assign(nrow(9, VYRO, 'Sam'), { image: theirs }));
  const popped = islandLog.filter(x => x[0] === 'tell').map(x => x[1].note)[0];
  assert.equal(popped.icon, 'data:image/png;base64,VYRO');
  assert.equal(popped.name, 'VYRO', "not 'desktop', the end of its id");
  const list = await call('island:notes', { action: 'list' });
  assert.deepEqual(list.items.map(i => [i.name, i.icon]), [['VYRO', 'data:image/png;base64,VYRO'], ['VYRO', 'data:image/png;base64,VYRO'], ['Discord', 'data:image/png;base64,OTHER']], "other apps keep their messages' pictures");
  assert.deepEqual((await call('island:notes', { action: 'apps' })).apps.map(a => a.name), ['VYRO', 'Discord']);
});

test("the island's list of notifications, opening one, and switching an app off", async () => {
  notesLog = [];
  const n = makeNotes([nrow(3, DISCORD, 'Sam'), nrow(2, 'Other!App', 'Hi')]);
  register({ createNotes: n.factory });
  await call('island:settings', { action: 'set', patch: { on: true } });
  const list = await call('island:notes', { action: 'list' });
  assert.deepEqual(list.items.map(i => [i.id, i.name]), [[3, 'Discord'], [2, 'App']]);
  assert.deepEqual(await call('island:notes', { action: 'open', id: 3 }), { ok: true });
  assert.deepEqual(named('launch-app').at(-1).args, { id: DISCORD });
  for (const bad of [{ action: 'open', id: 99 }, { action: 'open', id: 'C:\\evil.exe' }, { action: 'dance' }, null]) {
    assert.equal((await call('island:notes', bad)).ok, false, JSON.stringify(bad));
  }
  const apps = await call('island:notes', { action: 'apps' });
  assert.deepEqual(apps.apps, [{ key: 0, name: 'Discord', on: true }, { key: 1, name: 'App', on: true }]);
  await call('island:notes', { action: 'mute', key: 0, on: false });
  assert.deepEqual((await call('island:settings', { action: 'get' })).settings.notes.off, [DISCORD]);
  assert.equal(n.opts.isMuted(DISCORD), true);
  assert.deepEqual((await call('island:notes', { action: 'list' })).items.map(i => i.id), [2]);
  await call('island:notes', { action: 'mute', key: 0, on: true });
  assert.deepEqual((await call('island:settings', { action: 'get' })).settings.notes.off, []);
});

// ---------- OLED care ----------
test('OLED care reaches the animated wallpaper, now and every time it starts', async () => {
  liveCalls = [];
  register();
  await call('desktop:apply', { name: 'x', wallpaper: { still: PNG, base: PNG2, motion: 'animated', live: { effect: 'stars' } } });
  assert.equal(liveCalls.filter(c => c[0] === 'start').at(-1)[1].oled, false);
  await call('island:settings', { action: 'set', patch: { oled: true } });
  const again = liveCalls.filter(c => c[0] === 'start').at(-1)[1];
  assert.equal(again.oled, true, 'the running wallpaper starts again with it');
  assert.equal(again.effect, 'stars', 'and with the rest of its settings');
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'desktop', 'live.json'), 'utf8'));
  assert.equal('oled' in saved.config, false, "it's not saved into the wallpaper's own settings");
  liveCalls = [];
  register();
  desktop.start();
  await new Promise(r => setImmediate(r));
  assert.equal(liveCalls.find(c => c[0] === 'start')[1].oled, true, 'and when Gel starts');
});

test("with OLED care, the island fades when you've been away 5 minutes and comes back when you're back", async () => {
  let idle = 0;
  const timers = [];
  register({ idleSeconds: () => idle, setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: t => { if (t) t.live = false; } });
  await call('island:settings', { action: 'set', patch: { on: true, oled: true } });
  const tick = async () => { const t = timers.filter(x => x.live && x.ms === 20000).at(-1); assert.ok(t, 'it checks every 20 s'); t.live = false; await t.fn(); };
  const aways = () => islandLog.filter(x => x[0] === 'tell' && 'away' in x[1]).map(x => x[1].away);
  islandLog = [];
  await tick();
  assert.deepEqual(aways(), [false]);
  idle = 299;
  await tick();
  assert.deepEqual(aways(), [false], 'only says so when it changes');
  idle = 300;
  await tick();
  idle = 2;
  await tick();
  assert.deepEqual(aways(), [false, true, false]);
  await call('island:settings', { action: 'set', patch: { oled: false } });
  assert.equal(timers.filter(x => x.live && x.ms === 20000).length, 0, 'no checking without OLED care');
  assert.deepEqual(aways(), [false, true, false], 'nothing more to tell: it was already back');
  // Turned off while away: the island hears it's back
  await call('island:settings', { action: 'set', patch: { oled: true } });
  idle = 900;
  await tick();
  await call('island:settings', { action: 'set', patch: { oled: false } });
  assert.deepEqual(aways().slice(-2), [true, false]);
});

// ---------- Replying from the island ----------
test('typing a reply: the island takes the keyboard, and Gel notes the window to go back to', async () => {
  register({ createNotes: makeNotes([nrow(3, DISCORD, 'Sam')]).factory });
  await call('island:settings', { action: 'set', patch: { on: true } });
  islandLog = [];
  assert.deepEqual(await call('island:typing', { on: true }), { ok: true });
  assert.deepEqual(islandLog, [['typing', true]]);
  assert.equal(named('foreground').length, 1, 'the window you were in, before the island took the keyboard');
  await call('island:typing', { on: false });
  assert.deepEqual(islandLog.at(-1), ['typing', false]);
  assert.deepEqual(named('focus').at(-1).args, { hwnd: 655360 }, 'and back to that window');
});

test("a reply goes to Discord with the chat worked out by Gel, and you're put back", async () => {
  const n = makeNotes([nrow(3, DISCORD, 'Sam (#general, Pixel Pals)'), nrow(2, 'Other!App', 'Hi')]);
  register({ createNotes: n.factory });
  await call('island:settings', { action: 'set', patch: { on: true } });
  const list = await call('island:notes', { action: 'list' });
  assert.deepEqual(list.items.map(i => [i.id, i.canReply]), [[3, true], [2, false]]);
  await call('island:typing', { on: true });
  const res = await call('island:reply', { id: 3, text: '  on my way\n ' });
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(named('discord-reply').at(-1).args, { query: '#general', expect: ['general', 'Pixel Pals'], avoid: [], url: '', text: 'on my way', back: 655360 });
  assert.deepEqual(islandLog.at(-1), ['typing', false], 'the island lets go of the keyboard');
});

test('replies Gel refuses: not Discord, an unknown number, nothing to send, or a window from the page', async () => {
  const n = makeNotes([nrow(3, DISCORD, 'Sam'), nrow(2, 'Other!App', 'Hi')]);
  register({ createNotes: n.factory });
  await call('island:settings', { action: 'set', patch: { on: true } });
  await call('island:notes', { action: 'list' });
  const before = named('discord-reply').length;
  for (const bad of [{ id: 2, text: 'hi' }, { id: 99, text: 'hi' }, { id: 3, text: '   ' }, { id: 3, text: 7 }, { id: '3', text: 'hi' }, null]) {
    assert.equal((await call('island:reply', bad)).ok, false, JSON.stringify(bad));
  }
  await call('island:reply', { id: 3, text: 'hi', back: 1234, query: '#evil' });
  assert.equal(named('discord-reply').at(-1).args.query, '@Sam', "the page can't choose where it goes");
  assert.notEqual(named('discord-reply').at(-1).args.back, 1234);
  assert.equal(named('discord-reply').length, before + 1);
});

// ---------- The island as a full taskbar ----------
const fakeCapturer = {
  asked: [],
  async getSources(opts) {
    this.asked.push(opts);
    return [
      { id: 'window:301:0', thumbnail: { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AAA' } },
      { id: 'window:302:0', thumbnail: { isEmpty: () => true, toDataURL: () => '' } },
      { id: 'window:999:0', thumbnail: { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,ZZZ' } },
    ];
  },
};

test("previews: each of an app's windows with a picture of it, and never a window's handle", async () => {
  tbLog = [];
  register({ taskbar: fakeTaskbar(), desktopCapturer: fakeCapturer });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  const r = await call('island:previews', { id: 'p1' });
  assert.deepEqual(r, { ok: true, windows: [
    { index: 0, title: 'Downloads', minimized: false, thumb: 'data:image/png;base64,AAA' },
    { index: 1, title: 'Pictures', minimized: true, thumb: '' },
  ] });
  assert.deepEqual(fakeCapturer.asked.at(-1).types, ['window']);
  assert.deepEqual(await call('island:previews', { id: 'C:\\evil' }), { ok: false, windows: [] });
});

test('the dock actions: a window by its number, close, close all, pin, unpin, move, the tray', async () => {
  tbLog = [];
  register({ taskbar: fakeTaskbar() });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  await call('island:app', { id: 'p1', action: 'focus', index: 1 });
  await call('island:app', { id: 'p1', action: 'close', index: 0 });
  await call('island:app', { id: 'p1', action: 'closeAll' });
  await call('island:app', { id: 'w44', action: 'pin' });
  await call('island:app', { id: 'p0', action: 'unpin' });
  assert.deepEqual(tbLog.filter(x => x[0] === 'act'), [['act', 'p1', 'focus', 1], ['act', 'p1', 'close', 0], ['act', 'p1', 'closeAll'], ['act', 'w44', 'pin'], ['act', 'p0', 'unpin']]);
  for (const bad of [{ id: 'p1', action: 'focus', index: -1 }, { id: 'p1', action: 'focus', index: 1.5 }, { id: 'p1', action: 'close', index: 'x' }, { id: 'p1', action: 'focus' }, { id: 'p1', action: 'format' }]) {
    assert.deepEqual(await call('island:app', bad), { ok: false }, JSON.stringify(bad));
  }
  assert.deepEqual(await call('island:move', { id: 'p2', to: 0 }), { ok: true });
  assert.deepEqual(await call('island:move', { id: 'p2', to: 'top' }), { ok: false });
  await call('island:tray');
  await call('island:key', { name: 'search' });
  await call('island:key', { name: 'taskview' });
  assert.deepEqual(tbLog.filter(x => x[0] === 'move' || x === 'tray' || x[0] === 'key'), [['move', 'p2', 0], 'tray', ['key', 'search'], ['key', 'taskview']]);
});

test('Use my Windows pins again, from the Island tab', async () => {
  tbLog = [];
  register({ taskbar: fakeTaskbar() });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  assert.deepEqual(await call('island:pins-reset'), { ok: true });
  assert.ok(tbLog.includes('reset'));
});

test("an app that wants attention pops up on the island while it's the taskbar", async () => {
  tbLog = [];
  attentionQueue = [{ name: 'Discord', icon: 'data:image/png;base64,D' }];
  const timers = [];
  register({ taskbar: fakeTaskbar(), setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: t => { if (t) t.live = false; } });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  islandLog = [];
  const t = timers.filter(x => x.live && x.ms === 2000).at(-1);
  assert.ok(t, 'it looks every 2 seconds');
  t.live = false;
  await t.fn();
  assert.deepEqual(islandLog.filter(x => x[0] === 'tell').map(x => x[1].attention), [{ name: 'Discord', icon: 'data:image/png;base64,D' }]);
  await call('island:settings', { action: 'set', patch: { taskbar: false } });
  assert.equal(timers.filter(x => x.live && x.ms === 2000).length, 0, 'and stops when the island is not the taskbar');
});

test("each island's dock lists its own screen's windows first, and a reply's keyboard goes to the island it's typed on", async () => {
  tbLog = [];
  islandLog = [];
  const second = { x: 1920, y: 0, width: 1366, height: 768 };
  register({ taskbar: fakeTaskbar(), island: fakeIsland(), screen: { dipToScreenRect: (_w, r) => Object.assign({ px: true }, r), getAllDisplays: () => [], getPrimaryDisplay: () => ({ id: 1 }) } });
  await call('island:settings', { action: 'set', patch: { on: true, taskbar: true } });
  await handlers['island:dock']({ sender: { n: 2, screen: second } });
  assert.deepEqual(tbLog.filter(x => x[0] === 'near').at(-1), ['near', Object.assign({ px: true }, second)], "in Windows' pixels");
  await handlers['island:app']({ sender: { n: 2, screen: second } }, { id: 'p1', action: 'click' });
  handlers['island:hit']({ sender: { n: 2 } }, { x: 1, y: 2, width: 3, height: 4 });
  assert.deepEqual(islandLog.filter(x => x[0] === 'hit').at(-1), ['hit', { x: 1, y: 2, width: 3, height: 4 }, 2]);
  await handlers['island:typing']({ sender: { n: 2 } }, { on: true });
  await handlers['island:typing']({ sender: { n: 2 } }, { on: false });
  assert.deepEqual(islandLog.filter(x => x[0] === 'typing'), [['typing', true, 2], ['typing', false, 2]]);
});

test("previews: names straight away, pictures once Windows has them; one capture at a time, reused for a moment, never waited on for long", async () => {
  tbLog = [];
  let clock = 1000;
  const asked = [];
  let release = null;
  const capturer = {
    getSources(opts) {
      asked.push(opts);
      return new Promise(r => { release = () => r([{ id: 'window:301:0', thumbnail: { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AAA' } }]); });
    },
  };
  const timers = [];
  register({ taskbar: fakeTaskbar(), desktopCapturer: capturer, now: () => clock, setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: t => { if (t) t.live = false; } });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  // Names first, without waiting for pictures
  const quick = await call('island:previews', { id: 'p1', pictures: false });
  assert.deepEqual(quick.windows.map(w => [w.title, w.thumb]), [['Downloads', ''], ['Pictures', '']]);
  // Two islands asking at once share one capture
  const a = call('island:previews', { id: 'p1' });
  const b = call('island:previews', { id: 'p1' });
  await new Promise(r => setImmediate(r));
  assert.equal(asked.length, 1);
  release();
  assert.equal((await a).windows[0].thumb, 'data:image/png;base64,AAA');
  assert.equal((await b).windows[0].thumb, 'data:image/png;base64,AAA');
  // Asked again soon after: the same pictures, no new capture; the names show them too
  clock += 2000;
  assert.equal((await call('island:previews', { id: 'p1' })).windows[0].thumb, 'data:image/png;base64,AAA');
  assert.equal((await call('island:previews', { id: 'p1', pictures: false })).windows[0].thumb, 'data:image/png;base64,AAA');
  assert.equal(asked.length, 1);
  // Later: a new capture, and if Windows takes too long the windows come back without pictures
  clock += 5000;
  const late = call('island:previews', { id: 'p1' });
  await new Promise(r => setImmediate(r));
  assert.equal(asked.length, 2);
  const limit = timers.filter(t => t.live && t.ms === 4000).at(-1);
  assert.ok(limit, 'it waits at most 4 seconds');
  limit.fn();
  const r = await late;
  assert.equal(r.ok, true);
  assert.deepEqual(r.windows.map(w => w.title), ['Downloads', 'Pictures']);
});

test('news from Windows: an app wanting you pops up at once, and an open dock hears that windows changed', async () => {
  tbLog = [];
  islandLog = [];
  attentionQueue = [{ name: 'Discord', icon: '' }];
  const EventEmitter = require('node:events');
  const news = new EventEmitter();
  const timers = [];
  const helperWithNews = { call: async () => ({}), on: (ev, fn) => news.on(ev, fn), watching: () => true, startWatching: async () => true };
  register({ helper: helperWithNews, taskbar: fakeTaskbar(), island: fakeIsland(), setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: t => { if (t) t.live = false; } });
  await call('island:settings', { action: 'set', patch: { on: true, taskbar: true } });
  assert.ok(timers.some(t => t.live && t.ms === 15000), 'the regular look is rarer while news works');
  islandLog = [];
  news.emit('attention', { hwnd: 5 });
  await new Promise(r => setImmediate(r));
  assert.deepEqual(islandLog.filter(x => x[0] === 'tell').map(x => x[1].attention && x[1].attention.name), ['Discord']);
  news.emit('windows-changed', {});
  assert.ok(islandLog.some(x => x[0] === 'tell' && x[1].dockChanged === true));
});

test("Gel's health: how its parts are doing, the latest problems from its log, and Fix it", async () => {
  islandLog = [];
  const restarted = [];
  const helperStatus = { quick: { running: true, restarts: 1, lastTrouble: { at: 1, what: 'stuck on windows' }, pending: 0, since: 5 }, slow: { running: false, restarts: 0, lastTrouble: null, pending: 0, since: 0 } };
  const h = { call: async () => ({}), status: () => helperStatus, restart: why => restarted.push(why), watching: () => true, startWatching: async () => true };
  const isl = Object.assign(fakeIsland(), { count: () => 2 });
  register({ helper: h, island: isl, taskbar: fakeTaskbar() });
  await call('island:settings', { action: 'set', patch: { on: true } });
  const logFile = path.join(userData, 'desktop', 'gel.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, [
    '2026-12-19 10:00:00.000 Gel 1.3.61 started',
    '2026-12-19 10:01:00.000 helper (quick) stuck on windows for 30s; starting a new one',
    '2026-12-19 10:02:00.000 pins: read 9 pins',
    // Everyday lines that mention the watchdog aren't trouble
    '2026-12-19 10:02:01.000 watchdog starting (watching Gel 4242)',
    "2026-12-19 10:02:02.000 taskbar: Gel's watchdog gives it back if Gel goes",
    '2026-12-19 10:02:03.000 helper (quick) tidied up: 118 MB -> 98 MB',
    '2026-12-19 10:03:00.000 watchdog: Gel stopped responding for 22s; closing it and starting it again',
    '2026-12-19 10:04:00.000 Gel was too busy to respond for 4.1s',
    '',
  ].join('\n'));
  const r = desktop.health();
  assert.deepEqual(r.helpers, helperStatus);
  assert.equal(r.news, true);
  assert.equal(r.islands, 2);
  assert.equal(r.islandOn, true);
  assert.equal(r.safe, false);
  assert.deepEqual(r.problems.map(p => p.text), [
    'Gel was too busy to respond for 4.1s',
    'watchdog: Gel stopped responding for 22s; closing it and starting it again',
    'helper (quick) stuck on windows for 30s; starting a new one',
  ], 'newest first, problems only');
  assert.equal(r.problems[0].at, '2026-12-19T10:04:00.000Z');
  islandLog = [];
  const after = await desktop.fixIt();
  assert.deepEqual(restarted, ['Fix it']);
  assert.deepEqual(islandLog.filter(x => x === 'drop' || x === 'start'), ['drop', 'start'], 'the islands are put up afresh');
  assert.equal(after.islands, 2);
});

// ---------- Yui ----------
const yuiFile = () => path.join(userData, 'desktop', 'companion.json');
function fakeCompanion(log) {
  const her = { id: 'her' };
  return { her, start: async () => { log.push('start'); }, stop: () => { log.push('stop'); }, refresh: () => { log.push('refresh'); }, act: a => { log.push(['act', a]); }, owns: s => s === her, over: (on, s) => log.push(['over', on, s === her]), grab: on => log.push(['grab', on]), fly: () => log.push('fly'), pong: () => log.push('pong'), state: () => null };
}

test('Yui is off until you turn her on; then she starts with Windows and keeps Gel running', async () => {
  const log = []; register({ companion: fakeCompanion(log) });
  assert.equal((await call('companion:settings', { action: 'get' })).settings.on, false);
  desktop.start(); assert.deepEqual(log, []); assert.equal(desktop.keepsRunning(), false);
  const r = await call('companion:settings', { action: 'set', patch: { on: true, size: 260 } });
  assert.equal(r.ok, true); assert.ok(log.includes('start')); assert.equal(startup, true); assert.equal(desktop.keepsRunning(), true); assert.equal(desktop.companionOn(), true);
  assert.equal(JSON.parse(fs.readFileSync(yuiFile(), 'utf8')).size, 260);
  await call('desktop:startup', false); assert.equal(startup, true, 'the wallpaper not starting with Windows leaves her alone');
  await call('companion:settings', { action: 'set', patch: { size: 300 } }); assert.ok(log.includes('refresh'));
  await call('companion:settings', { action: 'set', patch: { on: false } });
  assert.equal(log[log.length - 1], 'stop'); assert.equal(startup, false); assert.equal(desktop.keepsRunning(), false);
});

test('Yui comes back when Gel starts, except in safe mode, and goes when Gel quits', () => {
  write(yuiFile(), JSON.stringify({ on: true }));
  let log = []; register({ companion: fakeCompanion(log) }); desktop.start(); assert.deepEqual(log, ['start']);
  desktop.beforeQuit(); assert.deepEqual(log, ['start', 'stop']);
  log = []; register({ companion: fakeCompanion(log) }); desktop.start({ safe: true }); assert.deepEqual(log, []); assert.equal(desktop.keepsRunning(), false);
});

test("Yui's window can only ask for a few things, and her menu only works from her own window", async () => {
  const log = [], tabs = [], c = fakeCompanion(log); register({ companion: c, openTab: t => tabs.push(t) });
  await call('companion:settings', { action: 'set', patch: { on: true } });
  await call('companion:settings', { action: 'act', act: 'wave' }); await call('companion:settings', { action: 'act', act: 'format-disk' });
  assert.deepEqual(log.filter(x => x[0] === 'act'), [['act', 'wave']]);
  handlers['companion:menu']({ sender: {} }, 'hide'); assert.equal(desktop.companionOn(), true, 'some other window');
  handlers['companion:menu']({ sender: c.her }, 'settings'); assert.deepEqual(tabs, ['dt-yui']);
  handlers['companion:over']({ sender: c.her }, 'yes'); assert.deepEqual(log[log.length - 1], ['over', false, true]);
  handlers['companion:menu']({ sender: c.her }, 'hide'); assert.equal(desktop.companionOn(), false);
});

// ---------- Screens Windows has numbered afresh ----------
test("Yui, the island and now playing stay on the screen you picked after the PC restarts", () => {
  const { EventEmitter } = require('node:events');
  const { saveCompanion, loadCompanion } = require('../desktop/companion-settings');
  const { saveIsland, loadIsland } = require('../desktop/island-settings');
  const D = (id, label, x) => ({ id, label, bounds: { x, y: 0, width: 1920, height: 1080 }, size: { width: 1920, height: 1080 }, workArea: { x, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 });
  const screenOf = list => Object.assign(new EventEmitter(), { list, getAllDisplays() { return this.list; }, getPrimaryDisplay() { return this.list[0]; } });
  const dir = path.join(userData, 'desktop'), files = [path.join(dir, 'companion.json'), path.join(dir, 'island.json')];
  // Yesterday
  register({ screen: screenOf([D(11, 'ASUS', 0), D(22, 'LG', 1920)]), companion: { start: async () => {}, stop() {}, refresh() {} } });
  saveCompanion(files[0], { on: true, screen: '22' }); saveIsland(files[1], { on: true, screen: '22' });
  desktop.start();
  // Today, with the second screen switched on a moment after Gel started
  const s = screenOf([D(901, 'ASUS', 0)]);
  register({ screen: s, companion: { start: async () => {}, stop() {}, refresh() {} } }); desktop.start();
  assert.equal(loadCompanion(files[0]).screen, '22', 'not there yet, so not forgotten either');
  s.list = [D(901, 'ASUS', 0), D(902, 'LG', 1920)]; s.emit('display-added');
  assert.equal(loadCompanion(files[0]).screen, '902'); assert.equal(loadIsland(files[1]).screen, '902');
  assert.deepEqual(call('desktop:displays') && s.listenerCount('display-added'), 1);
});

test('after the graphics start afresh, Yui and the animated wallpaper are drawn again', () => {
  const did = []; const live = Object.assign(fakeLive(), { rebuild: async () => { did.push('wallpaper'); } });
  register({ live, companion: { start: async () => {}, stop() {}, refresh() {}, redraw: () => did.push('Yui') } });
  desktop.redraw(); assert.deepEqual(did, ['Yui'], 'no wallpaper on, none started');
  liveState = { on: true, running: true }; desktop.redraw(); assert.deepEqual(did, ['Yui', 'Yui', 'wallpaper']);
  assert.ok(sent.some(([ch, m]) => ch === 'desktop:event' && m.type === 'redraw'));
});

test("nothing asks about the screens before Gel is ready: Electron stops the whole app for that", () => {
  const { EventEmitter } = require('node:events'); let ready = false; const real = Object.assign(new EventEmitter(), { getAllDisplays: () => [], getPrimaryDisplay: () => ({ id: 1 }) });
  const screen = new Proxy(real, { get(t, k) { if (!ready) throw new Error("The 'screen' module can't be used before the app 'ready' event"); return typeof t[k] === 'function' ? t[k].bind(t) : t[k]; } });
  register({ screen }); ready = true; desktop.start();
});

// ---------- The glass desktop ----------
const glassFile = () => path.join(userData, 'desktop', 'glass.json');
function fakeGlass(log) {
  let on = false;
  return { start: async () => { log.push('start'); on = true; }, stop: () => { if (on) log.push('stop'); on = false; }, refresh: async () => { log.push('refresh'); }, running: () => on, tell() {}, rest() {}, owns: () => false, viewOf: () => null, count: () => (on ? 2 : 0), lookSoon() {}, docks: () => [], heard: {} };
}
test('the glass desktop takes the taskbar over from the island, and gives it back when it goes', async () => {
  tbLog = []; const log = [];
  register({ taskbar: fakeTaskbar(), glass: fakeGlass(log), BrowserWindow: class {}, screen: {} });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  let r = await call('glass:settings', { action: 'set', patch: { on: true } });
  assert.equal(r.ok, true); assert.equal(startup, true);
  const isl = (await call('island:settings', { action: 'get' })).settings;
  assert.deepEqual([isl.on, isl.taskbar], [true, false], 'the island stays at the top, without the taskbar job');
  assert.deepEqual(tbLog, ['enable'], 'the taskbar stays hidden the whole time');
  assert.deepEqual(log, ['start']);
  r = await call('glass:settings', { action: 'set', patch: { hideTaskbar: false } }); assert.deepEqual(tbLog, ['enable', 'disable']);
  await call('glass:settings', { action: 'set', patch: { hideTaskbar: true } });
  await call('glass:settings', { action: 'set', patch: { on: false } });
  assert.equal(desktop.taskbarOn(), false); assert.equal(log.pop(), 'stop'); assert.equal(JSON.parse(fs.readFileSync(glassFile(), 'utf8')).on, false);
});
test('making the island the taskbar again takes the dock away', async () => {
  tbLog = []; const log = [];
  register({ taskbar: fakeTaskbar(), glass: fakeGlass(log), BrowserWindow: class {}, screen: {} });
  await call('glass:settings', { action: 'set', patch: { on: true } });
  await call('island:settings', { action: 'set', patch: { taskbar: true } });
  const g = (await call('glass:settings', { action: 'get' })).settings;
  assert.deepEqual([g.on, g.dock], [true, false]); assert.equal(desktop.taskbarOn(), true);
});
test('a taskbar that will not hide leaves the dock above it, and says so', async () => {
  const tb = fakeTaskbar(); tb.enable = async () => { throw new Error('no'); };
  register({ taskbar: tb, glass: fakeGlass([]), BrowserWindow: class {}, screen: {} });
  const r = await call('glass:settings', { action: 'set', patch: { on: true } });
  assert.equal(r.ok, false); assert.match(r.message, /couldn't hide/); assert.deepEqual([r.settings.on, r.settings.hideTaskbar], [true, false]);
});
test('the glass desktop is back when Gel starts, and stays off in safe mode', async () => {
  write(glassFile(), JSON.stringify({ on: true }));
  let log = []; tbLog = [];
  register({ taskbar: fakeTaskbar(), glass: fakeGlass(log), BrowserWindow: class {}, screen: {} });
  desktop.start(); await new Promise(r => setImmediate(r)); assert.deepEqual(log, ['start']); assert.ok(tbLog.includes('enable')); assert.equal(desktop.keepsRunning(), true);
  log = []; tbLog = [];
  register({ taskbar: fakeTaskbar(), glass: fakeGlass(log), BrowserWindow: class {}, screen: {} });
  desktop.start({ safe: true }); await new Promise(r => setImmediate(r)); assert.deepEqual([log, tbLog], [[], []]);
});
