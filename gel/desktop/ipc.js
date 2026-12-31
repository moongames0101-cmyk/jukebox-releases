// Gel's Desktop side, main process: your wallpaper (still or animated), Windows' dark mode and
// accent colour, and the taskbar (glass through TranslucentTB, icons left or centred).
//
// Before Gel changes anything it saves how it was (desktop/original.json in Gel's folder), so
// "Back to my normal desktop" puts every value back exactly.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const S = require('./settings');
const { createHelpers } = require('./helper');
const { createLogFile } = require('./log-file');
const { createLive } = require('./live');
const { createScreens } = require('./screens');
const { createIsland } = require('./island');
const { createTaskbar } = require('./taskbar');
const { ownIcon } = require('./app-icons');
const { createNotes: createNotesDefault, fallbackName } = require('./notes');
const reply = require('./reply');
const { loadIsland, saveIsland } = require('./island-settings');
const { createCompanion } = require('./companion');
const { loadCompanion, saveCompanion } = require('./companion-settings');
const { createGlassDesktop } = require('./glass-ipc');

const TTB_STORE = 'ms-windows-store://pdp/?ProductId=9PF4KZ2VN4W9';
const TTB_WEB = 'https://apps.microsoft.com/detail/9PF4KZ2VN4W9';
const SETTINGS_PAGES = {
  background: 'ms-settings:personalization-background',
  colours: 'ms-settings:colors',
  taskbar: 'ms-settings:taskbar',
  apps: 'ms-settings:appsfeatures',
  notifications: 'ms-settings:notifications',
};
const BACKGROUND_ARG = '--gel-background';
const PHOTO_ID = /^mine:([0-9a-f]{40})\.(png|jpg|webp|gif)$/;
const PHOTO_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

function photoType(b) {
  if (b.length > 8 && b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (b.length > 6 && b.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
  return null;
}

function registerDesktop({
  ipcMain, app, shell, getWin, appDir,
  BrowserWindow = null, screen = null, Tray = null, Menu = null, nativeImage = null,
  platform = process.platform, osRelease = os.release(),
  appData = process.env.APPDATA || '', localAppData = process.env.LOCALAPPDATA || '',
  helper: injectedHelper = null, live: injectedLive = null, island: injectedIsland = null, taskbar: injectedTaskbar = null, companion: injectedCompanion = null,
  vendorDir = null, preloadIsland = null, preloadCompanion = null, openTab = () => {},
  openMain = () => {}, quit = () => {}, setTimer = setTimeout, clearTimer = clearTimeout,
  onRestartUpdate = () => {}, getUpdate = () => null, onIslandSettings = () => {}, onIslandEvent = () => {},
  createNotes = createNotesDefault, idleSeconds = () => 0, desktopCapturer = null, now = Date.now,
  keeper = () => 'none', onDrew = () => {}, onGlassSettings = () => {}, glass: injectedGlass = null, share: injectedShare = null,
}) {
  const isWin = platform === 'win32';
  const build = Number(String(osRelease).split('.')[2]) || 0;
  const dataDir = path.join(app.getPath('userData'), 'desktop');
  const wallpaperDir = path.join(dataDir, 'wallpaper');
  const photoDir = path.join(dataDir, 'photos');
  const originalPath = path.join(dataDir, 'original.json');
  const appliedPath = path.join(dataDir, 'applied.json');
  const livePath = path.join(dataDir, 'live.json');
  const islandPath = path.join(dataDir, 'island.json');
  const companionPath = path.join(dataDir, 'companion.json');
  const startupPath = path.join(dataDir, 'startup.json');
  let busy = false;
  let helper = injectedHelper;
  let live = injectedLive;
  let island = injectedIsland;
  let taskbar = injectedTaskbar;
  let islandSettings = loadIsland(islandPath);
  let companion = injectedCompanion;
  let companionSettings = loadCompanion(companionPath);
  let tray = null;
  let pendingTaskbar = null;
  let ttbWatch = null;
  let ttbCache = null;
  // Gel carries the portable TranslucentTB (added by the Windows build, in resources\vendor) and
  // runs it from its own data folder, where TranslucentTB keeps its settings next to itself.
  const vendor = vendorDir || (app.isPackaged ? path.join(process.resourcesPath, 'vendor') : path.join(appDir, 'vendor'));
  const ttbSource = path.join(vendor, 'translucenttb');
  const ttbHome = path.join(localAppData, 'Gel', 'TranslucentTB');
  const ttbHomeExe = path.join(ttbHome, 'TranslucentTB.exe');
  const sameFile = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

  // Also kept in gel.log in Gel's desktop data folder, so a problem on a PC leaves a record
  const fileLog = isWin && !injectedHelper ? createLogFile({ file: path.join(dataDir, 'gel.log') }) : () => {};
  const log = line => { try { console.log(`[gel desktop] ${line}`); } catch (_) { /* no console */ } fileLog(line); };
  const send = msg => {
    const win = getWin();
    if (win && !win.isDestroyed()) win.webContents.send('desktop:event', msg);
  };
  const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; } };
  const writeJson = (file, obj) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, file);
  };

  function getHelper() {
    if (!helper) {
      helper = createHelpers({ dataDir, log });
      listen(helper);
    }
    return helper;
  }
  // News from Windows (see 'watch' in helper.ps1): apps wanting you, and windows opening and
  // closing for the dock. Turned on once the island or the animated wallpaper is in use.
  function listen(h) {
    if (!h || !h.on) return;
    h.on('attention', () => { if (taskbarOn()) checkAttention(); });
    h.on('windows-changed', () => { if (island && taskbarOn()) island.tell({ dockChanged: true }); });
  }
  // ---------- The screens you picked (Windows can number them afresh when the PC starts) ----------
  // (Electron's screen may not even be looked at until Gel is ready, so nothing here does before start)
  const screens = screen ? createScreens({ dataDir, screen }) : null;
  const nowId = id => { try { return screens ? screens.now(id) : String(id); } catch (_) { return String(id); } };
  function settleScreens() {
    if (!screens || !screen.getAllDisplays) return;
    try {
      const c = nowId(companionSettings.screen), i = nowId(islandSettings.screen);
      if (c !== String(companionSettings.screen)) { log(`Yui's screen is number ${c} now`); companionSettings = saveCompanion(companionPath, { screen: c }); send({ type: 'companion', settings: companionSettings }); }
      if (i !== String(islandSettings.screen)) { log(`the island's screen is number ${i} now`); islandSettings = saveIsland(islandPath, { screen: i }); }
      screens.remember();
    } catch (err) { log(`screens: ${err.message}`); }
  }
  let screensWatched = false;
  function watchScreens() {
    if (screensWatched || !screen || !screen.on) return;
    screensWatched = true;
    for (const ev of ['display-added', 'display-metrics-changed']) screen.on(ev, settleScreens);
  }
  const watchWindows = () => { const h = getHelper(); if (h && h.startWatching) h.startWatching().catch(() => {}); };
  if (injectedHelper) listen(injectedHelper);

  function getLive() {
    if (!live && BrowserWindow && screen) {
      watchWindows();
      live = createLive({ BrowserWindow, screen, helper: getHelper(), appDir, log, onChange: onLiveChange, nowId, idleSeconds });
    }
    return live;
  }
  const liveState = () => (live ? live.state() : { on: false, running: false, screens: 0, mode: null, error: null, paused: false });

  // ---------- Starting with Windows (for the animated wallpaper, the island or Yui) ----------
  // Gel starts with Windows, in the background, when the animated wallpaper is set to, or when
  // the island is on. The animated wallpaper's own choice is kept in startup.json.
  const loginOpts = () => ({ path: process.execPath, args: [BACKGROUND_ARG] });
  function getStartup() {
    if (!isWin || !app.getLoginItemSettings) return false;
    try { return !!app.getLoginItemSettings(loginOpts()).openAtLogin; } catch (_) { return false; }
  }
  function liveWantsStartup() {
    const saved = readJson(startupPath, null);
    if (saved && typeof saved.live === 'boolean') return saved.live;
    return getStartup() && !islandSettings.on && !companionSettings.on && !glass.settings().on; // from before the island: only the wallpaper used it
  }
  function syncStartup(liveWants = liveWantsStartup()) {
    if (!isWin || !app.setLoginItemSettings) return false;
    writeJson(startupPath, { live: !!liveWants });
    app.setLoginItemSettings(Object.assign({ openAtLogin: !!liveWants || islandSettings.on || companionSettings.on || glass.settings().on }, loginOpts()));
    return getStartup();
  }
  const setStartup = on => syncStartup(!!on);

  // ---------- The island ----------
  function getIsland() {
    if (!island && BrowserWindow && screen) {
      watchWindows();
      island = createIsland({
        BrowserWindow, screen, helper: getHelper(), appDir, log,
        preload: preloadIsland || path.join(appDir, 'preload-island.js'),
        getSettings: () => islandSettings, onDrew,
        onHover: on => onIslandEvent('hover', { inside: on }),
      });
    }
    return island;
  }
  // ---------- Yui, the desktop companion ----------
  function getCompanion() {
    if (!companion && BrowserWindow && screen) {
      watchWindows();
      companion = createCompanion({
        BrowserWindow, screen, helper: getHelper(), appDir, log, idleSeconds,
        preload: preloadCompanion || path.join(appDir, 'preload-companion.js'),
        getSettings: () => companionSettings, onDrew,
        saveSpot: spot => { companionSettings = saveCompanion(companionPath, spot); send({ type: 'companion', settings: companionSettings }); },
      });
    }
    return companion;
  }
  async function setCompanion(patch) {
    const was = companionSettings.on;
    companionSettings = saveCompanion(companionPath, patch);
    if (companionSettings.on && isWin && !safeMode) {
      const c = getCompanion();
      if (c) { if (was) c.refresh(); await c.start(); }
    } else if (companion) companion.stop();
    if (was !== companionSettings.on) { syncStartup(); updateTray(); }
    send({ type: 'companion', settings: companionSettings });
    return companionSettings;
  }

  // ---------- The island as the taskbar ----------
  function getTaskbar() {
    if (!taskbar && isWin) {
      taskbar = createTaskbar({
        helper: getHelper(), shell, nativeImage, spawn: require('child_process').spawn, dataDir, log,
        getFileIcon: (file, opts) => app.getFileIcon(file, opts),
        loadOriginal: () => loadOriginal(), saveOriginal: o => saveOriginal(o), setTimer, clearTimer, keeper, shellIcon: what => glass.shellIcon(what),
        // Over the bottom of a screen, where Windows' taskbar comes up
        pointerNearBottom: () => {
          if (!screen || !screen.getCursorScreenPoint) return false;
          const p = screen.getCursorScreenPoint();
          const d = screen.getDisplayNearestPoint(p);
          return p.y >= d.bounds.y + d.bounds.height - 72;
        },
      });
    }
    return taskbar;
  }
  const taskbarOn = () => !!(taskbar && taskbar.on());
  const islandWantsTaskbar = () => islandSettings.on && islandSettings.taskbar;
  const wantsTaskbar = () => islandWantsTaskbar() || glass.wantsTaskbar();

  // ---------- The glass desktop: the dock, the bar, Search, the control centre (glass-ipc.js) ----------
  const glass = createGlassDesktop({
    ipcMain, app, shell, nativeImage, screen, BrowserWindow, appDir, dataDir, appData, isWin, log, send, setTimer, clearTimer, now,
    getHelper: () => { const h = getHelper(); watchWindows(); return h; }, getTaskbar: () => getTaskbar(), taskbarOn: () => taskbarOn(),
    openMain, openTab, onDrew, idleSeconds, glass: injectedGlass, share: injectedShare,
    theme: () => { const a = readJson(appliedPath, null); return a && a.colors ? { colors: a.colors } : null; },
    change: patch => setGlass(patch),
    setMode: async mode => { const orig = loadOriginal(); await applyColours({ mode }, orig); },
  });
  // Returns what went wrong, if anything, in words for the Glass tab
  async function setGlass(patch) {
    const was = glass.settings();
    const next = glass.set(patch);
    // One thing at a time does the taskbar's job. The island stays at the top for music and messages
    if (next.on && glass.wantsTaskbar() && islandSettings.taskbar) islandSettings = saveIsland(islandPath, { taskbar: false });
    if (next.mac !== was.mac) islandSettings = saveIsland(islandPath, { notch: next.mac });
    if (next.on && !was.on && !islandSettings.on) islandSettings = saveIsland(islandPath, { on: true });
    const problem = safeMode ? null : await applyIsland();
    await glass.apply();
    try { onGlassSettings(glass.settings()); } catch (_) { /* not important */ }
    return problem;
  }

  // Returns what went wrong, if anything, in words for the Island tab
  async function applyIsland() {
    let problem = null;
    // The taskbar comes back before the island goes, so there's never neither
    if (isWin && !wantsTaskbar() && taskbarOn()) {
      let back = false;
      try { back = await taskbar.disable(); } catch (err) { log(`taskbar: ${err.message}`); }
      if (!back) {
        if (!glass.settings().on) islandSettings = saveIsland(islandPath, { taskbar: true });
        problem = "Windows didn't take its taskbar back just now, so the island is still your taskbar. Try again in a moment.";
      }
    }
    const isl = isWin ? getIsland() : null;
    if (isl) {
      if (islandSettings.on) { await isl.start(); isl.refresh(); } else await isl.stop();
    }
    if (isWin && wantsTaskbar() && !taskbarOn()) {
      try {
        await getTaskbar().enable();
      } catch (err) {
        islandSettings = saveIsland(islandPath, { taskbar: false });
        if (glass.wantsTaskbar()) glass.set({ hideTaskbar: false });
        if (island) island.refresh();
        problem = `Gel couldn't hide the taskbar: ${err.message}`;
      }
    }
    applyNotes();
    applyAway();
    applyAttention();
    syncStartup();
    updateTray();
    try { onIslandSettings(islandSettings); } catch (_) { /* not important */ }
    return problem;
  }

  // ---------- Attention (the island as the taskbar) ----------
  // An app flashing for you (the taskbar would turn it orange) pops up on the island
  // With news from Windows an app wanting you is looked at straight away, and the regular look
  // is every 15 seconds instead of every 2
  let attnTimer = null;
  let attnBusy = false;
  const attentionEvery = () => (helper && helper.watching && helper.watching() ? 15000 : 2000);
  async function checkAttention() {
    if (attnTimer) { clearTimer(attnTimer); attnTimer = null; }
    if (!taskbarOn() || attnBusy) return;
    attnBusy = true;
    try {
      for (const a of await taskbar.attention()) if (island && !glass.quiet()) island.tell({ attention: { name: a.name, icon: a.icon || '' } });
    } catch (err) { log(`attention: ${err.message}`); } finally { attnBusy = false; }
    if (taskbarOn() && !attnTimer) attnTimer = setTimer(checkAttention, attentionEvery());
  }
  function applyAttention() {
    if (taskbarOn() && !attnTimer) attnTimer = setTimer(checkAttention, attentionEvery());
    if (!taskbarOn() && attnTimer) { clearTimer(attnTimer); attnTimer = null; }
  }

  // ---------- OLED care ----------
  // The animated wallpaper gets it with its settings (it isn't saved into them), and starts
  // again when it changes. The island hears when nobody has touched the PC for 5 minutes, so
  // it can fade out completely.
  const AWAY_S = 300;
  const AWAY_CHECK_MS = 20000;
  const withCare = cfg => Object.assign({}, cfg, { oled: !!islandSettings.oled });
  async function careChanged() {
    const saved = readJson(livePath, null);
    if (!isWin || !live || !live.wanted() || !saved || !saved.on || !saved.config) return;
    try { await live.start(withCare(saved.config)); } catch (err) { log(`animated wallpaper: ${err.message}`); }
  }
  let awayTimer = null;
  let away = null;
  function tellAway(now) {
    if (now === away) return;
    away = now;
    if (island) island.tell({ away: now });
  }
  async function checkAway() {
    awayTimer = null;
    if (!(islandSettings.on && islandSettings.oled)) return;
    let idle = 0;
    try { idle = Number(idleSeconds()) || 0; } catch (_) { idle = 0; }
    tellAway(idle >= AWAY_S);
    awayTimer = setTimer(checkAway, AWAY_CHECK_MS);
  }
  function applyAway() {
    const want = isWin && islandSettings.on && islandSettings.oled;
    if (want && !awayTimer) awayTimer = setTimer(checkAway, AWAY_CHECK_MS);
    if (!want) {
      if (awayTimer) { clearTimer(awayTimer); awayTimer = null; }
      if (away === true) tellAway(false);
      away = null;
    }
  }

  // ---------- Notifications on the island ----------
  // desktop/notes.js reads Windows' own list of notifications. The island page gets each one's
  // name, text and picture, never the app's id: opening one goes back through here by number.
  let notes = null;
  const noteMap = new Map();
  let noteApps = [];
  let names = null;
  let namesAt = 0;
  const logos = new Map();
  async function appNames() {
    if (names && Date.now() - namesAt < 10 * 60 * 1000) return names;
    try {
      const raw = await getHelper().call('pins-raw');
      names = new Map(((raw && raw.apps) || []).filter(a => a && a.id).map(a => [String(a.id).toLowerCase(), String(a.name || '')]));
      namesAt = Date.now();
    } catch (_) { names = names || new Map(); }
    return names;
  }
  async function nameFor(app) { return (await appNames()).get(String(app).toLowerCase()) || (ownIcon(app) || {}).name || fallbackName(app); }
  function picture(file, size = 64) {
    try {
      if (!nativeImage || !file || !/\.(png|jpe?g|gif|bmp|ico)$/i.test(file) || !fs.existsSync(file)) return '';
      const img = nativeImage.createFromPath(file);
      return img && !img.isEmpty() ? img.resize({ width: size, height: size }).toDataURL() : '';
    } catch (_) { return ''; }
  }
  async function logoFor(app) {
    if (logos.has(app)) return logos.get(app);
    let url = '';
    if (/^[A-Za-z0-9][A-Za-z0-9.-]*_[a-z0-9]{13}![A-Za-z0-9._-]+$/.test(app)) {
      try { url = picture(await getHelper().call('app-logo', { aumid: app })); } catch (_) { url = ''; }
    }
    logos.set(app, url);
    return url;
  }
  // Gel's own picture for the app first, then the one the message brought, then the app's logo
  async function iconFor(n) {
    const own = ownIcon(n.app);
    return (own && picture(own.file, 128)) || picture(n.image) || await logoFor(n.app) || '';
  }
  function remember(n) {
    noteMap.set(n.id, n);
    while (noteMap.size > 60) noteMap.delete(noteMap.keys().next().value);
  }
  async function forPage(n) {
    remember(n);
    return { id: n.id, name: await nameFor(n.app), title: n.title, body: n.body, at: n.at, icon: await iconFor(n), canReply: !!reply.planFor(n) };
  }
  function getNotes() {
    if (!notes && isWin) {
      notes = createNotes({
        log, setTimer, clearTimer,
        isMuted: app => islandSettings.notes.off.includes(app),
        onNew: async n => {
          const note = await forPage(n);
          if (island && islandSettings.on && islandSettings.notes.on && !glass.quiet()) island.tell({ note });
        },
      });
    }
    return notes;
  }
  function applyNotes() {
    const want = isWin && islandSettings.on && islandSettings.notes.on;
    if (want) { const n = getNotes(); if (n && !n.running()) n.start(); } else if (notes && notes.running()) notes.stop();
  }
  function islandPopup(kind, data) {
    if (!island || !islandSettings.on) return;
    if ((kind === 'update' || kind === 'theme') && !islandSettings.popups.gel) return;
    island.popup(kind, data || {});
  }

  // ---------- The little jelly by the clock while the animated wallpaper runs ----------
  function updateTray() {
    const st = liveState();
    if (!st.on && !islandSettings.on && !companionSettings.on && !glass.settings().on) {
      if (tray) { try { tray.destroy(); } catch (_) { /* gone */ } tray = null; }
      return;
    }
    if (!Tray || !Menu || !nativeImage) return;
    if (!tray) {
      // Made for this size, with sharper ones beside it (tray@1.5x.png and so on) for scaled screens
      const icon = nativeImage.createFromPath(path.join(appDir, 'build', 'tray.png'));
      tray = new Tray(icon);
      tray.setToolTip('Gel');
      tray.on('click', () => openMain());
    }
    const items = [{ label: 'Open Gel', click: () => openMain() }];
    if (st.on) {
      items.push(
        { label: st.paused ? 'Play the animated wallpaper' : 'Pause the animated wallpaper', click: () => live && live.pause(!st.paused) },
        { label: 'Turn off the animated wallpaper', click: () => { turnOffLive().catch(() => {}); } },
      );
    }
    if (wantsTaskbar()) {
      items.push({ label: 'Bring back the taskbar', click: () => { islandSettings = saveIsland(islandPath, { taskbar: false }); (glass.wantsTaskbar() ? setGlass({ hideTaskbar: false }) : applyIsland()).catch(() => {}); } });
    }
    if (glass.settings().on) items.push({ label: 'Turn off the glass desktop', click: () => { setGlass({ on: false }).catch(() => {}); } });
    if (islandSettings.on) {
      items.push({ label: 'Turn off the island', click: () => { islandSettings = saveIsland(islandPath, { on: false }); applyIsland().catch(() => {}); } });
    }
    if (companionSettings.on) items.push({ label: 'Hide Yui', click: () => { setCompanion({ on: false }).catch(() => {}); } });
    items.push({ type: 'separator' }, { label: 'Quit Gel', click: () => quit() });
    tray.setContextMenu(Menu.buildFromTemplate(items));
  }
  function onLiveChange(st) {
    updateTray();
    send({ type: 'live', state: st });
    if (island) island.tell({ live: st });
  }

  async function turnOffLive() {
    writeJson(livePath, { on: false });
    if (live) await live.stop();
    syncStartup(false);
    updateTray();
    send({ type: 'live', state: liveState() });
  }

  // ---------- Saving how things were ----------
  const loadOriginal = () => readJson(originalPath, {}) || {};
  const saveOriginal = o => writeJson(originalPath, o);

  async function snapshot(area, orig) {
    if (orig[area]) return;
    const values = await getHelper().call('reg-get', { items: S.itemsOf(area) });
    const entry = { values };
    if (area === 'wallpaper') {
      const transcoded = path.join(appData, 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
      if (appData && fs.existsSync(transcoded)) {
        entry.backup = path.join(dataDir, 'original-wallpaper.jpg');
        fs.mkdirSync(dataDir, { recursive: true });
        fs.copyFileSync(transcoded, entry.backup);
      }
    }
    orig[area] = entry;
    saveOriginal(orig);
  }

  // ---------- TranslucentTB ----------
  // The portable TranslucentTB only works on Windows 11, so Windows 10 still uses the Store.
  const bundledTtbVersion = () => ((readJson(path.join(vendor, 'vendor.json'), {}) || {}).translucenttb || {}).version || 'bundled';
  const bundledTtbAvailable = () => isWin && (!build || build >= 22000) && localAppData !== '' && fs.existsSync(path.join(ttbSource, 'TranslucentTB.exe'));

  // Copies Gel's TranslucentTB into Gel's data folder (again only when Gel brings a new version).
  // Its settings.json there is never touched.
  const bundledTtbOutdated = () => {
    const stamp = readJson(path.join(ttbHome, 'gel-version.json'), {}) || {};
    return stamp.version !== bundledTtbVersion() || !fs.existsSync(ttbHomeExe);
  };
  async function prepareBundledTtb(info) {
    const want = bundledTtbVersion();
    if (!bundledTtbOutdated()) return;
    if (info && info.running) await getHelper().call('ttb-stop', { exe: ttbHomeExe });
    fs.mkdirSync(ttbHome, { recursive: true });
    fs.cpSync(ttbSource, ttbHome, { recursive: true, force: true, filter: src => path.basename(src).toLowerCase() !== 'settings.json' });
    writeJson(path.join(ttbHome, 'gel-version.json'), { version: want });
  }

  async function ttbInfo(fresh = false) {
    if (!fresh && ttbCache && Date.now() - ttbCache.at < 4000) return ttbCache.info;
    const found = await getHelper().call('ttb', {}, { timeout: 20000 });
    const info = Object.assign({ installed: false }, found);
    const ours = sameFile(info.exe, ttbHomeExe);
    // Your own TranslucentTB (from the Store, or another copy you run) always comes first
    if (!info.store && (ours || (!info.installed && bundledTtbAvailable()))) {
      Object.assign(info, { installed: true, bundled: true, exe: ttbHomeExe, running: ours && !!found.running });
    }
    info.bundledAvailable = bundledTtbAvailable();
    info.settingsPath = info.family ? path.join(localAppData, 'Packages', info.family, 'RoamingState', 'settings.json')
      : info.exe ? path.join(path.dirname(info.exe), 'settings.json') : null;
    info.settingsExists = !!info.settingsPath && fs.existsSync(info.settingsPath);
    ttbCache = { at: Date.now(), info };
    return info;
  }

  function writeTtbFile(file, text) {
    const tmp = `${file}.gel.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }

  async function launchTtb(info) {
    if (info.bundled) {
      await prepareBundledTtb(info);
      // The portable TranslucentTB starts with Windows through a shortcut in your Startup folder
      await getHelper().call('ttb-startup', { exe: ttbHomeExe, on: true });
    }
    await getHelper().call('ttb-launch', { family: info.family || '', appId: info.appId || 'App', exe: info.exe || '' });
    ttbCache = null;
  }

  // Writes Gel's taskbar look into TranslucentTB's settings. TranslucentTB notices and switches over.
  async function writeTaskbar(t, info, orig) {
    if (!orig.ttb) {
      orig.ttb = { existed: true, content: fs.readFileSync(info.settingsPath, 'utf8'), setUpByGel: false };
      saveOriginal(orig);
    }
    // A Gel update may bring a newer TranslucentTB: swap it in (its settings stay where they are)
    let launch = !info.running;
    if (info.bundled && bundledTtbOutdated()) {
      await prepareBundledTtb(info);
      launch = true;
    }
    let current = {};
    try { current = JSON.parse(fs.readFileSync(info.settingsPath, 'utf8')); } catch (_) { current = {}; }
    writeTtbFile(info.settingsPath, JSON.stringify(S.ttbMerge(current, t), null, '\t'));
    if (launch) await launchTtb(Object.assign({}, info, { running: false }));
  }

  function stopTtbWatch() {
    if (ttbWatch) clearTimer(ttbWatch.timer);
    ttbWatch = null;
  }

  // After you press Get TranslucentTB (or Gel opens it for the first time), keep an eye out:
  // once it's installed Gel opens it, and once you press Agree in it Gel finishes the glass taskbar.
  function watchTtb() {
    stopTtbWatch();
    const until = Date.now() + 15 * 60 * 1000;
    const tick = async () => {
      if (!ttbWatch) return;
      try {
        const info = await ttbInfo(true);
        if (info.installed && !info.settingsExists && pendingTaskbar && !ttbWatch.launched) {
          ttbWatch.launched = true;
          const orig = loadOriginal();
          if (!orig.ttb) { orig.ttb = { existed: false, content: null, setUpByGel: true, bundled: !!info.bundled }; saveOriginal(orig); }
          await launchTtb(info);
          send({ type: 'ttb', state: 'agree', message: 'TranslucentTB is open. Press Agree in its window and Gel will finish your glass taskbar.' });
        } else if (info.installed && info.settingsExists) {
          if (pendingTaskbar) {
            const t = pendingTaskbar;
            pendingTaskbar = null;
            await writeTaskbar(t, info, loadOriginal());
            send({ type: 'ttb', state: 'done', message: 'Your taskbar is glass now.' });
          } else {
            send({ type: 'ttb', state: 'installed', message: 'TranslucentTB is ready. Apply your theme again to make the taskbar glass.' });
          }
          stopTtbWatch();
          return;
        }
      } catch (err) {
        log(`TranslucentTB check failed: ${err.message}`);
      }
      if (ttbWatch && Date.now() < until) ttbWatch.timer = setTimer(tick, 3000);
      else stopTtbWatch();
    };
    ttbWatch = { timer: setTimer(tick, 1500), launched: false };
  }

  // ---------- Applying ----------
  function cleanWallpapers(keep) {
    let files = [];
    try { files = fs.readdirSync(wallpaperDir).filter(f => /^gel-[0-9a-z]+(-moving(-\d+)?)?\.png$/.test(f)); } catch (_) { return; }
    const stamps = [...new Set(files.map(f => f.match(/^gel-([0-9a-z]+)/)[1]))].sort((a, b) => parseInt(b, 36) - parseInt(a, 36));
    const keepStamps = new Set(stamps.slice(0, keep));
    for (const f of files) {
      if (!keepStamps.has(f.match(/^gel-([0-9a-z]+)/)[1])) { try { fs.unlinkSync(path.join(wallpaperDir, f)); } catch (_) { /* in use */ } }
    }
  }

  async function applyWallpaper(w, orig) {
    await snapshot('wallpaper', orig);
    fs.mkdirSync(wallpaperDir, { recursive: true });
    let stamp = Date.now().toString(36);
    while (fs.existsSync(path.join(wallpaperDir, `gel-${stamp}.png`))) stamp = (parseInt(stamp, 36) + 1).toString(36);
    const still = path.join(wallpaperDir, `gel-${stamp}.png`);
    fs.writeFileSync(still, w.still);
    let moving = null;
    const images = {};
    if (w.base) {
      moving = path.join(wallpaperDir, `gel-${stamp}-moving.png`);
      fs.writeFileSync(moving, w.base);
      // Screens that are a different shape from the main one have their own pictures
      (w.screens || []).forEach((sc, i) => {
        const file = path.join(wallpaperDir, `gel-${stamp}-moving-${i + 1}.png`);
        fs.writeFileSync(file, sc.base);
        for (const id of sc.ids) images[id] = file;
      });
    }
    cleanWallpapers(2);
    // Windows may rebuild the layer behind the icons when the wallpaper changes, so take the
    // animated one down first and put it back afterwards.
    if (live && live.wanted()) await live.stop();
    await getHelper().call('reg-set', { items: S.wallpaperStylePlan() });
    await getHelper().call('set-wallpaper', { path: still });
    if (w.motion !== 'animated') {
      writeJson(livePath, { on: false });
      updateTray();
      return { message: 'Your new wallpaper is on.' };
    }
    const config = Object.assign({}, w.live, { image: moving }, Object.keys(images).length ? { images } : {});
    writeJson(livePath, { on: true, config });
    const l = getLive();
    if (!l) throw new Error("Your picture is on, but this copy of Gel can't run the animated version.");
    const st = await l.start(withCare(config));
    if (!st.running) throw new Error(`Your picture is on, but the animated version didn't start: ${st.error || 'Windows said no'}. Gel will keep trying.`);
    return { message: 'Your animated wallpaper is on.' };
  }

  async function applyColours(w, orig) {
    await snapshot('colours', orig);
    const plan = S.coloursPlan(w, S.kindsOf(orig.colours.values));
    if (!plan.length) return { message: 'Windows colours left as they were.' };
    await getHelper().call('reg-set', { items: plan });
    await getHelper().call('broadcast', { area: 'ImmersiveColorSet' });
    const bits = [];
    if (w.mode) bits.push(`${w.mode} mode`);
    if (w.accent) bits.push('your accent colour');
    return { message: bits.length ? `Windows is using ${bits.join(' and ')}.` : 'Windows colours updated.' };
  }

  async function applyAlign(align, orig) {
    if (build && build < 22000) return { message: 'Moving the taskbar icons needs Windows 11.' };
    await snapshot('align', orig);
    await getHelper().call('reg-set', { items: S.alignPlan(align) });
    await getHelper().call('broadcast', { area: 'TraySettings' });
    return { message: align === 'left' ? 'Taskbar icons are on the left.' : 'Taskbar icons are in the middle.' };
  }

  async function applyTaskbar(t, orig) {
    const info = await ttbInfo(true);
    if (!t.glass) {
      pendingTaskbar = null;
      if (orig.ttb && info.settingsExists) {
        await restoreTtb(orig.ttb, info);
        delete orig.ttb;
        saveOriginal(orig);
        return { message: 'The taskbar is back to its usual look.' };
      }
      return { message: 'Taskbar glass is off.' };
    }
    if (!info.installed) {
      pendingTaskbar = t;
      return { waiting: true, need: 'ttb-install', message: 'The glass taskbar needs TranslucentTB, a free app from the Microsoft Store. Press Get TranslucentTB in Setup and Gel will finish it for you.' };
    }
    if (!info.settingsExists) {
      pendingTaskbar = t;
      if (!orig.ttb) { orig.ttb = { existed: false, content: null, setUpByGel: true, bundled: !!info.bundled }; saveOriginal(orig); }
      if (!info.running) await launchTtb(info);
      watchTtb();
      if (ttbWatch) ttbWatch.launched = true;
      return { waiting: true, need: 'ttb-agree', message: `${info.bundled ? 'TranslucentTB, which comes with Gel, is' : 'TranslucentTB is'} open. Press Agree in its window and Gel will finish your glass taskbar.` };
    }
    pendingTaskbar = null;
    await writeTaskbar(t, info, orig);
    return { message: 'Your taskbar is glass now.' };
  }

  async function restoreTtb(saved, info) {
    // Gel's own TranslucentTB: put Windows' look back, then close it and take it out of start-up
    if (info.bundled && saved.setUpByGel) {
      if (info.settingsPath && fs.existsSync(info.settingsPath)) {
        let current = {};
        try { current = JSON.parse(fs.readFileSync(info.settingsPath, 'utf8')); } catch (_) { current = {}; }
        writeTtbFile(info.settingsPath, JSON.stringify(S.ttbNormal(current), null, '\t'));
        if (info.running) await new Promise(r => setTimeout(r, 1500));
      }
      await getHelper().call('ttb-stop', { exe: ttbHomeExe });
      await getHelper().call('ttb-startup', { exe: ttbHomeExe, on: false });
      ttbCache = null;
      return;
    }
    if (!info.settingsPath || !fs.existsSync(info.settingsPath)) return;
    if (saved.existed && !saved.setUpByGel && typeof saved.content === 'string') {
      writeTtbFile(info.settingsPath, saved.content);
      return;
    }
    let current = {};
    try { current = JSON.parse(fs.readFileSync(info.settingsPath, 'utf8')); } catch (_) { current = {}; }
    writeTtbFile(info.settingsPath, JSON.stringify(S.ttbNormal(current), null, '\t'));
  }

  async function step(area, fn) {
    try {
      const r = await fn();
      return Object.assign({ area, ok: !r.waiting }, r);
    } catch (err) {
      log(`${area} failed: ${err.message}`);
      return { area, ok: false, message: err.message };
    }
  }

  const AREA_NAME = { wallpaper: 'Wallpaper', colours: 'Windows colours', align: 'Taskbar icons', taskbar: 'Glass taskbar' };

  ipcMain.handle('desktop:apply', async (_e, payload) => {
    if (busy) return { ok: false, message: 'Gel is still finishing the last step. Try again in a moment.' };
    busy = true;
    try {
      const p = S.validateApply(payload);
      if (!isWin) return { ok: true, preview: true, steps: [], message: 'Preview mode: Gel changes the desktop on Windows.' };
      const orig = loadOriginal();
      const steps = [];
      if (p.wallpaper) steps.push(await step('wallpaper', () => applyWallpaper(p.wallpaper, orig)));
      if (p.windows) steps.push(await step('colours', () => applyColours(p.windows, orig)));
      if (p.taskbar && p.taskbar.align) steps.push(await step('align', () => applyAlign(p.taskbar.align, orig)));
      if (p.taskbar) steps.push(await step('taskbar', () => applyTaskbar(p.taskbar, orig)));
      writeJson(appliedPath, { name: p.name, at: Date.now(), colors: p.colors || null });
      glass.themeChanged();
      const failed = steps.filter(s => !s.ok && !s.waiting);
      const waiting = steps.find(s => s.waiting);
      let message = `"${p.name}" is on your desktop.`;
      if (failed.length) message = failed.map(s => `${AREA_NAME[s.area]}: ${s.message}`).join(' ');
      else if (waiting) message = `${message} ${waiting.message}`;
      return { ok: failed.length === 0, steps, message };
    } catch (err) {
      return { ok: false, steps: [], message: err.message };
    } finally {
      busy = false;
    }
  });

  ipcMain.handle('desktop:restore', async () => {
    if (busy) return { ok: false, message: 'Gel is still finishing the last step. Try again in a moment.' };
    if (!isWin) return { ok: true, message: 'Preview mode: nothing changed.' };
    busy = true;
    try {
      pendingTaskbar = null;
      stopTtbWatch();
      await turnOffLive();
      const problems = [];
      if (glass.settings().on && await setGlass({ on: false })) problems.push('taskbar (Windows didn\'t take it back yet)');
      if (islandSettings.taskbar) {
        islandSettings = saveIsland(islandPath, { taskbar: false });
        if (await applyIsland()) problems.push('taskbar (Windows didn\'t take it back yet)');
      }
      const orig = loadOriginal();
      const h = getHelper();
      if (orig.wallpaper) {
        try {
          await h.call('reg-set', { items: S.restorePlan(orig.wallpaper.values, ['WallPaper']) });
          const was = (orig.wallpaper.values || []).find(v => v.name === 'WallPaper');
          const original = was && typeof was.value === 'string' ? was.value : null;
          const usable = original && !path.resolve(original).startsWith(path.resolve(dataDir)) && fs.existsSync(original);
          if (usable) await h.call('set-wallpaper', { path: original });
          else if (original === '') await h.call('clear-wallpaper');
          else if (orig.wallpaper.backup && fs.existsSync(orig.wallpaper.backup)) await h.call('set-wallpaper', { path: orig.wallpaper.backup });
        } catch (err) { problems.push(`wallpaper (${err.message})`); }
      }
      if (orig.colours) {
        try {
          await h.call('reg-set', { items: S.restorePlan(orig.colours.values) });
          await h.call('broadcast', { area: 'ImmersiveColorSet' });
        } catch (err) { problems.push(`colours (${err.message})`); }
      }
      if (orig.align) {
        try {
          await h.call('reg-set', { items: S.restorePlan(orig.align.values) });
          await h.call('broadcast', { area: 'TraySettings' });
        } catch (err) { problems.push(`taskbar icons (${err.message})`); }
      }
      if (orig.ttb) {
        try { await restoreTtb(orig.ttb, await ttbInfo(true)); } catch (err) { problems.push(`taskbar (${err.message})`); }
      }
      if (problems.length) {
        return { ok: false, message: `Gel put most things back, but not your ${problems.join(', ')}. Press Back to my normal desktop again to retry.` };
      }
      try { fs.unlinkSync(originalPath); } catch (_) { /* nothing saved */ }
      try { fs.unlinkSync(appliedPath); } catch (_) { /* nothing applied */ }
      cleanWallpapers(0);
      const keepTtb = orig.ttb && !orig.ttb.bundled ? ' TranslucentTB is still installed; you can remove it in Windows Settings > Apps if you like.' : '';
      return { ok: true, message: `Your desktop is back to how it was before Gel.${keepTtb}` };
    } catch (err) {
      return { ok: false, message: err.message };
    } finally {
      busy = false;
    }
  });

  // ---------- Status ----------
  ipcMain.handle('desktop:status', async () => {
    const orig = loadOriginal();
    const s = {
      windows: isWin,
      build,
      win11: !build || build >= 22000,
      live: liveState(),
      liveSaved: !!(readJson(livePath, {}) || {}).on,
      startup: getStartup(),
      saved: Object.keys(orig).length > 0,
      applied: readJson(appliedPath, null),
      ttb: null,
      waiting: pendingTaskbar ? (ttbWatch && ttbWatch.launched ? 'ttb-agree' : 'ttb-install') : null,
    };
    if (!isWin) return s;
    try { s.ttb = await ttbInfo(); } catch (err) { s.ttb = { installed: false, error: err.message }; }
    try { s.desktopMode = await getHelper().call('desktop-mode', {}, { timeout: 10000 }); } catch (_) { s.desktopMode = null; }
    return s;
  });

  // Your screens, left to right, with the names Windows gives them
  function displayList() {
    if (!screen) return [{ id: '1', label: '', primary: true, width: 1920, height: 1080, x: 0 }];
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays()
      .map(d => ({
        id: String(d.id),
        label: String(d.label || '').trim().slice(0, 60),
        primary: d.id === primary,
        width: Math.round(d.size.width * (d.scaleFactor || 1)),
        height: Math.round(d.size.height * (d.scaleFactor || 1)),
        x: d.bounds.x,
        y: d.bounds.y,
      }))
      .sort((a, b) => a.x - b.x || a.y - b.y);
  }
  ipcMain.handle('desktop:displays', async () => displayList());

  // Shows each screen's name on that screen for a few seconds, so you can tell which is which
  let identifying = [];
  ipcMain.handle('desktop:identify', async () => {
    if (!BrowserWindow || !screen) return { ok: false };
    for (const w of identifying) { try { if (!w.isDestroyed()) w.destroy(); } catch (_) { /* gone */ } }
    identifying = [];
    const list = displayList();
    for (const d of screen.getAllDisplays()) {
      const info = list.find(x => x.id === String(d.id));
      const n = list.indexOf(info) + 1;
      const name = info.label || `Screen ${n}`;
      const width = 520, height = 200;
      const win = new BrowserWindow({
        x: Math.round(d.workArea.x + (d.workArea.width - width) / 2), y: Math.round(d.workArea.y + (d.workArea.height - height) / 2),
        width, height, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false,
        resizable: false, movable: false, hasShadow: false, show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
      });
      win.setIgnoreMouseEvents(true);
      const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;font-family:'Segoe UI',sans-serif;color:#fff">
        <div style="padding:22px 34px;border-radius:24px;background:rgba(20,15,43,.88);border:1.5px solid rgba(255,95,162,.7);box-shadow:0 0 40px rgba(155,107,255,.6);text-align:center">
        <div style="font-size:64px;font-weight:800;line-height:1">${n}</div><div style="font-size:22px;margin-top:6px">${name.replace(/[<>&"]/g, '')}${info.primary ? ' (main)' : ''}</div></div></body>`;
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(() => { if (!win.isDestroyed()) win.showInactive(); }).catch(() => {});
      identifying.push(win);
      setTimer(() => { try { if (!win.isDestroyed()) win.destroy(); } catch (_) { /* gone */ } }, 3000);
    }
    return { ok: true };
  });

  // The number a screen you picked earlier has now
  ipcMain.handle('desktop:screen-now', (_e, id) => nowId(String(id || '').slice(0, 24)));

  // What's playing right now, for the preview in Gel's window
  ipcMain.handle('desktop:media', async () => {
    if (!isWin) return { state: 'none' };
    try {
      const m = await getHelper().call('media', { known: '' }, { timeout: 10000 });
      if (!m || m.state === 'none') return { state: 'none' };
      const out = Object.assign({}, m, { cover: m.cover ? `data:${m.cover.mime};base64,${m.cover.data}` : null });
      return out;
    } catch (err) {
      return { state: 'none', error: err.message };
    }
  });

  // ---------- TranslucentTB buttons ----------
  ipcMain.handle('desktop:ttb', async (_e, action) => {
    try {
      if (action === 'get') {
        try { await shell.openExternal(TTB_STORE); } catch (_) { await shell.openExternal(TTB_WEB); }
        if (isWin) watchTtb();
        return { ok: true, message: 'The Microsoft Store is opening. Press Get there, and Gel takes it from there.' };
      }
      if (action === 'open') {
        if (!isWin) return { ok: false, message: 'TranslucentTB only runs on Windows.' };
        const info = await ttbInfo(true);
        if (!info.installed) return { ok: false, message: "TranslucentTB isn't installed yet." };
        await launchTtb(info);
        if (pendingTaskbar) watchTtb();
        return { ok: true, message: 'TranslucentTB is open. Right-click its icon by the clock for its own settings.' };
      }
      return { ok: false, message: 'Unknown action.' };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  });

  // ---------- Animated wallpaper controls ----------
  ipcMain.handle('desktop:startup', async (_e, on) => ({ ok: true, startup: setStartup(!!on) }));

  ipcMain.handle('desktop:live', async (_e, action) => {
    if (action === 'off') { await turnOffLive(); return { ok: true, state: liveState() }; }
    if ((action === 'pause' || action === 'play') && live) { live.pause(action === 'pause'); return { ok: true, state: liveState() }; }
    return { ok: true, state: liveState() };
  });

  // ---------- The island ----------
  ipcMain.handle('island:settings', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    if (r.action === 'set') {
      const wasCare = islandSettings.oled;
      islandSettings = saveIsland(islandPath, r.patch);
      if (islandSettings.oled !== wasCare) await careChanged();
      // The island has just taken the taskbar's job: the dock lets go of it
      if (islandSettings.taskbar && glass.wantsTaskbar()) { glass.set({ dock: false }); await glass.apply(); }
      const problem = await applyIsland();
      if (problem) return { ok: false, message: problem, settings: islandSettings };
    }
    return { ok: true, settings: islandSettings };
  });
  ipcMain.handle('glass:settings', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    try {
      if (r.action === 'set') { const problem = await setGlass(r.patch); return { ok: !problem, message: problem || '', settings: glass.settings() }; }
      if (r.action === 'try' && ['search', 'control', 'sound', 'share', 'settings', 'launch'].includes(r.name) && glass.settings().on) await glass.act(r.name);
    } catch (err) { log(`glass: ${err.message}`); return { ok: false, message: err.message, settings: glass.settings() }; }
    return { ok: true, settings: glass.settings() };
  });
  ipcMain.handle('island:ready', async () => ({ ok: true, settings: islandSettings, live: liveState(), update: getUpdate() }));
  if (ipcMain.on) {
    // Where the pill is in the island's window, so Gel knows when the pointer is over it
    ipcMain.on('island:pong', e => { if (island && island.pong) island.pong(e && e.sender); });
    ipcMain.on('island:press', (e, on) => { if (island && island.press && e && e.sender) island.press(on === true, e.sender); });
    ipcMain.on('island:drew', (e, ok) => { if (island && island.drew && e && e.sender) island.drew(ok === true, e.sender); });
    ipcMain.on('island:hit', (e, r) => {
      if (!island || !r || typeof r !== 'object') return;
      const n = v => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
      const rect = { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) };
      if (Object.values(rect).some(v => v === null)) return;
      island.hit(rect, e && e.sender);
    });
  }
  // ---------- Yui ----------
  const ACTS = ['wave', 'wink', 'smile', 'happy', 'stand', 'wings', 'fly', 'sleep', 'compliment'];
  ipcMain.handle('companion:settings', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    try {
      if (r.action === 'set') await setCompanion(r.patch);
      else if (r.action === 'act' && ACTS.includes(r.act) && companion && companionSettings.on) companion.act(r.act);
    } catch (err) { log(`companion: ${err.message}`); return { ok: false, message: err.message, settings: companionSettings }; }
    return { ok: true, settings: companionSettings };
  });
  if (ipcMain.on) {
    // From her own window (desktop/companion.js checks it really is hers)
    const hers = fn => (e, v) => { if (companion && e && e.sender) fn(e.sender, v); };
    ipcMain.on('companion:pong', hers(s => companion.pong(s)));
    ipcMain.on('companion:press', hers((s, on) => { if (companion.press) companion.press(on === true, s); }));
    ipcMain.on('companion:drew', hers((s, ok) => { if (companion.drew) companion.drew(ok === true, s); }));
    ipcMain.on('companion:over', hers((s, on) => companion.over(on === true, s)));
    ipcMain.on('companion:grab', hers((s, on) => companion.grab(on === true, s)));
    ipcMain.on('companion:fly', hers(s => companion.fly(s)));
    ipcMain.on('companion:menu', hers((s, what) => {
      if (!companion.owns(s)) return;
      if (what === 'hide') setCompanion({ on: false }).catch(() => {});
      if (what === 'settings') openTab('dt-yui');
    }));
  }

  const MUSIC = ['toggle', 'next', 'previous', 'seek'];
  ipcMain.handle('island:control', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    if (!isWin || !MUSIC.includes(r.action)) return { ok: false };
    const args = { action: r.action };
    if (r.action === 'seek') args.position = Math.max(0, Number(r.position) || 0);
    let res;
    try { res = await getHelper().call('media-control', args); } catch (err) { res = { ok: false, error: err.message }; }
    onIslandEvent('control', { action: r.action, res });
    return res;
  });
  ipcMain.handle('island:volume', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    if (!isWin) return { ok: false, reason: 'no-device' };
    const args = {};
    try {
      // Scrolling on the island: a few steps up or down from wherever the volume is now
      if (r.step != null) {
        const step = Number(r.step);
        if (!Number.isFinite(step) || step === 0) return { ok: false };
        const now = await getHelper().call('volume', {});
        if (!now || now.ok === false) return now || { ok: false };
        const n = Math.max(-5, Math.min(5, Math.round(step)));
        args.level = Math.round(Math.min(1, Math.max(0, now.level + n * 0.04)) * 100) / 100;
      }
      if (r.level != null) args.level = Math.min(1, Math.max(0, Number(r.level) || 0));
      if (r.mute != null) args.mute = !!r.mute;
      return await getHelper().call('volume', args);
    } catch (_) { return { ok: false }; }
  });
  ipcMain.handle('island:gel', async (_e, req) => {
    const action = req && typeof req === 'object' ? req.action : req;
    switch (action) {
      case 'live-pause': if (live) live.pause(!liveState().paused); break;
      case 'live-off': await turnOffLive(); break;
      case 'open-gel': openMain(); break;
      case 'restart-update': onRestartUpdate(); break;
      case 'applied': send({ type: 'theme-changed' }); break;
      default: return { ok: false, state: liveState() };
    }
    return { ok: true, state: liveState() };
  });

  // The island as the taskbar. The page sends dock ids and key names; the taskbar maps them.
  const DOCK_ID = /^[pw]\d{1,20}$/;
  const APP_ACTIONS = ['click', 'new', 'focus', 'close', 'closeAll', 'pin', 'unpin'];
  const WITH_INDEX = ['focus', 'close'];
  // The screen of the island asking, in Windows' pixels, so that screen's windows come first
  function nearRect(e) {
    try {
      const d = island && island.screenOf && e ? island.screenOf(e.sender) : null;
      if (!d) return null;
      return screen && screen.dipToScreenRect ? screen.dipToScreenRect(null, d) : d;
    } catch (_) { return null; }
  }
  ipcMain.handle('island:dock', async e => {
    if (!isWin || !taskbarOn()) return { ok: false, items: [] };
    try { return { ok: true, items: await taskbar.dock({ near: nearRect(e) }) }; } catch (err) { log(`dock: ${err.message}`); return { ok: false, items: [] }; }
  });
  ipcMain.handle('island:app', async (e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    const action = r.action == null ? 'click' : r.action;
    if (!isWin || !taskbarOn() || typeof r.id !== 'string' || !DOCK_ID.test(r.id) || !APP_ACTIONS.includes(action)) return { ok: false };
    const index = r.index;
    if (WITH_INDEX.includes(action) && !(Number.isInteger(index) && index >= 0 && index <= 50)) return { ok: false };
    try { return await taskbar.act(r.id, action, { index: WITH_INDEX.includes(action) ? index : null, near: nearRect(e) }); } catch (err) { log(`dock click: ${err.message}`); return { ok: false }; }
  });
  // Previews of an app's windows: pictures from Electron's window capture, matched by window;
  // the page gets each window's number in the app, never its handle. Windows' capture takes
  // pictures of every window at once and can be slow, so one runs at a time, its pictures are
  // reused for a few seconds, and nobody waits on it for more than 4.
  const PICTURES_FRESH_MS = 3000;
  const PICTURES_WAIT_MS = 4000;
  let pictures = { at: -Infinity, map: new Map() };
  let capturing = null;
  function capture() {
    if (!desktopCapturer) return Promise.resolve(pictures.map);
    if (now() - pictures.at < PICTURES_FRESH_MS) return Promise.resolve(pictures.map);
    if (!capturing) {
      const began = now();
      capturing = Promise.resolve()
        .then(() => desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 200 }, fetchWindowIcons: false }))
        .then(sources => {
          const map = new Map();
          for (const src of sources || []) {
            const m = /^window:(\d+):/.exec(src.id || '');
            if (m && src.thumbnail && !src.thumbnail.isEmpty()) map.set(Number(m[1]), src.thumbnail.toDataURL());
          }
          pictures = { at: now(), map };
          const took = now() - began;
          if (took > 1500) log(`previews: Windows took ${(took / 1000).toFixed(1)}s for the pictures`);
          return map;
        })
        .catch(err => { log(`previews: ${err.message}`); return pictures.map; })
        .finally(() => { capturing = null; });
    }
    let timer = null;
    const giveUp = new Promise(r => { timer = setTimer(() => { log('previews: gave up waiting for the pictures'); r(pictures.map); }, PICTURES_WAIT_MS); });
    return Promise.race([capturing, giveUp]).finally(() => clearTimer(timer));
  }
  ipcMain.handle('island:previews', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    const id = r.id;
    if (!isWin || !taskbarOn() || typeof id !== 'string' || !DOCK_ID.test(id)) return { ok: false, windows: [] };
    let list = [];
    try { list = taskbar.windowsOf(id); } catch (err) { log(`previews: ${err.message}`); }
    if (!list.length) return { ok: false, windows: [] };
    const thumbs = r.pictures === false ? pictures.map : await capture();
    return { ok: true, windows: list.map(w => ({ index: w.index, title: w.title, minimized: w.minimized, thumb: thumbs.get(w.hwnd) || '' })) };
  });
  ipcMain.handle('island:move', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    if (!isWin || !taskbarOn() || typeof r.id !== 'string' || !DOCK_ID.test(r.id) || !Number.isInteger(r.to) || r.to < 0 || r.to > 60) return { ok: false };
    try { return await taskbar.move(r.id, r.to); } catch (_) { return { ok: false }; }
  });
  ipcMain.handle('island:tray', async () => {
    if (!isWin || !taskbarOn()) return { ok: false };
    try { return { ok: await taskbar.tray() }; } catch (_) { return { ok: false }; }
  });
  ipcMain.handle('island:pins-reset', async () => {
    if (!isWin) return { ok: false };
    try { return await getTaskbar().resetPins(); } catch (_) { return { ok: false }; }
  });
  ipcMain.handle('island:key', async (_e, req) => {
    if (!isWin || !taskbarOn() || !req || typeof req !== 'object' || typeof req.name !== 'string') return { ok: false };
    try { return await taskbar.key(req.name); } catch (_) { return { ok: false }; }
  });
  ipcMain.handle('island:peek', async () => {
    if (!isWin || !taskbarOn()) return { ok: false };
    try { return { ok: await taskbar.peek(10000) }; } catch (_) { return { ok: false }; }
  });

  // The island's notifications: its list, opening one, and which apps show (from the Island tab)
  ipcMain.handle('island:notes', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    try {
      if (r.action === 'list') {
        const list = notes && islandSettings.on && islandSettings.notes.on ? notes.recent(10) : [];
        const items = [];
        for (const n of list) items.push(await forPage(n));
        return { ok: true, items };
      }
      if (r.action === 'open') {
        const n = Number.isInteger(r.id) ? noteMap.get(r.id) : null;
        if (!n || !n.app) return { ok: false };
        await getHelper().call('launch-app', { id: n.app });
        return { ok: true };
      }
      if (r.action === 'apps') {
        const seen = notes ? notes.apps() : (isWin ? getNotes().apps() : []);
        noteApps = [...new Set([...seen, ...islandSettings.notes.off])];
        const apps = [];
        for (const [key, id] of noteApps.entries()) apps.push({ key, name: await nameFor(id), on: !islandSettings.notes.off.includes(id) });
        return { ok: true, apps };
      }
      if (r.action === 'mute') {
        const id = Number.isInteger(r.key) ? noteApps[r.key] : undefined;
        if (!id) return { ok: false };
        const off = islandSettings.notes.off.filter(x => x !== id);
        if (r.on === false) off.push(id);
        islandSettings = saveIsland(islandPath, { notes: { off } });
        try { onIslandSettings(islandSettings); } catch (_) { /* not important */ }
        return { ok: true, settings: islandSettings };
      }
    } catch (err) { log(`notifications: ${err.message}`); }
    return { ok: false };
  });

  // Replying from the island (desktop/reply.js). The page sends a notification's number and the
  // text; Gel works out the chat, and remembers the window to go back to, itself.
  let replyBack = 0;
  let replySender = null;
  ipcMain.handle('island:typing', async (e, req) => {
    const on = !!(req && req.on);
    if (!isWin || !island) return { ok: false };
    if (on) {
      // The helper that sends the reply rests when it isn't needed: get it ready while you write
      const h = getHelper();
      if (h.warm) h.warm();
      try { replyBack = Number(await h.call('foreground')) || 0; } catch (_) { replyBack = 0; }
    }
    if (on) replySender = e && e.sender;
    island.typing(on, (e && e.sender) || replySender);
    if (!on) replySender = null;
    // Done without sending: back to the window you were in
    if (!on && replyBack) {
      const back = replyBack;
      replyBack = 0;
      getHelper().call('focus', { hwnd: back }).catch(() => {});
    }
    return { ok: true };
  });
  ipcMain.handle('island:reply', async (_e, req) => {
    const r = req && typeof req === 'object' ? req : {};
    const n = Number.isInteger(r.id) ? noteMap.get(r.id) : null;
    const plan = n ? reply.planFor(n) : null;
    const text = reply.cleanText(r.text);
    if (!isWin || !plan || !text) return { ok: false, reason: 'refused' };
    let res;
    try {
      res = await getHelper().call('discord-reply', Object.assign({}, plan, { text, back: replyBack }), { timeout: 20000 });
    } catch (err) {
      log(`reply: ${err.message}`);
      res = { ok: false, reason: 'error' };
    }
    if (res && res.ok) {
      if (island) island.typing(false, replySender);
      replySender = null;
      replyBack = 0;
      return { ok: true };
    }
    return { ok: false, reason: (res && res.reason) || 'error' };
  });

  ipcMain.handle('desktop:open-settings', async (_e, page) => {
    const url = SETTINGS_PAGES[page];
    if (!url) return { ok: false, message: 'Unknown settings page.' };
    await shell.openExternal(url);
    return { ok: true };
  });

  // ---------- Your own pictures ----------
  ipcMain.handle('desktop:save-photo', async (_e, payload) => {
    try {
      const b = Buffer.from(payload && payload.bytes ? payload.bytes : []);
      if (b.length > 40 * 1024 * 1024) throw new Error('That picture is too big. Pick one under 40 MB.');
      const ext = photoType(b);
      if (!ext) throw new Error("That file isn't a picture Gel can use. Pick a PNG, JPEG, WebP or GIF.");
      const sha = crypto.createHash('sha1').update(b).digest('hex');
      fs.mkdirSync(photoDir, { recursive: true });
      const file = path.join(photoDir, `${sha}.${ext}`);
      if (!fs.existsSync(file)) fs.writeFileSync(file, b);
      return { ok: true, id: `mine:${sha}.${ext}` };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  });

  ipcMain.handle('desktop:photo-data', async (_e, id) => {
    const m = PHOTO_ID.exec(String(id || ''));
    if (!m) return { ok: false, message: 'Unknown picture.' };
    const file = path.join(photoDir, `${m[1]}.${m[2]}`);
    if (!fs.existsSync(file)) return { ok: false, message: 'That picture is missing.' };
    return { ok: true, mime: PHOTO_MIME[m[2]], bytes: fs.readFileSync(file) };
  });

  // ---------- Starting up and shutting down ----------

  // Brings the animated wallpaper back when Gel starts (after a restart, or when you open Gel again).
  // Safe mode (see guardian.js): Gel starts without the island and the animated wallpaper, which
  // are what runs all the time; everything else works as usual
  let safeMode = false;
  function start({ safe = false } = {}) {
    safeMode = !!safe;
    glass.setSafe(safeMode);
    // (before the island and Yui, so they go to the right screen, and hear of changes after this)
    watchScreens();
    settleScreens();
    if (safeMode) { log('starting in safe mode: no island or animated wallpaper'); return false; }
    if (companionSettings.on && isWin) {
      const c = getCompanion();
      if (c) c.start().catch(err => log(`the companion didn't start: ${err.message}`));
      updateTray();
    }
    if (islandSettings.on && isWin) {
      const isl = getIsland();
      const up = isl ? isl.start().catch(err => log(`the island didn't start: ${err.message}`)) : Promise.resolve();
      if (islandWantsTaskbar()) {
        up.then(() => getTaskbar().enable()).catch(err => {
          log(`the taskbar wasn't hidden: ${err.message}`);
          // Windows may still be starting: try once more
          setTimer(() => { if (wantsTaskbar() && !taskbarOn()) getTaskbar().enable().catch(e => log(`the taskbar wasn't hidden: ${e.message}`)); }, 10000);
        });
      }
      applyNotes();
      updateTray();
    }
    if (glass.settings().on && isWin) {
      if (glass.wantsTaskbar() && !islandWantsTaskbar()) {
        const hide = again => getTaskbar().enable().catch(err => { log(`the taskbar wasn't hidden: ${err.message}`); if (again) setTimer(() => { if (wantsTaskbar() && !taskbarOn()) hide(false); }, 10000); });
        hide(true).then(() => applyAttention());
      }
      glass.apply().catch(err => log(`the glass desktop didn't start: ${err.message}`));
      updateTray();
    }
    const saved = readJson(livePath, null);
    const on = !!(saved && saved.on && saved.config && saved.config.image && fs.existsSync(saved.config.image));
    if (on && isWin) {
      const l = getLive();
      if (l) l.start(withCare(saved.config)).catch(err => log(`animated wallpaper didn't come back: ${err.message}`));
    }
    return on;
  }

  // Gel is about to quit: the animated wallpaper's windows have to go first (see live.dropAll).
  // The wallpaper stays saved, so it comes back the next time Gel starts.
  let repaintOnQuit = false;
  function beforeQuit() {
    if (companion) { try { companion.stop(); } catch (_) { /* quitting anyway */ } }
    try { glass.stop(); } catch (_) { /* quitting anyway */ }
    if (island) { try { island.drop(); } catch (_) { /* quitting anyway */ } }
    if (notes) { try { notes.stop(); } catch (_) { /* quitting anyway */ } }
    if (!live || !live.dropAll) return;
    try { if (live.dropAll().refresh) repaintOnQuit = true; } catch (_) { /* quitting anyway */ }
  }

  async function shutdown() {
    stopTtbWatch();
    try { if (live && live.state().running) await live.stop(); } catch (_) { /* quitting anyway */ }
    if (repaintOnQuit && helper) {
      repaintOnQuit = false;
      try { await helper.call('refresh-wallpaper', {}, { timeout: 2500 }); } catch (_) { /* not important */ }
    }
    // Windows gets its taskbar back (the setting stays, so it hides again next time). If this
    // fails, the watcher Gel started puts it back once Gel has gone.
    if (taskbarOn()) {
      try { await Promise.race([taskbar.disable(), new Promise(r => { const t = setTimeout(r, 4000); if (t.unref) t.unref(); })]); } catch (_) { /* the watcher does it */ }
    }
    if (helper) helper.stop();
    if (tray) { try { tray.destroy(); } catch (_) { /* gone */ } tray = null; }
  }

  // ---------- Gel's health (Desktop > Setup) ----------
  // How Gel's parts are doing, and the latest problems from its log
  const PROBLEM = /stuck|stopped|too busy|unexpected|watchdog:|watchdog started it again|watchdog has gone|not responding|stopped answering|didn't|couldn't|could not|failed|safe mode|going back|gave up|has gone and|no new pictures/i;
  function recentProblems(max = 8) {
    const out = [];
    for (const f of ['gel.log', 'gel.log.old']) {
      let text = '';
      try {
        const file = path.join(dataDir, f);
        const size = fs.statSync(file).size;
        const fd = fs.openSync(file, 'r');
        const len = Math.min(size, 64 * 1024);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, size - len);
        fs.closeSync(fd);
        text = buf.toString('utf8');
      } catch (_) { continue; }
      const lines = text.split(/\r?\n/).reverse();
      for (const l of lines) {
        const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3}) (.+)$/.exec(l);
        if (!m || !PROBLEM.test(m[3])) continue;
        out.push({ at: `${m[1]}T${m[2]}Z`, text: m[3].slice(0, 300) });
        if (out.length >= max) return out;
      }
    }
    return out;
  }
  function health() {
    const ls = liveState();
    return {
      helpers: helper && helper.status ? helper.status() : null,
      news: !!(helper && helper.watching && helper.watching()),
      islands: island && island.count ? island.count() : 0,
      islandOn: !!islandSettings.on,
      companionOn: !!companionSettings.on,
      taskbar: taskbarOn(),
      wallpaper: !!(ls.on && ls.running),
      safe: safeMode,
      problems: recentProblems(),
    };
  }
  // The PC is locked or its screens are asleep: nothing of Gel's has to move
  function rest(on) {
    if (live && live.rest) live.rest(on);
    if (companion && companion.rest) companion.rest(on);
    glass.rest(on);
  }
  // The graphics process started afresh: what was drawn once and kept is drawn again
  function redraw() {
    if (companion && companion.redraw) companion.redraw();
    if (live && live.state().running) live.rebuild().catch(err => log(`animated wallpaper: ${err.message}`));
    send({ type: 'redraw' });
  }
  // Fix it: fresh helpers, fresh islands (the taskbar check hides Windows' taskbar again by itself)
  async function fixIt() {
    log('Fix it: starting the helpers and the islands afresh');
    if (helper && helper.restart) helper.restart('Fix it');
    if (island && islandSettings.on && !safeMode) {
      try { island.drop(); await island.start(); } catch (err) { log(`Fix it: the island: ${err.message}`); }
    }
    if (companion && companionSettings.on && !safeMode) {
      try { companion.stop(); await companion.start(); } catch (err) { log(`Fix it: the companion: ${err.message}`); }
    }
    if (glass.settings().on && !safeMode) {
      try { glass.stop(); await glass.apply(); } catch (err) { log(`Fix it: the glass desktop: ${err.message}`); }
    }
    return health();
  }

  return {
    start,
    health,
    fixIt,
    freshHelpers: why => { if (helper && helper.restart) helper.restart(why); },
    redraw,
    rest,
    beforeQuit,
    shutdown,
    keepsRunning: () => !safeMode && (liveState().on || islandSettings.on || companionSettings.on || glass.settings().on),
    companionOn: () => companionSettings.on,
    glassOn: () => glass.settings().on,
    glassSettings: () => glass.settings(),
    glassAct: (name, value) => glass.act(name, value),
    winKey: (got, wanted) => glass.winKey(got, wanted),
    companionState: () => (companion ? companion.state() : null),
    safeMode: () => safeMode,
    dataDir,
    liveState,
    log,
    islandOn: () => islandSettings.on,
    taskbarOn,
    islandSettings: () => islandSettings,
    islandState: () => (island ? island.state() : null),
    islandPopup,
    needsCleanup: () => liveState().running || (helper && helper.running && helper.running()),
    BACKGROUND_ARG,
  };
}

module.exports = { registerDesktop, photoType, BACKGROUND_ARG };
