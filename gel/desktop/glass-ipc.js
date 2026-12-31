// The glass desktop, main process: what its pages may ask for, and who answers. The pages only
// ever send ids and numbers Gel gave them (a dock id, a result's number, an output's number) and
// words from short lists; paths, windows and programs stay here.
const fs = require('fs');
const path = require('path');
const S = require('./settings');
const { createGlass } = require('./glass');
const { hwndOf } = require('./live');
const { loadGlass, saveGlass } = require('./glass-settings');
const { createShare } = require('./share');
const os = require('os');
const { readPods } = require('./pods');
const { gather, SETTINGS } = require('./search');
const { parseWindows } = require('./taskbar');

const DOCK_ID = /^[pw]\d{1,20}$/;
const APP_ACTIONS = ['click', 'new', 'focus', 'close', 'closeAll', 'pin', 'unpin'];
const FORM = { 0: 'speaker', 1: 'speaker', 2: 'speaker', 3: 'headphones', 5: 'headphones', 8: 'digital', 9: 'screen' };

// "Headphones (AirPods Pro)" is AirPods Pro; "Speakers (Realtek(R) Audio)" stays what it is
function outputName(full) {
  const m = /^(?:headphones|headset|earphones)\s*\((.+)\)$/i.exec(full);
  return (m ? m[1] : full).replace(/\s*(stereo|hands-free( ag audio)?)$/i, '').replace(/^\d+-\s*/, '').trim() || full;
}
function parseSound(r) {
  const lines = t => String(t || '').split('\n').filter(Boolean).map(l => l.split('\t'));
  const outputs = lines(r && r.outputs).filter(p => p.length >= 5).map(p => {
    const bluetooth = /^BTH/i.test(p[3]), name = outputName(p[1]);
    return { id: p[0], name, kind: /airpods/i.test(name) ? 'pods' : FORM[p[2]] || 'speaker', bluetooth, on: p[4] === '1' };
  });
  const apps = lines(r && r.apps).filter(p => p.length >= 5).map(p => ({ exe: p[0], name: p[1], level: Math.max(0, Math.min(1, Number(p[2]) || 0)), muted: p[3] === '1', playing: p[4] === '1' }));
  return { outputs, apps };
}

const MENUS = ['gel', 'app', 'file', 'edit', 'view', 'window'];
const SHORTCUTS = ['new', 'open', 'save', 'print', 'tab', 'undo', 'redo', 'cut', 'copy', 'paste', 'all', 'find', 'bigger', 'smaller', 'actual', 'reload', 'full', 'zoom', 'left', 'right', 'close', 'minimize'];
// Windows' Settings app, and which of Gel's own pages shows the same things as one of its pages
const SYSTEM_SETTINGS = /immersivecontrolpanel/i;
const OWN_PAGE = { display: 'display', sound: 'sound', notifications: 'quiet', powersleep: 'power', storagesense: 'storage', bluetooth: 'bluetooth', mousetouchpad: 'mouse', 'network-wifi': 'wifi', 'network-status': 'wifi', 'personalization-background': 'look', colors: 'look', taskbar: 'dock', startupapps: 'apps', about: 'general' };
const OWN_PAGES = new Set(Object.values(OWN_PAGE).concat(['keyboard', 'account']));
const TABS = { wallpaper: 'dt-wallpaper', colours: 'dt-colours' };
// Not worth a place among your apps
const LEFT_OUT = /^uninstall|\b(uninstall(er)?|readme|release notes|documentation)\b|^https?:/i;

function createGlassDesktop(o) {
  const { ipcMain, app, shell, nativeImage, screen, BrowserWindow, appDir, dataDir, appData, isWin, log, getHelper, getTaskbar, taskbarOn } = o;
  const setTimer = o.setTimer || setTimeout, clearTimer = o.clearTimer || clearTimeout, now = o.now || Date.now;
  const file = path.join(dataDir, 'glass.json');
  let settings = loadGlass(file), glass = null, safe = false, spaced = false;
  const wantsTaskbar = () => settings.on && settings.dock && settings.hideTaskbar;
  const helper = (cmd, args, opts) => getHelper().call(cmd, args || {}, opts);
  const quietly = p => Promise.resolve(p).catch(err => { log(`glass: ${err.message}`); return null; });
  const wait = ms => new Promise(r => setTimer(r, ms));

  // ---------- The dock ----------
  const sent = new Map();
  let frontName = '', barsTold = null, frontWin = 0;
  async function dockChanged(list) {
    if (!glass) return;
    let front = '';
    // The window the bar's menus are about: not one of Gel's own that has just opened over it
    const inFront = list.find(w => w.front && !/^Gel glass/.test(w.title));
    if (inFront) frontWin = inFront.hwnd; else if (!glass.viewOf()) frontWin = 0;
    const kept = !inFront && glass.viewOf() ? frontName : '';
    for (const d of glass.docks()) {
      const near = screen.dipToScreenRect ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
      const items = await getTaskbar().dock({ near, wins: list });
      const f = items.find(i => i.front);
      if (f) front = f.name;
      const text = JSON.stringify(items);
      if (sent.get(d.pane) === text) continue;
      sent.set(d.pane, text);
      d.send({ items });
    }
    for (const p of sent.keys()) if (!p.win) sent.delete(p);
    if (!settings.dock) { const w = list.find(x => x.front); front = w ? w.title : ''; }
    front = front || kept;
    frontName = front;
    if (front !== barsTold) { barsTold = front; glass.tell({ front }); }
    checkBackdrop();
  }
  // Sharper pictures than the island needs: the dock shows them bigger
  async function shellIcon(what) {
    if (!settings.on || safe) return undefined;
    const png = await helper('glass-icon', { what, size: 128 }, { timeout: 15000 });
    return png ? `data:image/png;base64,${png}` : null;
  }

  // ---------- The wallpaper behind the glass ----------
  // Windows can't blur what's behind a see-through window, so the glass shows the wallpaper itself,
  // made tiny (which blurs it) once each time it changes. Nothing is blurred while you use the PC.
  let backdrop = { stamp: '', url: '', top: 0.5, bottom: 0.5, middle: 0.5 }, looked = -Infinity;
  const wallpaperFile = () => path.join(appData || '', 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
  const stampOf = () => { try { const s = fs.statSync(wallpaperFile()); return `${s.mtimeMs}:${s.size}`; } catch (_) { return ''; } };
  const lightness = (img, from, to) => {
    const { width, height } = img.getSize(), px = img.toBitmap();
    let sum = 0, n = 0;
    for (let y = Math.floor(height * from); y < Math.max(Math.floor(height * from) + 1, height * to); y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; sum += (px[i] * 0.07 + px[i + 1] * 0.72 + px[i + 2] * 0.21) / 255; n++; }
    return n ? sum / n : 0.5;
  };
  function readBackdrop() {
    const stamp = stampOf();
    if (stamp === backdrop.stamp) return backdrop;
    backdrop = { stamp, url: '', top: 0.5, bottom: 0.5, middle: 0.5 };
    try {
      const img = stamp && nativeImage.createFromBuffer(fs.readFileSync(wallpaperFile()));
      if (img && !img.isEmpty()) {
        const small = img.resize({ width: 56, quality: 'good' });
        backdrop = { stamp, url: small.toDataURL(), top: lightness(small, 0, 0.06), bottom: lightness(small, 0.88, 1), middle: lightness(small, 0, 1) };
      }
    } catch (err) { log(`glass: the wallpaper couldn't be read: ${err.message}`); }
    return backdrop;
  }
  function checkBackdrop() {
    if (now() - looked < 5000) return;
    looked = now();
    if (stampOf() !== backdrop.stamp && glass) { readBackdrop(); glass.tell({ backdrop: true }); }
  }

  // ---------- Sound ----------
  let sound = { outputs: [], apps: [] };
  const appIcons = new Map();
  async function readSound() { sound = parseSound(await helper('glass-sound', {}, { timeout: 15000 })); return sound; }
  async function soundForPage() {
    await readSound();
    const apps = [];
    for (const [n, a] of sound.apps.entries()) {
      if (!appIcons.has(a.exe)) appIcons.set(a.exe, await quietly(shellIcon(a.exe)) || '');
      apps.push({ n, name: a.name, level: a.level, muted: a.muted, icon: appIcons.get(a.exe) });
    }
    return { ok: true, outputs: sound.outputs.map((d, n) => ({ n, name: d.name, kind: d.kind, on: d.on })), apps, pods: lastPods && now() - lastPods.at < 10 * 60 * 1000 && sound.outputs.some(d => d.on && d.kind === 'pods') ? lastPods.pods : null };
  }

  // ---------- AirPods and other headphones connecting ----------
  let output = null, lastPods = null, deviceTimer = null, listening = false;
  function onDevices() {
    if (!settings.on || !settings.pods) return;
    if (deviceTimer) clearTimer(deviceTimer);
    deviceTimer = setTimer(() => { deviceTimer = null; quietly(checkOutput(true)); }, 1200);
  }
  async function checkOutput(tell) {
    const s = await readSound(), cur = s.outputs.find(d => d.on) || null, was = output;
    output = cur ? cur.id : '';
    if (!tell || !cur || was === null || was === cur.id || !cur.bluetooth) return;
    if (cur.kind !== 'pods') { await glass.showCard({ kind: 'headphones', name: cur.name }); return; }
    const pods = await listenForPods();
    await glass.showCard({ kind: 'pods', name: cur.name, pods });
  }
  async function listenForPods() {
    if (listening) return null;
    listening = true;
    try {
      await helper('glass-pods', { start: true }, { timeout: 20000 });
      for (let i = 0; i < 10; i++) {
        await wait(700);
        const pods = readPods(await helper('glass-pods', {}));
        if (pods && i >= 1) { lastPods = { at: now(), pods }; return pods; }
      }
    } catch (err) { log(`glass: AirPods: ${err.message}`); } finally { listening = false; quietly(helper('glass-pods', { stop: true })); }
    return null;
  }

  // ---------- Share ----------
  const received = [];
  const share = o.share || createShare({
    dir: () => app.getPath('downloads'), log,
    onState: s => { if (glass) glass.tell({ share: { on: s.on } }); },
    onFile: f => {
      received.push(f);
      while (received.length > 30) received.shift();
      let thumb = '';
      if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name) && f.size < 40e6) { try { const i = nativeImage.createFromPath(f.file); if (!i.isEmpty()) thumb = i.resize({ width: 160 }).toDataURL(); } catch (_) { /* no picture */ } }
      f.key = `f${now()}${received.length}`;
      if (glass && settings.on) quietly(glass.showCard({ kind: 'file', key: f.key, name: f.name, size: f.size, device: f.device, via: f.via, thumb }));
    },
  });

  // ---------- Search ----------
  let apps = null, appsAt = -Infinity, asking = 0, results = [];
  const resultIcons = new Map();
  async function knownApps() {
    if (!apps || now() - appsAt > 5 * 60 * 1000) {
      const fresh = helper('glass-apps', {}, { timeout: 20000 }).then(l => { apps = (l || []).filter(a => a && a.id && a.name); appsAt = now(); return apps; });
      if (!apps) await quietly(fresh); else quietly(fresh);
    }
    return apps || [];
  }
  async function find({ query, kind }) {
    const text = String(query || '').slice(0, 120), k = kind === 'launch' ? 'apps' : ['all', 'apps', 'settings', 'files', 'actions', 'web'].includes(kind) ? kind : 'all', me = ++asking;
    if (!text.trim() && kind === 'launch') { results = (await knownApps()).filter(a => !LEFT_OUT.test(a.name)).sort((a, b) => a.name.localeCompare(b.name)).map(a => ({ kind: 'apps', name: a.name, note: '', id: a.id })); return { ok: true, id: me, results: results.map((r, n) => ({ n, kind: 'apps', name: r.name, note: '', icon: resultIcons.get(r.id) || '', act: '' })) }; }
    if (!text.trim()) { knownApps(); results = []; return { ok: true, id: me, results: [] }; }
    const list = await knownApps();
    const show = files => {
      results = gather({ query: text, kind: k, apps: list, files });
      return { ok: true, id: me, results: results.map((r, n) => ({ n, kind: r.kind, name: r.name, note: r.note, icon: r.id ? resultIcons.get(r.id) || '' : '', act: r.act || '' })) };
    };
    if ((k === 'all' || k === 'files') && text.trim().length > 1) {
      // The rest shows at once; files follow when Windows' index has answered
      helper('glass-files', { text, most: k === 'files' ? 20 : 6 }, { timeout: 8000 })
        .then(files => wait(20).then(() => { if (me === asking && files && files.length && glass) glass.tell({ results: show(files) }); })).catch(err => log(`glass: files: ${err.message}`));
    }
    return show([]);
  }
  async function resultIcon(n) {
    const r = results[n];
    if (!r) return '';
    const key = r.id || r.path;
    if (!key || (r.kind !== 'apps' && r.kind !== 'files')) return '';
    if (!resultIcons.has(key)) resultIcons.set(key, await quietly(shellIcon(r.id ? `shell:AppsFolder\\${r.id}` : r.path)) || '');
    return resultIcons.get(key);
  }
  async function openResult(n, folder, sender) {
    const r = results[n];
    if (!r) return { ok: false };
    if (r.kind === 'actions') return act(r.act, null, sender);
    if (settings.mac && r.kind === 'apps' && SYSTEM_SETTINGS.test(r.id)) return ownSettings('', sender);
    if (settings.mac && r.kind === 'settings' && OWN_PAGE[r.page]) return ownSettings(OWN_PAGE[r.page], sender);
    if (glass) glass.closePanel();
    if (r.kind === 'apps') return { ok: !!await helper('glass-launch', { id: r.id }) };
    if (r.kind === 'files') { if (folder) { shell.showItemInFolder(r.path); return { ok: true }; } const err = await shell.openPath(r.path); return { ok: !err }; }
    await shell.openExternal(r.kind === 'web' ? r.url : `ms-settings:${r.page}`);
    return { ok: true };
  }

  // Gel's own settings, at one of its pages
  async function ownSettings(page, sender) {
    if (!glass) return { ok: false };
    if (glass.viewOf() === 'settings') { if (page) glass.tell({ page }); return { ok: true }; }
    await glass.openPanel('settings', { sender: sender || null, what: page });
    return { ok: true };
  }
  // Windows' page, or Gel's own while the PC looks like a Mac
  const pageFor = (page, sender) => { if (settings.mac && OWN_PAGE[page]) return ownSettings(OWN_PAGE[page], sender); glass.closePanel(); return shell.openExternal(`ms-settings:${page}`).then(() => ({ ok: true })); };

  // ---------- Control centre ----------
  const darkNow = async () => { const r = await helper('reg-get', { items: [{ path: S.KEY.personalize, name: 'AppsUseLightTheme' }] }); return !!(r && r[0] && Number(r[0].value) === 0 && r[0].kind); };
  let starts = [];
  async function part(name) {
    switch (name) {
      case 'bluetooth': return helper('glass-bluetooth', {}, { timeout: 15000 });
      case 'brightness': { const v = await helper('glass-brightness', {}, { timeout: 15000 }); return { there: v >= 0, level: v }; }
      case 'volume': return helper('volume', {});
      case 'media': { const m = await helper('media', { known: '' }); if (!m || m.state === 'none') return { state: 'none' }; return { state: m.state, title: m.title, artist: m.artist, cover: m.cover ? `data:${m.cover.mime};base64,${m.cover.data}` : '' }; }
      case 'dark': return { on: await darkNow() };
      case 'quiet': return { on: settings.quiet };
      case 'pc': { let user = ''; try { user = os.userInfo().username; } catch (_) { /* no name */ } const c = os.cpus()[0]; return { name: os.hostname(), user, windows: os.version(), build: os.release(), chip: c ? c.model.replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').trim() : '', memory: Math.round(os.totalmem() / 1024 ** 3) }; }
      case 'network': case 'drives': case 'mouse': case 'idle': return helper(`glass-${name}`, {}, { timeout: 15000 });
      case 'startup': starts = (await helper('glass-startup', {}, { timeout: 15000 })) || []; return starts.map((a, n) => ({ n, name: a.name, on: !!a.on, fixed: !!a.fixed }));
      case 'share': return Object.assign({ received: received.slice(-3).reverse().map(f => ({ key: f.key, name: f.name })) }, share.state());
      default: return null;
    }
  }
  // Changes the settings menu may make to the glass desktop itself (checked again when saved)
  const MAY_SET = ['look', 'size', 'hide', 'bounce', 'clock', 'winKey', 'pods', 'pointer'];
  const PAGES = new Set(SETTINGS.map(s => s.page));
  // Things a button (or Search) can do
  async function act(name, value, sender) {
    const from = sender || null;
    switch (name) {
      case 'search': case 'control': case 'sound': case 'share': case 'settings': case 'launch': {
        if (!glass) return { ok: false };
        if (name === 'settings' && OWN_PAGES.has(value)) return ownSettings(value, from);
        const opened = await glass.openPanel(name, { sender: from });
        if (opened && name === 'share') { const s = await share.start(); glass.tell({ shareInfo: s }); }
        return { ok: true };
      }
      // The bar's menus: which one, and where its name is
      case 'menu': {
        const v = value && typeof value === 'object' ? value : {}, what = MENUS.includes(v.what) ? v.what : 'gel';
        if (!glass) return { ok: false };
        await glass.openPanel('menu', { sender: from, what, x: Number.isFinite(v.x) ? Math.max(0, Math.min(8000, v.x)) : 0 });
        return { ok: true };
      }
      case 'shortcut': {
        const hwnd = frontWin;
        glass.closePanel();
        if (!SHORTCUTS.includes(value) || !hwnd) return { ok: false };
        await wait(60);
        if (value === 'close') return { ok: !!await helper('close-window', { hwnd }) };
        if (value === 'minimize') return { ok: !!await helper('minimize', { hwnd }) };
        return { ok: !!await helper('shortcut', { hwnd, name: value }) };
      }
      case 'close': glass.closePanel(); return { ok: true };
      case 'share-stop': share.stop(); return { ok: true };
      case 'page': if (!PAGES.has(value)) return { ok: false }; glass.closePanel(); await shell.openExternal(`ms-settings:${value}`); return { ok: true };
      case 'store': glass.closePanel(); await shell.openExternal('ms-windows-store:'); return { ok: true };
      case 'tasks': glass.closePanel(); await helper('glass-tasks'); return { ok: true };
      case 'power': if (!['lock', 'sleep', 'restart', 'shutdown', 'signout'].includes(value)) return { ok: false }; glass.closePanel(); await wait(200); await helper('glass-power', { action: value }); return { ok: true };
      case 'change': {
        const patch = {};
        for (const k of MAY_SET) if (value && typeof value === 'object' && k in value) patch[k] = value[k];
        if (!Object.keys(patch).length) return { ok: false };
        await o.change(patch);
        return { ok: true, settings };
      }
      case 'gel': glass.closePanel(); o.openMain(); return { ok: true };
      case 'tab': if (typeof value !== 'string' || !Object.hasOwn(TABS, value)) return { ok: false }; glass.closePanel(); o.openTab(TABS[value]); return { ok: true };
      case 'mouse': {
        const v = value && typeof value === 'object' ? value : {}, args = {};
        if (Number.isInteger(v.speed)) args.speed = Math.max(1, Math.min(20, v.speed));
        if (Number.isInteger(v.lines)) args.lines = Math.max(1, Math.min(20, v.lines));
        if (typeof v.swap === 'boolean') args.swap = v.swap;
        if (!Object.keys(args).length) return { ok: false };
        return { ok: true, now: await helper('glass-mouse', args) };
      }
      case 'idle': {
        const v = value && typeof value === 'object' ? value : {};
        if (!['screen', 'sleep'].includes(v.what) || !Number.isInteger(v.minutes) || v.minutes < 0 || v.minutes > 600) return { ok: false };
        return { ok: true, now: await helper('glass-idle', { what: v.what, minutes: v.minutes }, { timeout: 15000 }) };
      }
      case 'startup': {
        const a = value && Number.isInteger(value.n) ? starts[value.n] : null;
        if (!a || a.fixed) return { ok: false };
        await helper('glass-startup', { id: a.id, on: !!value.on }, { timeout: 15000 });
        return { ok: true };
      }
      case 'edit': glass.closePanel(); o.openTab('dt-glass'); return { ok: true };
      case 'bluetooth': return Object.assign({ ok: true }, await helper('glass-bluetooth', { on: !!value }, { timeout: 15000 }));
      case 'brightness': return { ok: true, level: await helper('glass-brightness', { level: Math.max(0, Math.min(100, Math.round(Number(value) || 0))) }, { timeout: 15000 }) };
      case 'mode': { const dark = value == null ? !await darkNow() : !!value; await o.setMode(dark ? 'dark' : 'light'); return { ok: true, on: dark }; }
      case 'quiet': set({ quiet: value == null ? !settings.quiet : !!value }); return { ok: true, on: settings.quiet };
      case 'taskview': case 'project': case 'screenshot': case 'record': case 'desktop': case 'start': case 'notifications': case 'quick':
        glass.closePanel();
        await wait(name === 'screenshot' || name === 'record' ? 300 : 210);
        await helper('keys', { name });
        return { ok: true };
      case 'tray': return { ok: taskbarOn() ? await getTaskbar().tray() : false };
      case 'bin': glass.closePanel(); await helper('glass-bin-open'); return { ok: true };
      case 'bin-look': { const n = await helper('glass-bin'); return { ok: true, full: n > 0 }; }
      case 'sound-settings': return pageFor('sound', from);
      case 'bluetooth-settings': return pageFor('bluetooth', from);
      case 'quiet-settings': return pageFor('notifications', from);
      default: return { ok: false };
    }
  }

  // ---------- From the pages ----------
  const on = (ch, fn) => ipcMain.handle(ch, async (e, r) => {
    if (!isWin || !glass || !glass.owns(e && e.sender)) return { ok: false };
    try { return await fn(r && typeof r === 'object' ? r : {}, e.sender); } catch (err) { log(`${ch}: ${err.message}`); return { ok: false }; }
  });
  on('glass:ready', (_r, s) => { sent.clear(); barsTold = null; glass.lookSoon(); return { ok: true, settings, theme: o.theme ? o.theme() : null, front: frontName, share: share.state().on, view: glass.viewOf() }; });
  on('glass:backdrop', (_r, s) => { const b = readBackdrop(); return { ok: true, url: b.url, top: b.top, bottom: b.bottom, middle: b.middle, screen: glass.screenOf(s) }; });
  on('glass:app', (r, s) => {
    if (typeof r.id !== 'string' || !DOCK_ID.test(r.id) || !APP_ACTIONS.includes(r.action)) return { ok: false };
    const withIndex = r.action === 'focus' || r.action === 'close';
    if (withIndex && !(Number.isInteger(r.index) && r.index >= 0 && r.index <= 50)) return { ok: false };
    // The Settings icon opens Gel's own (unless Windows' is already open: then it's that one you want)
    if (settings.mac && (r.action === 'click' || r.action === 'new') && getTaskbar().appOf) { const a = getTaskbar().appOf(r.id); if (a && SYSTEM_SETTINGS.test(a.app) && (r.action === 'new' || !a.windows)) return ownSettings('', s); }
    const b = glass.screenOf(s), near = b && screen.dipToScreenRect ? screen.dipToScreenRect(null, b) : b;
    return getTaskbar().act(r.id, r.action, { index: withIndex ? r.index : null, near }).then(x => { glass.lookSoon(); return x; });
  });
  on('glass:windows', r => (typeof r.id === 'string' && DOCK_ID.test(r.id) ? { ok: true, windows: getTaskbar().windowsOf(r.id).map(w => ({ index: w.index, title: w.title })) } : { ok: false }));
  on('glass:move', r => (typeof r.id === 'string' && DOCK_ID.test(r.id) && Number.isInteger(r.to) && r.to >= 0 && r.to <= 60 ? getTaskbar().move(r.id, r.to).then(x => { glass.lookSoon(); return x; }) : { ok: false }));
  on('glass:act', (r, s) => act(String(r.name || ''), r.value, s));
  on('glass:part', async r => ({ ok: true, value: await part(String(r.name || '')) }));
  on('glass:sound', () => soundForPage());
  on('glass:output', async r => {
    const d = sound.outputs[r.n];
    if (!Number.isInteger(r.n) || !d) return { ok: false };
    output = d.id; // you chose it here, so no card about it
    return { ok: !!await helper('glass-output', { id: d.id }) };
  });
  on('glass:app-volume', async r => {
    const a = sound.apps[r.n], args = {};
    if (!Number.isInteger(r.n) || !a) return { ok: false };
    if (r.level != null) args.level = Math.max(0, Math.min(1, Number(r.level) || 0));
    if (r.mute != null) args.mute = !!r.mute;
    return { ok: await helper('glass-app-volume', Object.assign({ exe: a.exe }, args)) > 0 };
  });
  on('glass:search', r => find(r));
  on('glass:result-icon', async r => ({ ok: true, icon: Number.isInteger(r.n) ? await resultIcon(r.n) : '' }));
  on('glass:result', (r, s) => (Number.isInteger(r.n) ? openResult(r.n, r.folder === true, s) : { ok: false }));
  on('glass:file', async r => {
    const f = received.find(x => x.key === r.key);
    if (!f || !fs.existsSync(f.file)) return { ok: false };
    if (r.open === true) { const err = await shell.openPath(f.file); glass.hideCard(); return { ok: !err }; }
    shell.showItemInFolder(f.file);
    glass.hideCard();
    return { ok: true };
  });
  on('glass:dismiss', () => { glass.hideCard(); return { ok: true }; });
  if (ipcMain.on) {
    const n = v => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
    const box = r => { if (!r || typeof r !== 'object') return null; const b = { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) }; return Object.values(b).some(v => v === null) ? null : b; };
    const from = fn => (e, v) => { if (glass && e && e.sender) fn(e.sender, v); };
    ipcMain.on('glass:pong', from(s => glass.heard.pong(s)));
    ipcMain.on('glass:drew', from((s, ok) => glass.heard.drew(s, ok === true)));
    ipcMain.on('glass:press', from((s, d) => glass.heard.press(s, d === true)));
    ipcMain.on('glass:devices', from(s => glass.heard.devices(s)));
    ipcMain.on('glass:rects', from((s, r) => { if (r && Array.isArray(r.list)) glass.heard.rects(s, r.list.slice(0, 12).map(box).filter(Boolean), box(r.dock)); }));
  }

  // ---------- On and off ----------
  function getGlass() {
    if (!glass && isWin && BrowserWindow && screen) {
      const h = getHelper();
      glass = o.glass || createGlass({
        BrowserWindow, screen, appDir, preload: path.join(appDir, 'preload-glass.js'), getSettings: () => settings, log, onDrew: o.onDrew, idleSeconds: o.idleSeconds, onDevices,
        taskbarHidden: () => wantsTaskbar() || taskbarOn(),
        windows: async () => parseWindows(await helper('windows')), covered: () => helper('covered'),
        data: { space: list => { const places = list.map(r => [r.x, r.y, r.width, r.height].join(',')).join(';'); if (places || spaced) { spaced = !!places; quietly(helper('bar-space', { places }, { timeout: 15000 })); } }, dockChanged, panelClosed: () => { asking++; }, front: w => { if (w.getNativeWindowHandle) quietly(helper('focus', { hwnd: hwndOf(w) })); } },
      });
      if (h.on) for (const ev of ['windows-changed', 'covered-maybe']) h.on(ev, () => glass.lookSoon());
      if (h.onMedia) h.onMedia(m => { if (glass.viewOf() === 'control') quietly(part('media').then(v => glass.tell({ media: v }))); void m; });
    }
    return glass;
  }
  async function apply() {
    if (!safe) quietly(pointer(settings.on && settings.pointer));
    const g = isWin && !safe ? getGlass() : null;
    if (!g) return;
    if (settings.on) {
      if (g.running()) await g.refresh(); else { sent.clear(); await g.start(); }
      if (settings.pods && output === null) setTimer(() => { if (settings.on && settings.pods && output === null) quietly(checkOutput(false)); }, 12000);
    } else { share.stop(); g.stop(); sent.clear(); output = null; }
  }
  // (what changes the taskbar, the shortcut or starting with Windows is up to ipc.js, through onSettings)
  function set(patch) {
    settings = saveGlass(file, patch);
    if (glass) glass.tell({ settings });
    o.send({ type: 'glass', settings });
    return settings;
  }
  // The Windows key by itself: Gel's main process has to be listening for Ctrl+Alt+F(n) first (main.js)
  let keys = '0,0';
  async function winKey({ alone = 0, i = 0 } = {}, want = {}) {
    if ((want.alone && !alone) || (want.i && !i)) log('the Windows key: no shortcut was free, so Windows keeps it');
    if (!isWin || keys === `${alone},${i}`) return;
    keys = `${alone},${i}`;
    try {
      const ok = await getHelper().keep('win-key', { on: !!(alone || i), f: alone, i });
      log(`the Windows key opens ${ok && alone ? `Gel's menu (F${alone})` : 'Start'}, Win+I ${ok && i ? `Gel's settings (F${i})` : "Windows' settings"}`);
    } catch (err) { log(`the Windows key: ${err.message}`); }
  }
  let pointerOn = null;
  async function pointer(on) {
    if (!isWin || on === pointerOn) return;
    const was = pointerOn;
    pointerOn = on;
    // (never touched, and still not wanted: nothing to put back)
    if (!on && was === null && !fs.existsSync(path.join(dataDir, 'pointer-before.json'))) return;
    try { await helper('glass-pointer', { on }, { timeout: 20000 }); } catch (err) { pointerOn = was; log(`glass: the pointer: ${err.message}`); }
  }
  return {
    winKey, settings: () => settings, set, apply, wantsTaskbar, shellIcon, act: (n, v) => act(n, v, null),
    setSafe: v => { safe = v; }, rest: v => { if (glass) glass.rest(v); },
    themeChanged: () => { if (glass) glass.tell({ theme: o.theme ? o.theme() : null, backdrop: true }); },
    stop: () => { share.stop(); if (glass) glass.stop(); }, quiet: () => settings.on && settings.quiet,
    count: () => (glass ? glass.count() : 0),
  };
}
module.exports = { SHORTCUTS, createGlassDesktop, parseSound, outputName };
