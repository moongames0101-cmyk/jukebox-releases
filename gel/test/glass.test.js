const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { sanitizeGlass, loadGlass, saveGlass, GLASS_DEFAULTS } = require('../desktop/glass-settings');
const L = require('../src/lib/glass-looks');
const C = require('../src/lib/color');
const D = require('../src/lib/desktop-themes');
const { parsePods, readPods } = require('../desktop/pods');
const { gather } = require('../desktop/search');
const { createShare } = require('../desktop/share');
const { createGlass } = require('../desktop/glass');
const { createGlassDesktop, parseSound, outputName } = require('../desktop/glass-ipc');
const { parseWindows } = require('../desktop/taskbar');
const { qrPath } = require('../src/glass/qr');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gel-glass-'));
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'glass', f), 'utf8');

test('settings: off until you turn it on, and broken ones are repaired', () => {
  assert.equal(GLASS_DEFAULTS.on, false);
  assert.deepEqual(sanitizeGlass(null), Object.assign({}, GLASS_DEFAULTS));
  const s = sanitizeGlass({ on: 'yes', size: 900, hide: 'x', look: '<b>', screens: 7 });
  assert.deepEqual([s.on, s.size, s.hide, s.look, s.screens], [false, 76, 'smart', 'clear', 'all']);
  const f = path.join(tmp(), 'a', 'glass.json');
  saveGlass(f, { on: true, look: 'rose' }); saveGlass(f, { size: 40 });
  assert.deepEqual([loadGlass(f).on, loadGlass(f).look, loadGlass(f).size], [true, 'rose', 40]);
});

test('every look is readable, and its wallpaper exists', () => {
  for (const l of L.LOOKS) {
    const r = L.resolve(l.id, { colors: D.THEMES[0].colors });
    assert.ok(C.contrast(r.ink, r.tint) >= 4.5, l.id);
    if (r.icons) assert.ok(C.contrast(r.icons[0], r.icons[1]) >= 3, `${l.id} icons`);
    if (l.theme) assert.ok(D.presetOf(l.theme), l.theme);
  }
  for (const t of D.THEMES) { const r = L.resolve('theme', t); assert.ok(C.contrast(r.icons[0], r.icons[1]) >= 3 && C.contrast(r.ink, r.tint) >= 4.5, t.id); }
  assert.equal(L.resolve('nope').id, 'clear');
  assert.deepEqual([L.resolve('clear', null, 0.8).dark, L.resolve('clear', null, 0.2).dark], [false, true]); const d = L.resolve('clear', null, 0.2); assert.ok(C.contrast(d.ink, d.tint) >= 4.5);
});

test('AirPods: how full each one is, and nothing from strangers', () => {
  const hex = '07190114202b87050000';
  const p = parsePods(hex);
  assert.deepEqual([p.model, p.left.level, p.right.level, p.box.level], ['AirPods Pro', 70, 80, 50]);
  assert.equal(readPods(`${hex}|-50|100`).model, 'AirPods Pro');
  assert.equal(readPods(`${hex}|-90|100`), null, 'too far away');
  assert.equal(readPods(`${hex}|-50|60000`), null, 'too long ago');
  for (const bad of ['', null, 'zz', '0719', '07190199992b87050000']) assert.equal(parsePods(bad), null);
});

test('sound outputs get plain names and the right drawing', () => {
  const s = parseSound({ outputs: 'a\tHeadphones (Sam\u2019s AirPods Pro)\t3\tBTHENUM\t1\nb\tSpeakers (Realtek(R) Audio)\t1\tHDAUDIO\t0', apps: 'x.exe\tGame\t0.5\t1\t0' });
  assert.deepEqual(s.outputs.map(o => [o.name, o.kind, o.on, o.bluetooth]), [['Sam\u2019s AirPods Pro', 'pods', true, true], ['Speakers (Realtek(R) Audio)', 'speaker', false, false]]);
  assert.deepEqual(s.apps[0], { exe: 'x.exe', name: 'Game', level: 0.5, muted: true, playing: false });
  assert.deepEqual(parseSound(null), { outputs: [], apps: [] });
  assert.equal(outputName('Headset (WH-1000XM4 Hands-Free AG Audio)'), 'WH-1000XM4');
});

test('Search finds apps first, then settings, files, actions and the web', () => {
  const r = gather({ query: 'dis', apps: [{ id: 'd', name: 'Discord' }, { id: 'n', name: 'Notepad' }], files: [{ path: 'C:\\x\\Discord ideas.docx', type: 'Word document', size: 24000 }] });
  assert.equal(r[0].name, 'Discord');
  assert.ok(r.some(x => x.kind === 'files') && r.some(x => x.page === 'display'));
  assert.equal(r[r.length - 1].kind, 'web');
  assert.ok(gather({ query: 'a&b=c', kind: 'web' })[0].url.endsWith('q=a%26b%3Dc'));
  assert.deepEqual(gather({ query: '  ' }), []);
});

test('Share: only with the address, only files, never over another file, never outside Downloads', async () => {
  const dir = tmp(), got = [];
  const share = createShare({ dir: () => dir, onFile: f => got.push(f), address: () => '127.0.0.1', win: false });
  const { url } = await share.start();
  const ask = (u, opts = {}, body) => new Promise((ok, bad) => { const r = http.request(u, opts, res => { let t = ''; res.on('data', d => { t += d; }); res.on('end', () => ok([res.statusCode, t])); }); r.on('error', bad); r.end(body); });
  assert.equal((await ask(url))[0], 200);
  assert.equal((await ask(new URL('/', url)))[0], 404);
  assert.equal((await ask(url.replace(/.\/$/, 'x/')))[0], 404);
  const send = (name, body, headers = {}) => ask(`${url}up?name=${encodeURIComponent(name)}`, { method: 'POST', headers }, body);
  assert.equal((await send('Beach.jpg', 'one'))[0], 200);
  assert.equal((await send('Beach.jpg', 'two'))[0], 200);
  assert.equal((await send('..\\..\\evil.exe', 'x'))[0], 200);
  assert.equal((await send('a.txt', 'x', { origin: 'http://evil.example' }))[0], 403);
  assert.equal(fs.readdirSync(dir).length, 3);
  assert.equal(fs.readFileSync(path.join(dir, 'Beach.jpg'), 'utf8'), 'one');
  assert.ok(got.every(f => path.dirname(f.file) === dir));
  share.stop();
  await assert.rejects(ask(url));
});

test('the QR code has its three corners', () => {
  const q = qrPath('http://192.168.1.22:54321/0123456789abcdef0123456789abcdef/');
  assert.ok(q.size >= 33 && q.d.startsWith('M2 2h1v1h-1z'));
});

test('window places come from the helper, in screen pixels, minus signs and all', () => {
  const w = parseWindows('10\tc:\\a.exe\t\tTitle\t0\t1\t0\t-900,40\t-1920,0,-20,1080');
  assert.deepEqual(w[0].rect, { x: -1920, y: 0, width: 1900, height: 1080 });
  assert.equal(parseWindows('10\tc:\\a.exe\t\tTitle\t0\t1\t0\t5,5')[0].rect, undefined);
});

// ---------- The windows ----------
function world(settings = {}, extra = {}) {
  const w = { wins: [], t: 1000, point: { x: 5, y: 5 }, list: [], covered: null, timers: [], settings: Object.assign({}, GLASS_DEFAULTS, { on: true, screens: 'main' }, settings) };
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  class Win extends EventEmitter {
    constructor(o) { super(); this.o = o; this.b = { x: o.x, y: o.y, width: o.width, height: o.height }; this.sent = []; this.shown = false; this.ignore = null; this.webContents = Object.assign(new EventEmitter(), { send: (c, d) => this.sent.push([c, d]), setWindowOpenHandler() {} }); w.wins.push(this); }
    isDestroyed() { return !!this.dead; } destroy() { this.dead = true; } async loadFile(f) { this.page = path.basename(f, '.html'); }
    setIgnoreMouseEvents(v) { this.ignore = v; } setAlwaysOnTop() {} setBounds(b) { this.b = b; } getBounds() { return this.b; } showInactive() { this.shown = true; } show() { this.shown = true; } hide() { this.shown = false; } focus() {}
  }
  const screen = Object.assign(new EventEmitter(), { getAllDisplays: () => [display], getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display, getCursorScreenPoint: () => w.point });
  w.g = createGlass(Object.assign({ BrowserWindow: Win, screen, appDir: '/x', preload: 'p', getSettings: () => w.settings, taskbarHidden: () => true, windows: async () => w.list, covered: async () => w.covered, now: () => w.t, setTimer: (fn, ms) => { const t = { fn, at: w.t + ms }; w.timers.push(t); return t; }, clearTimer: t => { w.timers = w.timers.filter(x => x !== t); } }, extra));
  w.pass = async ms => { const end = w.t + ms; for (;;) { const n = w.timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0]; if (!n) break; w.timers = w.timers.filter(t => t !== n); w.t = Math.max(w.t, n.at); n.fn(); await new Promise(r => setImmediate(r)); } w.t = end; };
  w.win = page => w.wins.find(x => x.page === page && !x.dead);
  w.last = (page, key) => { const m = w.win(page).sent.filter(([c, d]) => c === 'glass:update' && d && key in d).pop(); return m ? m[1][key] : undefined; };
  return w;
}
const DOCK = { x: 600, y: 300, width: 500, height: 70 };

test('the dock and bar let clicks through except where they are, and slide away under a window', async () => {
  const w = world();
  await w.g.start(); await w.pass(400);
  const dock = w.win('dock'), bar = w.win('bar');
  assert.ok(dock.shown && bar.shown && dock.ignore === true && dock.o.focusable === false);
  w.g.heard.rects(dock.webContents, [DOCK], DOCK);
  w.point = { x: dock.b.x + 700, y: dock.b.y + 330 }; await w.pass(200);
  assert.equal(dock.ignore, false); w.point = { x: 5, y: 500 }; await w.pass(200); assert.equal(dock.ignore, true);
  // a maximised window: both go, and the bottom edge brings the dock back but not the bar
  w.list = [{ title: 'Big', rect: { x: 0, y: 0, width: 1920, height: 1080 } }]; await w.pass(1700);
  assert.equal(w.last('dock', 'tucked'), true); assert.equal(w.last('bar', 'tucked'), true);
  w.point = { x: dock.b.x + 700, y: 1079 }; await w.pass(200);
  assert.equal(w.last('dock', 'tucked'), false); assert.equal(w.last('bar', 'tucked'), true);
  w.point = { x: 5, y: 300 }; await w.pass(900); assert.equal(w.last('dock', 'tucked'), true);
  // a minimised one is not in the way
  w.list[0].minimized = true; await w.pass(1700); assert.equal(w.last('dock', 'tucked'), false);
  // a full-screen game: nothing at all
  w.covered = { screen: { left: 0, top: 0, right: 1920, bottom: 1080 }, whole: true, full: true, zoomed: false }; await w.pass(1700); assert.equal(dock.shown, false);
  w.covered = null; await w.pass(1700); assert.equal(dock.shown, true);
  w.g.stop(); assert.ok(dock.dead && bar.dead); assert.equal(w.timers.length, 0);
});

test('a look that fails leaves the dock where it is, so it never flickers over a window', async () => {
  let fail = false; const w = world({}, { windows: async () => { if (fail) throw new Error('busy'); return w.list; } });
  await w.g.start(); await w.pass(400);
  w.g.heard.rects(w.win('dock').webContents, [DOCK], DOCK);
  w.list = [{ title: 'Big', rect: { x: 0, y: 0, width: 1920, height: 1080 } }]; await w.pass(1700);
  const moves = () => w.win('dock').sent.filter(([c, d]) => c === 'glass:update' && d && 'tucked' in d).length, n = moves();
  assert.equal(w.last('dock', 'tucked'), true);
  fail = true; await w.pass(6000); fail = false; await w.pass(6000);
  assert.equal(moves(), n); w.g.stop();
});

test('Windows is asked to keep the bar\'s strip free, reminded now and then, and told when it goes', async () => {
  const said = []; const w = world({}, { data: { space: l => said.push(l) } }); await w.g.start(); await w.pass(300);
  assert.deepEqual(said[0], [{ x: 0, y: 0, width: 1920, height: 36 }]); const n = said.length; await w.pass(10100); assert.ok(said.length > n);
  w.settings.bar = false; await w.g.refresh(); assert.deepEqual(said.pop(), []); w.settings.bar = true; await w.g.refresh(); w.g.stop(); assert.deepEqual(said.pop(), []);
});

test('one panel at a time: it opens, its button closes it, and its page goes after a while', async () => {
  const w = world(); await w.g.start(); await w.pass(300);
  assert.equal(await w.g.openPanel('search'), true); assert.equal(w.g.viewOf(), 'search'); assert.equal(w.last('bar', 'panel'), 'search');
  assert.equal(await w.g.openPanel('sound'), true); assert.equal(w.g.viewOf(), 'sound');
  assert.equal(w.wins.filter(x => x.page === 'panel').length, 1);
  const p = w.win('panel'); p.isFocused = () => true; p.emit('blur'); await w.pass(150); assert.equal(w.g.viewOf(), 'sound', 'a late word about an earlier close changes nothing');
  p.isFocused = () => false; p.emit('blur'); await w.pass(150); assert.equal(w.g.viewOf(), null);
  assert.equal(await w.g.openPanel('sound'), false, 'the click that closed it does not open it again');
  assert.equal(await w.g.openPanel('../x'), false);
  await w.pass(95000); assert.ok(p.dead);
});

test('a card shows for a while, and stays while the pointer is on it', async () => {
  const w = world(); await w.g.start(); await w.pass(300);
  await w.g.showCard({ kind: 'file' }); const c = w.win('card'); assert.ok(c.shown);
  w.g.heard.rects(c.webContents, [{ x: 0, y: 0, width: 400, height: 200 }]); w.point = { x: c.b.x + 50, y: c.b.y + 50 };
  await w.pass(9000); assert.ok(!c.dead); w.point = { x: 5, y: 500 }; await w.pass(8000); assert.ok(c.dead);
});

test('a page that crashes comes back', async () => {
  const w = world(); await w.g.start(); await w.pass(300); const d = w.win('dock');
  d.webContents.emit('render-process-gone'); assert.ok(d.dead); await w.pass(2500); assert.ok(w.win('dock'));
});

// ---------- What pages may ask for ----------
function desk(helper = {}, more = {}) {
  const handlers = {}, calls = [], opened = [], dir = tmp(), me = {}, told = [];
  saveGlass(path.join(dir, 'glass.json'), { on: true });
  const glass = { owns: s => s === me, screenOf: () => ({ x: 0, y: 0, width: 1920, height: 1080 }), docks: () => [], tell: d => told.push(d), lookSoon() {}, closePanel() {}, openPanel: async () => true, viewOf: () => null, running: () => true, start: async () => {}, stop() {}, refresh: async () => {}, showCard: async c => told.push({ card: c }), hideCard() {}, heard: {}, count: () => 1, rest() {} };
  const g = createGlassDesktop({ ...more,
    ipcMain: { handle: (c, f) => { handlers[c] = f; }, on() {} }, app: { getPath: () => dir }, nativeImage: {}, screen: {}, BrowserWindow: class {}, appDir: '/x', dataDir: dir, appData: dir, isWin: true, log() {}, send() {}, glass,
    shell: { openExternal: async u => opened.push(u), openPath: async p => { opened.push(p); return ''; }, showItemInFolder: p => opened.push(`folder ${p}`) },
    getHelper: () => ({ call: async (c, a) => { calls.push([c, a]); return typeof helper[c] === 'function' ? helper[c](a) : helper[c] ?? null; } }), getTaskbar: () => ({ act: async (...a) => { calls.push(['act', ...a]); return { ok: true }; }, windowsOf: () => [] }), taskbarOn: () => true, openMain() {}, openTab() {}, setMode: async m => calls.push(['mode', m]), setTimer: (f, ms) => setTimeout(f, Math.min(ms, 5)),
  });
  return { g, handlers, calls, opened, told, ask: async (c, r) => handlers[c]({ sender: me }, r), stranger: async (c, r) => handlers[c]({ sender: {} }, r) };
}

test('only the glass pages are answered, and only about things Gel gave them', async () => {
  const d = desk({ 'glass-sound': { outputs: 'dev-1\tSpeakers\t1\tHDAUDIO\t1', apps: 'c:\\g.exe\tGame\t1\t0\t1' }, 'glass-output': true, 'glass-app-volume': 1, 'glass-icon': 'AAAA' });
  await d.g.apply();
  assert.deepEqual(await d.stranger('glass:act', { name: 'bin' }), { ok: false });
  for (const bad of [{ id: 'C:\\x.exe', action: 'click' }, { id: 'p1', action: 'format' }, { id: 'p1', action: 'focus' }, { id: 'p1', action: 'focus', index: -1 }]) assert.deepEqual(await d.ask('glass:app', bad), { ok: false }, JSON.stringify(bad));
  assert.equal((await d.ask('glass:app', { id: 'p1', action: 'click' })).ok, true);
  assert.deepEqual(await d.ask('glass:output', { n: 0 }), { ok: false }, 'nothing listed yet');
  const s = await d.ask('glass:sound'); assert.equal(JSON.stringify(s).includes('dev-1'), false, 'the page never learns ids');
  assert.equal((await d.ask('glass:output', { n: 0 })).ok, true); assert.deepEqual(d.calls.filter(c => c[0] === 'glass-output').pop()[1], { id: 'dev-1' });
  assert.equal((await d.ask('glass:app-volume', { n: 0, level: 9 })).ok, true); assert.deepEqual(d.calls.filter(c => c[0] === 'glass-app-volume').pop()[1], { exe: 'c:\\g.exe', level: 1 });
  assert.deepEqual(await d.ask('glass:app-volume', { n: 5, level: 1 }), { ok: false }); assert.deepEqual(await d.ask('glass:act', { name: 'reg-set' }), { ok: false });
  assert.deepEqual(await d.ask('glass:file', { key: 'C:\\x' }), { ok: false });
});

test('results open by number: apps, files, settings and the web', async () => {
  const d = desk({ 'glass-apps': [{ id: 'App!x', name: 'Display thing' }], 'glass-launch': true, 'glass-files': [{ path: 'C:\\d\\display.txt', type: 'Text', size: 5 }] });
  await d.g.apply();
  const r = await d.ask('glass:search', { query: 'display', kind: 'all' }); await new Promise(x => setTimeout(x, 60));
  const all = d.told.find(t => t.results).results.results; assert.ok(all.length > r.results.length); assert.equal(JSON.stringify(all).includes('C:\\\\d'), false);
  const open = k => d.ask('glass:result', { n: all.find(x => x.kind === k).n });
  await open('apps'); await open('settings'); await open('files'); await open('web');
  assert.deepEqual(d.calls.filter(c => c[0] === 'glass-launch').pop()[1], { id: 'App!x' });
  assert.deepEqual(d.opened, ['ms-settings:display', 'C:\\d\\display.txt', 'https://www.google.com/search?q=display']);
  assert.deepEqual(await d.ask('glass:result', { n: 99 }), { ok: false });
});

test('Do Not Disturb and dark mode', async () => {
  const d = desk({ 'reg-get': [{ kind: 'DWord', value: 1 }] }); await d.g.apply();
  assert.equal(d.g.quiet(), false); await d.ask('glass:act', { name: 'quiet' }); assert.equal(d.g.quiet(), true);
  await d.ask('glass:act', { name: 'mode' }); assert.deepEqual(d.calls.pop(), ['mode', 'dark']);
});

test('the glass pages do nothing by themselves: no blur, no blending, nothing moving for ever, no scripts from elsewhere', () => {
  for (const f of ['glass.css', 'dock.css', 'bar.css', 'panel.css', 'card.css']) assert.doesNotMatch(src(f).replace(/\/\*[\s\S]*?\*\//g, ''), /backdrop-filter|mix-blend-mode|infinite|blur\(/, f);
  for (const p of ['dock', 'bar', 'panel', 'card']) { const h = src(`${p}.html`); assert.match(h, /default-src 'none'; script-src 'self'/); assert.doesNotMatch(h, /https?:|onclick/); for (const m of h.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(fs.existsSync(path.join(__dirname, '..', 'src', 'glass', m[1])), m[1]); }
  const pkg = require('../package.json'); assert.ok(pkg.build.files.includes('preload-glass.js'));
});

test('the Windows key: Windows\' own until you choose, and only for things Gel has', async () => {
  assert.equal(sanitizeGlass({}).winKey, 'start'); assert.equal(sanitizeGlass({ winKey: 'format' }).winKey, 'start'); assert.equal(sanitizeGlass({ winKey: 'settings' }).winKey, 'settings');
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'desktop', 'win', 'key.cs'), 'utf8').includes('0x47454C'), true, 'the mark Gel puts on its own key presses');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8'), /new UIntPtr\(0x47454C\)/);
});

test('the bar\'s menus reach the window in front, by a short list of names', async () => {
  const d = desk({ shortcut: true, minimize: true }); await d.g.apply();
  assert.deepEqual(await d.ask('glass:act', { name: 'shortcut', value: 'copy' }), { ok: false }, 'no window yet');
  assert.deepEqual(await d.ask('glass:act', { name: 'shortcut', value: 'format' }), { ok: false });
  assert.equal(d.calls.some(c => c[0] === 'shortcut'), false);
  const { SHORTCUTS } = require('../desktop/glass-ipc');
  for (const m of src('settings.js').matchAll(/^    (?:app|file|edit|view|window): .*$/gm)) for (const i of m[0].matchAll(/\['[^']+', '([^'@]+)'/g)) assert.ok(SHORTCUTS.includes(i[1]), i[1]);
});

test('the app grid lists your apps by name, without uninstallers, and opens them by number', async () => {
  const d = desk({ 'glass-apps': [{ id: 'z', name: 'Zed' }, { id: 'u', name: 'Uninstall Zed' }, { id: 'a', name: 'Alpha' }], 'glass-launch': true }); await d.g.apply();
  const r = await d.ask('glass:search', { query: '', kind: 'launch' }); assert.deepEqual(r.results.map(x => x.name), ['Alpha', 'Zed']);
  await d.ask('glass:result', { n: 1 }); assert.deepEqual(d.calls.filter(c => c[0] === 'glass-launch').pop()[1], { id: 'z' });
});

test('the settings menu opens only Windows pages Gel knows, and power needs a word it knows', async () => {
  const changed = [], d = desk({ 'glass-power': true }, { change: async p => changed.push(p) }); await d.g.apply();
  assert.equal((await d.ask('glass:act', { name: 'page', value: 'network-wifi' })).ok, true); assert.equal(d.opened.pop(), 'ms-settings:network-wifi');
  for (const bad of ['../x', 'http://x', null, {}]) assert.deepEqual(await d.ask('glass:act', { name: 'page', value: bad }), { ok: false });
  assert.deepEqual(await d.ask('glass:act', { name: 'power', value: 'format' }), { ok: false }); assert.equal(d.calls.some(c => c[0] === 'glass-power'), false);
  await d.ask('glass:act', { name: 'power', value: 'lock' }); assert.deepEqual(d.calls.filter(c => c[0] === 'glass-power'), [['glass-power', { action: 'lock' }]]);
  await d.ask('glass:act', { name: 'change', value: { size: 60, on: false, screens: 'main' } }); assert.deepEqual(changed, [{ size: 60 }]);
  assert.deepEqual(await d.ask('glass:act', { name: 'change', value: { on: false } }), { ok: false });
  // every page the menu links to is one of them
  const { SETTINGS } = require('../desktop/search'), pages = new Set(SETTINGS.map(s => s.page));
  for (const m of src('settings.js').matchAll(/windows\('[^']+', '([^']+)'/g)) assert.ok(pages.has(m[1]), m[1]);
});

test('looking like a Mac, Settings is Gel\'s own wherever it is opened from', async () => {
  const d = desk({ 'glass-apps': [{ id: 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel', name: 'Settings' }], 'glass-launch': true }); await d.g.apply();
  const settings = async () => { const r = await d.ask('glass:search', { query: '', kind: 'launch' }); return d.ask('glass:result', { n: r.results[0].n }); };
  await settings(); assert.equal(d.calls.filter(c => c[0] === 'glass-launch').length, 1, 'Windows\' own until then');
  d.g.set({ mac: true }); assert.equal((await settings()).ok, true); assert.equal(d.calls.filter(c => c[0] === 'glass-launch').length, 1);
  await d.ask('glass:act', { name: 'sound-settings' }); assert.deepEqual(d.opened, []);
  // A link inside the menu still reaches Windows' page
  await d.ask('glass:act', { name: 'page', value: 'sound' }); assert.deepEqual(d.opened, ['ms-settings:sound']);
});

test('the settings menu\'s own switches take numbers and short words only', async () => {
  const d = desk({ 'glass-mouse': { speed: 20 }, 'glass-idle': {}, 'glass-startup': a => (a.id == null ? [{ id: 'Run|A', name: 'A', on: true, fixed: false }, { id: 'Run|B', name: 'B', on: true, fixed: true }] : true) }); await d.g.apply();
  const act = (name, value) => d.ask('glass:act', { name, value }), last = c => d.calls.filter(x => x[0] === c).pop()[1];
  for (const [n, v] of [['mouse', {}], ['mouse', { speed: 'x' }], ['idle', { what: 'format', minutes: 5 }], ['idle', { what: 'screen', minutes: -1 }], ['startup', { n: 0, on: false }], ['tab', 'constructor'], ['tab', 'x']]) assert.deepEqual(await act(n, v), { ok: false }, `${n} ${JSON.stringify(v)}`);
  await act('mouse', { speed: 99 }); assert.deepEqual(last('glass-mouse'), { speed: 20 });
  await act('idle', { what: 'sleep', minutes: 30 }); assert.deepEqual(last('glass-idle'), { what: 'sleep', minutes: 30 });
  const list = await d.ask('glass:part', { name: 'startup' }); assert.equal(JSON.stringify(list).includes('Run|'), false);
  assert.equal((await act('startup', { n: 0, on: false })).ok, true); assert.deepEqual(last('glass-startup'), { id: 'Run|A', on: false });
  assert.deepEqual(await act('startup', { n: 1, on: false }), { ok: false });
});
