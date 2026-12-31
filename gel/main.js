const { app, BrowserWindow, ipcMain, shell, dialog, Menu, Tray, nativeImage, screen, globalShortcut, powerMonitor, desktopCapturer } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { autoUpdater } = require('electron-updater');
const { registerRoblox } = require('./roblox/ipc');
const { registerYoutube } = require('./youtube/ipc');
const { registerDesktop, BACKGROUND_ARG } = require('./desktop/ipc');
const { createPulse } = require('./desktop/pulse');
const { createGuardian } = require('./desktop/guardian');
const U = require('./desktop/updates');

const THEME_FOLDER = 'Gel';
// Spicetify's own add-ons that Gel can switch on and off
const KNOWN_EXTENSIONS = ['fullAppDisplay.js', 'popupLyrics.js', 'trashbin.js', 'shuffle+.js', 'loopyLoop.js', 'keyboardShortcut.js', 'bookmark.js'];
const KNOWN_APPS = ['lyrics-plus', 'new-releases'];
const splitList = v => String(v || '').split('|').map(x => x.trim()).filter(Boolean);
const SCHEME = 'Gel';
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

let win = null;
let busy = false;

// ---------- Paths ----------

function spicetifyUserdata() {
  if (process.env.SPICETIFY_CONFIG) return process.env.SPICETIFY_CONFIG;
  if (IS_WIN) return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'spicetify');
  const xdg = process.env.XDG_CONFIG_HOME;
  if (!IS_MAC && xdg) return path.join(xdg, 'spicetify');
  return path.join(os.homedir(), '.config', 'spicetify');
}

function themeDir() { return path.join(spicetifyUserdata(), 'Themes', THEME_FOLDER); }

function spicetifyCandidates() {
  if (IS_WIN) {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return [
      path.join(local, 'spicetify', 'spicetify.exe'),
      path.join(local, 'Microsoft', 'WinGet', 'Links', 'spicetify.exe'),
      path.join(os.homedir(), 'scoop', 'shims', 'spicetify.exe'),
      'C:\\ProgramData\\chocolatey\\bin\\spicetify.exe',
    ];
  }
  return [
    path.join(os.homedir(), '.spicetify', 'spicetify'),
    '/opt/homebrew/bin/spicetify',
    '/usr/local/bin/spicetify',
    '/usr/bin/spicetify',
  ];
}

function whichSpicetify() {
  return new Promise(resolve => {
    execFile(IS_WIN ? 'where' : 'which', ['spicetify'], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      if (err) return resolve(null);
      const first = String(stdout).split(/\r?\n/).map(s => s.trim()).find(Boolean);
      resolve(first && fs.existsSync(first) ? first : null);
    });
  });
}

// Gel carries its own copy of Spicetify (added by the Windows build, in resources\vendor).
// It's used when there's no Spicetify of your own, so nothing has to be downloaded.
function bundledSpicetify() {
  if (!IS_WIN) return null;
  const base = app.isPackaged ? process.resourcesPath : __dirname;
  const exe = path.join(base, 'vendor', 'spicetify', 'spicetify.exe');
  try { return fs.existsSync(exe) ? exe : null; } catch (_) { return null; }
}

async function findSpicetify() {
  for (const p of spicetifyCandidates()) {
    try { if (fs.existsSync(p)) return p; } catch (_) { /* keep looking */ }
  }
  return (await whichSpicetify()) || bundledSpicetify();
}

function readIni(file) {
  const out = {};
  let section = '';
  try {
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith(';') || line.startsWith('#')) continue;
      const sec = line.match(/^\[(.+)\]$/);
      if (sec) { section = sec[1]; continue; }
      const kv = line.match(/^([^=]+?)\s*=\s*(.*)$/);
      if (kv) out[`${section}.${kv[1].trim()}`] = kv[2].trim();
    }
  } catch (_) { /* missing file is fine */ }
  return out;
}

function detectSpotify(cfg) {
  const result = { desktop: false, store: false, usingStore: false, path: null };
  const configured = cfg['Setting.spotify_path'] || '';
  if (IS_WIN) {
    const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const desktopExe = path.join(roaming, 'Spotify', 'Spotify.exe');
    if (fs.existsSync(desktopExe)) { result.desktop = true; result.path = path.dirname(desktopExe); }
    try {
      result.store = fs.readdirSync(path.join(local, 'Packages')).some(n => n.startsWith('SpotifyAB.SpotifyMusic'));
    } catch (_) { /* no Packages folder */ }
    result.usingStore = /SpotifyAB\.SpotifyMusic|WindowsApps/i.test(configured) || (result.store && !result.desktop);
  } else if (IS_MAC) {
    for (const p of ['/Applications/Spotify.app', path.join(os.homedir(), 'Applications', 'Spotify.app')]) {
      if (fs.existsSync(p)) { result.desktop = true; result.path = p; break; }
    }
  } else {
    for (const p of ['/opt/spotify', '/usr/share/spotify', '/usr/lib/spotify', '/var/lib/flatpak/app/com.spotify.Client', path.join(os.homedir(), '.local/share/flatpak/app/com.spotify.Client'), '/snap/spotify']) {
      if (fs.existsSync(p)) { result.desktop = true; result.path = p; break; }
    }
  }
  return result;
}

// ---------- Running Spicetify ----------

function cleanOutput(text) {
  return String(text)
    .replace(/\x1B\[[0-9;?]*[ -\/]*[@-~]/g, '')
    .replace(/\x1B[()][A-Z0-9]/g, '')
    .replace(/\r(?!\n)/g, '\n');
}

function sendLog(line, kind = 'out') {
  if (win && !win.isDestroyed()) win.webContents.send('gel:log', { line, kind });
}

function run(exe, args, { timeoutMs = 5 * 60 * 1000 } = {}) {
  return new Promise(resolve => {
    sendLog(`> spicetify ${args.join(' ')}`, 'cmd');
    let output = '';
    let settled = false;
    const child = spawn(exe, args, {
      windowsHide: true,
      cwd: os.homedir(),
      env: Object.assign({}, process.env, { NO_COLOR: '1', TERM: 'dumb' }),
    });
    const onData = buf => {
      const text = cleanOutput(buf);
      output += text;
      for (const l of text.split('\n')) if (l.trim()) sendLog(l.replace(/\s+$/, ''));
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    // Spicetify asks "Continue backing up anyway?" for the Microsoft Store version of Spotify.
    // Answer yes so the app can finish on its own.
    try { child.stdin.write('y\ny\ny\ny\ny\n'); child.stdin.end(); } catch (_) { /* ignore */ }
    const finish = code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output });
    };
    const timer = setTimeout(() => {
      sendLog('Spicetify took too long, so Gel stopped it.', 'err');
      try { child.kill(); } catch (_) { /* ignore */ }
      finish(-1);
    }, timeoutMs);
    child.on('error', err => { sendLog(err.message, 'err'); finish(-1); });
    child.on('close', code => finish(code));
    child.on('exit', code => setTimeout(() => finish(code), 2000));
  });
}

async function withSpicetify(fn) {
  if (busy) return { ok: false, message: 'Gel is still finishing the last step. Try again in a moment.' };
  const exe = await findSpicetify();
  if (!exe) return { ok: false, needsSpicetify: true, message: 'Spicetify is not installed yet. Open Setup and choose Install Spicetify.' };
  busy = true;
  try { return await fn(exe); } finally { busy = false; }
}

// ---------- IPC ----------

ipcMain.handle('gel:status', async () => {
  const exe = await findSpicetify();
  let version = null;
  if (exe) {
    version = await new Promise(resolve => {
      execFile(exe, ['-v'], { windowsHide: true, timeout: 15000 }, (err, stdout) => {
        const v = cleanOutput(stdout || '').trim().split('\n').pop();
        resolve(err && !v ? null : (v || null));
      });
    });
  }
  const userdata = spicetifyUserdata();
  const cfg = readIni(path.join(userdata, 'config-xpui.ini'));
  return {
    platform: process.platform,
    spicetify: exe ? { path: exe, version, bundled: exe === bundledSpicetify() } : null,
    userdata,
    themeDir: themeDir(),
    currentTheme: cfg['Setting.current_theme'] || '',
    colorScheme: cfg['Setting.color_scheme'] || '',
    gelActive: (cfg['Setting.current_theme'] || '') === THEME_FOLDER,
    extensions: splitList(cfg['AdditionalOptions.extensions']),
    customApps: splitList(cfg['AdditionalOptions.custom_apps']),
    spotify: detectSpotify(cfg),
    busy,
  };
});

ipcMain.handle('gel:apply', async (_e, payload) => {
  const colorIni = String(payload && payload.colorIni || '');
  const userCss = String(payload && payload.userCss || '');
  const themeJs = String(payload && payload.themeJs || '');
  if (!colorIni.includes(`[${SCHEME}]`)) return { ok: false, message: 'The theme colours are missing. Pick a theme and try again.' };
  if (userCss.length > 25 * 1024 * 1024) return { ok: false, message: 'The background image is too large. Choose a smaller picture.' };

  return withSpicetify(async exe => {
    const dir = themeDir();
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'color.ini'), colorIni, 'utf8');
      fs.writeFileSync(path.join(dir, 'user.css'), userCss, 'utf8');
      const jsPath = path.join(dir, 'theme.js');
      if (themeJs.trim()) fs.writeFileSync(jsPath, themeJs, 'utf8');
      else if (fs.existsSync(jsPath)) fs.unlinkSync(jsPath);
      sendLog(`Saved theme files to ${dir}`, 'ok');
    } catch (err) {
      return { ok: false, message: `Gel couldn't write the theme files: ${err.message}` };
    }

    const configArgs = ['config', 'current_theme', THEME_FOLDER, 'color_scheme', SCHEME, 'inject_css', '1', 'replace_colors', '1', 'inject_theme_js', '1'];
    // Add-ons: only touch the ones Gel knows about, and only when they need changing
    const addons = payload && payload.addons;
    if (addons && typeof addons === 'object') {
      const cfg = readIni(path.join(spicetifyUserdata(), 'config-xpui.ini'));
      const curExt = splitList(cfg['AdditionalOptions.extensions']);
      const curApps = splitList(cfg['AdditionalOptions.custom_apps']);
      for (const [name, on] of Object.entries(addons.extensions || {})) {
        if (!KNOWN_EXTENSIONS.includes(name)) continue;
        if (on && !curExt.includes(name)) configArgs.push('extensions', name);
        else if (!on && curExt.includes(name)) configArgs.push('extensions', `${name}-`);
      }
      for (const [name, on] of Object.entries(addons.apps || {})) {
        if (!KNOWN_APPS.includes(name)) continue;
        if (on && !curApps.includes(name)) configArgs.push('custom_apps', name);
        else if (!on && curApps.includes(name)) configArgs.push('custom_apps', `${name}-`);
      }
    }
    let r = await run(exe, configArgs);
    if (r.code !== 0) return { ok: false, message: 'Spicetify could not save its settings. Details are in the log.' };

    r = await run(exe, ['apply']);
    if (r.code !== 0 && /backup/i.test(r.output)) {
      sendLog('Spotify needs a fresh backup first. Making one now…', 'ok');
      r = await run(exe, ['backup', 'apply']);
    }
    if (r.code !== 0) {
      let message = 'Spicetify could not apply the theme. Details are in the log.';
      if (/Cannot detect Spotify location|not a valid path/i.test(r.output)) message = "Spicetify can't find Spotify. Open Setup to fix this.";
      else if (/administrator|root privileges/i.test(r.output)) message = "Spicetify won't run as administrator. Close Gel and open it normally (not with Run as administrator).";
      else if (/re-install Spotify/i.test(r.output)) message = 'Spotify is in a half-modified state. Reinstall Spotify, then apply again.';
      return { ok: false, message };
    }
    return { ok: true, message: 'Theme applied. Spotify is restarting with your new look.' };
  });
});

ipcMain.handle('gel:restore', async () => withSpicetify(async exe => {
  const r = await run(exe, ['restore']);
  return r.code === 0
    ? { ok: true, message: 'Spotify is back to normal. Your Gel themes are still saved here.' }
    : { ok: false, message: 'Spicetify could not restore Spotify. Details are in the log.' };
}));

ipcMain.handle('gel:launch', async () => withSpicetify(async exe => {
  const r = await run(exe, ['auto']);
  return r.code === 0
    ? { ok: true, message: 'Opening Spotify with your theme.' }
    : { ok: false, message: 'Spicetify could not open Spotify. Details are in the log.' };
}));

ipcMain.handle('gel:upgrade-spicetify', async () => withSpicetify(async exe => {
  const r = await run(exe, ['upgrade']);
  return r.code === 0
    ? { ok: true, message: 'Spicetify is up to date.' }
    : { ok: false, message: 'Spicetify could not update itself. Details are in the log.' };
}));

ipcMain.handle('gel:install-spicetify', async () => {
  try {
    if (bundledSpicetify()) return { ok: true, message: 'Spicetify comes with Gel, so there is nothing to install. Press Check again.' };
    if (IS_WIN) {
      const cmd = "Write-Host 'Installing Spicetify for Gel. Answer the questions below, then close this window and press Check again in Gel.' -ForegroundColor Cyan; iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex";
      const child = spawn('powershell.exe', ['-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { detached: true, stdio: 'ignore' });
      child.unref();
      return { ok: true, message: 'A PowerShell window opened to install Spicetify. When it finishes, close it and press Check again.' };
    }
    return { ok: false, manual: 'curl -fsSL https://raw.githubusercontent.com/spicetify/cli/main/install.sh | sh', message: 'Run this command in Terminal, then press Check again.' };
  } catch (err) {
    return { ok: false, message: `Gel couldn't open PowerShell: ${err.message}` };
  }
});

ipcMain.handle('gel:shortcut', async () => {
  if (!IS_WIN) return { ok: false, message: 'Shortcuts are only made on Windows.' };
  const exe = await findSpicetify();
  if (!exe) return { ok: false, needsSpicetify: true, message: 'Install Spicetify first.' };
  try {
    const iconSrc = path.join(__dirname, 'build', 'icon.ico');
    const iconDest = path.join(app.getPath('userData'), 'gel-spotify.ico');
    try { fs.copyFileSync(iconSrc, iconDest); } catch (_) { /* icon is optional */ }
    const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const lnk = path.join(app.getPath('desktop'), 'Spotify (Gel).lnk');
    const ok = shell.writeShortcutLink(lnk, 'create', {
      target: psExe,
      args: `-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "& '${exe.replace(/'/g, "''")}' auto"`,
      description: 'Open Spotify with your Gel theme',
      icon: fs.existsSync(iconDest) ? iconDest : psExe,
      iconIndex: 0,
    });
    return ok
      ? { ok: true, message: 'Added "Spotify (Gel)" to your desktop. Use it to open Spotify with your theme.' }
      : { ok: false, message: 'Windows did not let Gel create the shortcut.' };
  } catch (err) {
    return { ok: false, message: `Gel couldn't create the shortcut: ${err.message}` };
  }
});

const LINKS = {
  'spotify-installer': 'https://download.scdn.co/SpotifySetup.exe',
  'spotify-download': 'https://www.spotify.com/download/',
  'apps-settings': 'ms-settings:appsfeatures',
  'spicetify-docs': 'https://spicetify.app/docs/getting-started',
  'roblox-download': 'https://www.roblox.com/download',
};

ipcMain.handle('gel:open', async (_e, key) => {
  if (key === 'themes-folder') {
    fs.mkdirSync(themeDir(), { recursive: true });
    const err = await shell.openPath(themeDir());
    return { ok: !err, message: err || '' };
  }
  const url = LINKS[key];
  if (!url) return { ok: false, message: 'Unknown link.' };
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('gel:export', async (_e, theme) => {
  const safe = String(theme && theme.name || 'theme').replace(/[^\w\- ]+/g, '').trim() || 'theme';
  const res = await dialog.showSaveDialog(win, {
    title: 'Export theme',
    defaultPath: path.join(app.getPath('documents'), `${safe}.gel.json`),
    filters: [{ name: 'Gel theme', extensions: ['json'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(res.filePath, JSON.stringify({ gel: 1, theme }, null, 2), 'utf8');
  return { ok: true, message: `Exported to ${res.filePath}` };
});

ipcMain.handle('gel:import', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Import theme',
    properties: ['openFile'],
    filters: [{ name: 'Gel theme', extensions: ['json'] }],
  });
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
  try {
    const data = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8'));
    const theme = data && data.theme ? data.theme : data;
    if (!theme || typeof theme !== 'object' || !theme.colors) throw new Error('This file is not a Gel theme.');
    return { ok: true, theme };
  } catch (err) {
    return { ok: false, message: err.message || 'This file is not a Gel theme.' };
  }
});

// ---------- Roblox ----------
// Fonts, cursors and death sounds for the Roblox Player. See roblox/ipc.js.
const roblox = registerRoblox({ ipcMain, app, shell, getWin: () => win, appDir: __dirname });

// ---------- YouTube ----------
// The Gel for YouTube browser extension and its themes. See youtube/ipc.js.
const youtube = registerYoutube({ ipcMain, app, shell, appDir: __dirname });
// Started by Windows at sign-in only to bring the animated wallpaper back: no window until you open Gel.
const BACKGROUND = process.argv.includes(BACKGROUND_ARG);
// Used by the Windows build check only (desktop/selftest.js)
const SELFTEST = process.argv.includes('--gel-desktop-selftest');
// Used by the Windows build check only (test/windows/quit-check.js): once Gel is up with the
// animated wallpaper on, it quits the way the tray's "Quit Gel" does, noting each step.
const QUIT_CHECK = process.argv.includes('--gel-quit-check');
// Used by the Windows build check only (test/windows/island-click-check.js): notes what the island
// sees and does while a pretend mouse hovers over it and clicks its buttons.
const ISLAND_CHECK = process.argv.includes('--gel-island-check');
// Used by the Windows build check only (test/windows/glass-check.js): opens each part of the glass
// desktop and notes what its pages show
const GLASS_CHECK = process.argv.includes('--gel-glass-check');
// Used by the Windows build check only (test/windows/stress-check.js): notes how quickly Gel
// answers, what the island shows and how its parts are doing, for as long as it runs
const STRESS_CHECK = process.argv.includes('--gel-stress-check');
const quitNote = line => {
  if ((!QUIT_CHECK && !ISLAND_CHECK && !STRESS_CHECK && !GLASS_CHECK) || !process.env.GEL_QUIT_CHECK_OUT) return;
  try { fs.appendFileSync(process.env.GEL_QUIT_CHECK_OUT, `${Date.now()} ${line}\n`); } catch (_) { /* nowhere to write */ }
};
const desktop = registerDesktop({
  ipcMain, app, shell, screen, BrowserWindow, Tray, Menu, nativeImage,
  getWin: () => win, appDir: __dirname,
  // OLED care: seconds since the keyboard or mouse was last used
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
  // Window previews in the island's dock
  desktopCapturer,
  preloadIsland: path.join(__dirname, 'preload-island.js'),
  preloadCompanion: path.join(__dirname, 'preload-companion.js'),
  // One of the island's or Yui's windows says whether it got a new picture (desktop/pulse.js)
  onDrew: ok => { if (pulse) pulse.drew(ok); },
  openTab: tab => showMainWindow(tab),
  openMain: () => showMainWindow(),
  quit: () => app.quit(),
  onRestartUpdate: () => installUpdate(),
  getUpdate: () => Object.assign({ current: app.getVersion() }, updateState),
  onIslandSettings: s => syncIslandShortcut(s),
  onGlassSettings: s => syncGlassShortcut(s),
  onIslandEvent: (name, data) => quitNote(`${name} ${JSON.stringify(data)}`),
  // The watchdog gives the taskbar back too, so there's one watcher instead of two
  keeper: () => { try { return guardian ? guardian.keeper() : 'none'; } catch (_) { return 'none'; } },
});
desktop.log(`Gel ${app.getVersion()} started${process.argv.includes(BACKGROUND_ARG) ? ' (in the background)' : ''}`);
// A note in Gel's log whenever its main process was too busy to do anything for a while (the
// island, the dock and the wallpaper all wait on it)
if (process.platform === 'win32') {
  let lastBeat = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - lastBeat > 3000) desktop.log(`Gel was too busy to respond for ${((now - lastBeat) / 1000).toFixed(1)}s`);
    lastBeat = now;
  }, 1000).unref();
}

// Anything that goes wrong in Gel's main process is noted, instead of a box that stops everything
process.on('uncaughtException', err => { try { desktop.log(`unexpected error: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`); } catch (_) { /* nothing more to do */ } });
process.on('unhandledRejection', err => { try { desktop.log(`unexpected error (async): ${err && err.message ? err.message : err}`); } catch (_) { /* nothing more to do */ } });

// ---------- Keeping Gel running smoothly (desktop/guardian.js) ----------
// The watchdog restarts Gel if it freezes or crashes; the run record decides on safe mode and on
// going back to the version before when an update keeps going wrong on this PC.
const INSTALLERS_DIR = path.join(app.getPath('userData'), 'installers');
const keptInstaller = v => U.keptInstaller(INSTALLERS_DIR, v);
const updatePrefsStore = U.createUpdatePrefs(path.join(app.getPath('userData'), 'updates.json'));
function updatePrefs() { return updatePrefsStore.get(); }
function saveUpdatePrefs(p) { return updatePrefsStore.set(p); }
const WATCHDOG_WANTED = IS_WIN && (app.isPackaged || process.argv.includes('--gel-watchdog'))
  && !process.argv.includes('--gel-desktop-selftest') && !process.argv.includes('--gel-quit-check');
const guardian = IS_WIN ? createGuardian({
  dataDir: desktop.dataDir, spawn, log: line => desktop.log(line), version: app.getVersion(),
  exe: process.execPath, appArg: app.isPackaged ? '' : app.getAppPath(), installerFor: keptInstaller,
}) : null;
let startedAs = { safe: false, why: '', recovered: null, goBack: null };

// Going back to the version before: its installer (kept when it was downloaded) runs on its own
// and starts Gel again; the version that went wrong isn't downloaded again.
function goBack(plan) {
  desktop.log(`going back from ${plan.from} to ${plan.to}: ${plan.from} kept going wrong on this PC`);
  try { saveUpdatePrefs(Object.assign(updatePrefs(), { skip: plan.from })); } catch (_) { /* best effort */ }
  try {
    const child = spawn(plan.installer, ['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', err => desktop.log(`going back didn't start: ${err.message}`));
    child.unref();
  } catch (err) { desktop.log(`going back didn't start: ${err.message}`); return false; }
  if (guardian) guardian.goingBack();
  setTimeout(() => app.quit(), 1500);
  return true;
}

// ---------- Gel's pulse (desktop/pulse.js) ----------
// Gel's windows are all drawn by one graphics process. If that ends or hangs without Electron
// putting it right, they stand still and no button seems to work: the pulse notices and mends it.
const PULSE_WANTED = IS_WIN && !process.argv.includes('--gel-desktop-selftest');
let pcLocked = false, pcAsleep = false, pcBackAt = Date.now();
const pulse = PULSE_WANTED ? createPulse({
  dataDir: desktop.dataDir, log: line => desktop.log(line),
  graphicsPid: () => { const m = app.getAppMetrics().find(x => x.type === 'GPU'); return m ? m.pid : 0; },
  running: pid => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } },
  // Only while somebody is using the PC: nothing has to be drawn for a locked or sleeping one
  here: () => !pcLocked && !pcAsleep && Date.now() - pcBackAt > 20000 && powerMonitor.getSystemIdleTime() < 15,
  letGo: () => desktop.freshHelpers('so Gel notices its graphics process has gone'),
  endGraphics: pid => { try { process.kill(pid); } catch (err) { desktop.log(`graphics: ${err.message}`); } },
  restartGel: why => restartGel(why),
}) : null;
function watchGraphics() {
  if (!pulse) return;
  const back = () => { pcBackAt = Date.now(); pulse.fresh(); rest(); };
  const rest = () => desktop.rest(pcLocked || pcAsleep);
  powerMonitor.on('lock-screen', () => { pcLocked = true; rest(); });
  powerMonitor.on('unlock-screen', () => { pcLocked = false; back(); });
  powerMonitor.on('suspend', () => { pcAsleep = true; rest(); });
  powerMonitor.on('resume', () => { pcAsleep = false; back(); });
  pulse.start();
  // Gel's own window is asked while it's in front (the island and Yui are asked by their own files)
  setInterval(() => { if (win && !win.isDestroyed() && win.isFocused() && !win.isMinimized()) win.webContents.send('gel:ping'); }, 10000).unref();
  ipcMain.on('gel:drew', (e, ok) => { if (win && !win.isDestroyed() && e.sender === win.webContents) pulse.drew(ok === true); });
}
// One of the processes Electron runs beside Gel has ended. Electron starts another by itself; what
// was drawn and kept in the graphics one is gone, so everything is drawn again.
let redrawSoon = null;
app.on('child-process-gone', (_e, d) => {
  if (!d || d.reason === 'clean-exit') return;
  desktop.log(`Gel's ${d.type === 'GPU' ? 'graphics' : d.name || d.type} process stopped (${d.reason}, ${d.exitCode}); Windows starts another`);
  if (d.type !== 'GPU') return;
  clearTimeout(redrawSoon);
  redrawSoon = setTimeout(() => desktop.redraw(), 3000);
});
// The last resort: Gel ends properly and starts itself again, in the background unless its window is open
function restartGel(why) {
  if (busy) { setTimeout(() => restartGel(why), 5000); return; } // Spicetify is in the middle of something
  if (updateState.state === 'ready') { desktop.log('graphics: an update is ready, so that goes in now too'); installUpdate(); return; }
  const args = process.argv.slice(1).filter(a => a !== BACKGROUND_ARG && !a.startsWith('--gel-recovered='));
  if (!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized())) args.push(BACKGROUND_ARG);
  app.relaunch({ args });
  app.quit();
}

// Used by the Windows build check only (test/windows/watchdog-check.js): Gel freezes or crashes
// on purpose, so the check can see the watchdog bring it back
if (process.argv.includes('--gel-freeze-test')) setTimeout(() => { desktop.log('freezing on purpose (check)'); const end = Date.now() + 10 * 60 * 1000; while (Date.now() < end) { /* frozen */ } }, 25000);
if (process.argv.includes('--gel-crash-test')) setTimeout(() => { desktop.log('crashing on purpose (check)'); process.crash(); }, 20000);

// Ctrl+Alt+G opens the island, while it's on (and the shortcut is wanted)
const ISLAND_SHORTCUT = 'Control+Alt+G';
let islandShortcut = false;
function syncIslandShortcut(s) {
  const want = !!(s && s.on && s.shortcut);
  if (want === islandShortcut) return;
  try {
    if (want) islandShortcut = globalShortcut.register(ISLAND_SHORTCUT, () => desktop.islandPopup('open'));
    else { globalShortcut.unregister(ISLAND_SHORTCUT); islandShortcut = false; }
  } catch (_) { islandShortcut = false; }
}

// The Windows key by itself (desktop/win/key.cs turns it into Win+F24, or the first of these that's
// free: Windows keeps some for itself). Heard as a shortcut so Windows lets the menu have the
// keyboard. Only taken over once this is listening.
const WIN_SHORTCUTS = [24, 20, 19, 18, 17, 16, 15, 14, 13, 22];
// The key by itself, and Win+I (which opens Gel's settings while the PC looks like a Mac)
const winShortcuts = { alone: 0, i: 0 };
function syncWinKey(s) {
  const on = !!(s && s.on), want = { alone: on && s.winKey !== 'start', i: on && !!s.mac };
  if (want.alone === !!winShortcuts.alone && want.i === !!winShortcuts.i) return;
  const heard = { alone: () => { if (GLASS_CHECK) quitNote('glass heard Win'); const k = desktop.glassSettings().winKey; if (k !== 'start') desktop.glassAct(k).catch(() => {}); }, i: () => { if (GLASS_CHECK) quitNote('glass heard Win+I'); desktop.glassAct('settings').catch(() => {}); } };
  for (const k of ['alone', 'i']) {
    if (want[k] === !!winShortcuts[k]) continue;
    if (want[k]) winShortcuts[k] = WIN_SHORTCUTS.find(n => { try { return n !== winShortcuts.alone && n !== winShortcuts.i && globalShortcut.register(`Super+F${n}`, heard[k]); } catch (_) { return false; } }) || 0;
    else { try { globalShortcut.unregister(`Super+F${winShortcuts[k]}`); } catch (_) { /* not there */ } winShortcuts[k] = 0; }
  }
  desktop.winKey(Object.assign({}, winShortcuts), want);
}

// Ctrl+Alt+Space opens Search, while the glass desktop is on (and the shortcut is wanted)
const SEARCH_SHORTCUT = 'Control+Alt+Space';
let glassShortcut = false;
function syncGlassShortcut(s) {
  const want = !!(s && s.on && s.shortcut);
  syncWinKey(s);
  if (want === glassShortcut) return;
  try {
    if (want) glassShortcut = globalShortcut.register(SEARCH_SHORTCUT, () => { desktop.glassAct('search').catch(() => {}); });
    else { globalShortcut.unregister(SEARCH_SHORTCUT); glassShortcut = false; }
  } catch (_) { glassShortcut = false; }
}

async function glassCheck() {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const page = name => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith(`/glass/${name}.html`));
  const ask = (w, js) => w.webContents.executeJavaScript(js);
  const LOOK = "JSON.stringify({ apps: document.querySelectorAll('#apps .tile').length, pictures: document.querySelectorAll('#apps .tile img').length, back: getComputedStyle(document.documentElement).getPropertyValue('--back').length > 100 })";
  let dock = '{}';
  for (let i = 0; i < 80; i++) { const w = page('dock'); if (w) { dock = await ask(w, LOOK); if (JSON.parse(dock).pictures > 0) break; } await wait(500); }
  quitNote(`glass dock ${dock}`);
  await wait(4000);
  for (const v of ['control', 'sound', 'search', 'share', 'settings', 'menu', 'launch']) {
    await desktop.glassAct(v, v === 'menu' ? { what: 'edit', x: 160 } : undefined);
    const w = page('panel');
    if (v === 'search' && w) { await ask(w, "q.value = 'set'; q.dispatchEvent(new Event('input'));"); await wait(6000); }
    await wait(2500);
    if (w) quitNote(`glass panel ${v} ${await ask(w, "JSON.stringify({ results: document.querySelectorAll('.res').length, text: (document.querySelector('.view:not([hidden])') || { innerText: 'closed' }).innerText.slice(0, 220) })")}`);
    await wait(4000);
    await desktop.glassAct('close');
  }
  // The Windows key itself: the check presses it, by itself and with another key
  const open = async () => { const w = page('panel'); return w && w.isVisible() ? `${await ask(w, "(document.querySelector('.view:not([hidden])') || { id: 'closed' }).id")} ${w.isFocused() ? 'with' : 'without'} the keyboard` : 'closed'; };
  const until = async (want, ms) => { for (let i = 0; i < ms / 200; i++) { if ((await open()).startsWith(want)) break; await wait(200); } await wait(800); return open(); };
  await wait(1500);
  const panel = page('panel'), seen = [], began = Date.now();
  if (panel) for (const ev of ['show', 'hide', 'focus', 'blur']) panel.on(ev, () => seen.push(`${ev} ${Date.now() - began}`));
  // The fifth waits for the key's fresh hook (one a minute); Win+R then opens Windows' Run box, still in front for the rest
  const steps = [['first', 'settings'], ['second', 'closed'], ['third', 'settings'], ['fourth', 'closed'], ['fifth', 'settings'], ['sixth', 'closed'], ['seventh', ''], ['eighth', 'settings'], ['ninth', 'closed'], ['tenth', 'settings'], ['eleventh', 'closed']];
  for (let i = 0; i < steps.length; i++) {
    const [name, want, first] = steps[i];
    if (first) await wait(first);
    seen.length = 0;
    quitNote(`glass key ready ${i + 1}`);
    if (want) await until(want, 15000); else await wait(9000);
    quitNote(`glass key ${name} ${await open()} (${seen.join(', ')})`);
    await wait(3000);
  }
  quitNote('glass done');
  app.quit();
}

// ---------- Updates ----------
// Gel checks the "gel" release on GitHub, downloads new versions in the background
// and installs them when you restart (or the next time you close Gel).

const canUpdate = () => app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_DIR;
let updateState = { state: canUpdate() ? 'idle' : 'unsupported', version: null, percent: 0, message: '' };

function sendUpdate(patch) {
  updateState = Object.assign({}, updateState, patch);
  if (win && !win.isDestroyed()) win.webContents.send('gel:update', Object.assign({ current: app.getVersion() }, updateState));
}

function checkForUpdates() {
  if (!canUpdate()) return Promise.resolve();
  return autoUpdater.checkForUpdates().catch(err => sendUpdate({ state: 'error', message: String(err && err.message || err).split('\n')[0] }));
}

// Early updates read beta.yml (published by every build), everyone else latest.yml (the same
// build a day later). Never a lower version than the one running.
function applyChannel() {
  autoUpdater.channel = U.channelFor(updatePrefs());
  autoUpdater.allowDowngrade = false;
}

function setupUpdates() {
  if (!canUpdate()) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  applyChannel();
  autoUpdater.on('checking-for-update', () => { if (updateState.state !== 'downloading' && updateState.state !== 'ready') sendUpdate({ state: 'checking', message: '' }); });
  autoUpdater.on('update-available', info => {
    // A version that went wrong on this PC (Gel went back from it) isn't downloaded again
    if (!U.shouldDownload(info.version, updatePrefs())) { desktop.log(`update ${info.version} skipped: it went wrong on this PC`); sendUpdate({ state: 'current' }); return; }
    sendUpdate({ state: 'downloading', version: info.version, percent: 0 });
    autoUpdater.downloadUpdate().catch(err => sendUpdate({ state: 'error', message: String(err && err.message || err).split('\n')[0] }));
  });
  autoUpdater.on('download-progress', p => sendUpdate({ state: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'current' }));
  autoUpdater.on('update-downloaded', info => {
    // Kept so Gel can go back to it if the version after it goes wrong on this PC
    const kept = U.keepInstaller({ dir: INSTALLERS_DIR, downloaded: info.downloadedFile, version: info.version, current: app.getVersion() });
    desktop.log(`update ${info.version} downloaded${kept ? ' (installer kept for going back)' : ''}`);
    sendUpdate({ state: 'ready', version: info.version });
    desktop.islandPopup('update', { version: info.version });
  });
  autoUpdater.on('error', err => { if (updateState.state !== 'ready') sendUpdate({ state: 'error', message: String(err && err.message || err).split('\n')[0] }); });
  setTimeout(checkForUpdates, 4000);
  setInterval(checkForUpdates, 4 * 60 * 60 * 1000);
}

ipcMain.handle('gel:update-state', () => Object.assign({ current: app.getVersion() }, updateState));
ipcMain.handle('gel:update-check', async () => {
  if (updateState.state !== 'ready' && updateState.state !== 'downloading') await checkForUpdates();
  return Object.assign({ current: app.getVersion() }, updateState);
});
function installUpdate() {
  if (updateState.state !== 'ready') return { ok: false, message: 'There is no update ready yet.' };
  if (busy) return { ok: false, message: 'Gel is still talking to Spicetify. Try again in a moment.' };
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
  return { ok: true };
}
ipcMain.handle('gel:update-install', () => installUpdate());
// Windows restarting, shutting down or signing out ends Gel without a normal quit: that isn't
// trouble, so the run is marked as ended properly (any of Gel's windows hears it)
app.on('browser-window-created', (_e, w) => {
  w.on('session-end', () => { if (guardian) { try { guardian.cleanQuit(); } catch (_) { /* ending anyway */ } } });
});

// ---------- Gel health (Desktop > Setup) ----------
function healthNow() {
  const g = guardian ? guardian.status() : {};
  return Object.assign(desktop.health(), {
    watchdog: !!g.watching,
    safe: !!g.safe || desktop.safeMode(),
    safeWhy: g.safeWhy || '',
    recovered: g.recovered || null,
    update: { current: app.getVersion(), early: updatePrefs().early },
  });
}
ipcMain.handle('gel:health', () => healthNow());
ipcMain.handle('gel:health-fix', async () => {
  await desktop.fixIt();
  if (guardian && WATCHDOG_WANTED && !guardian.status().watching) guardian.startWatching();
  return healthNow();
});
ipcMain.handle('gel:health-safe', () => {
  if (guardian) guardian.leaveSafeMode();
  if (desktop.safeMode()) {
    desktop.start({ safe: false });
    syncIslandShortcut(desktop.islandSettings());
    syncGlassShortcut(desktop.glassSettings());
  }
  return healthNow();
});
ipcMain.handle('gel:health-log', () => shell.openPath(path.join(desktop.dataDir, 'gel.log')));

// "Get updates a day early"
ipcMain.handle('gel:update-prefs', (_e, req) => {
  const r = req && typeof req === 'object' ? req : {};
  if (typeof r.early === 'boolean') {
    saveUpdatePrefs({ early: r.early });
    if (canUpdate()) { applyChannel(); checkForUpdates(); }
    desktop.log(`early updates ${r.early ? 'on' : 'off'}`);
  }
  return { early: updatePrefs().early, canUpdate: canUpdate() };
});

// ---------- Window ----------

ipcMain.on('gel:win', (e, action) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (action === 'minimize') w.minimize();
  else if (action === 'maximize') { if (w.isMaximized()) w.unmaximize(); else w.maximize(); }
  else if (action === 'close') w.close();
});

function createWindow() {
  win = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#0C0A1A',
    title: 'Gel',
    frame: false,
    // The .ico has a picture made for each size Windows asks for
    icon: path.join(__dirname, 'build', IS_WIN ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { win = null; });
  mendWindow(win);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

// Gel's window whose page crashed or hangs would have nothing but dead buttons: its page is opened
// again (what you've chosen is saved as you go). At most 3 times in 10 minutes.
let mended = [];
function mendWindow(w) {
  const page = w.webContents;
  let stuck = null;
  const mend = why => {
    clearTimeout(stuck); stuck = null;
    if (w.isDestroyed()) return;
    mended = mended.filter(t => Date.now() - t < 600000);
    if (mended.length >= 3) { desktop.log(`Gel's window ${why} again; left as it is`); return; }
    mended.push(Date.now());
    desktop.log(`Gel's window ${why}; opening its page again`);
    page.reload();
  };
  page.on('render-process-gone', (_e, d) => { if (d && d.reason !== 'clean-exit') setTimeout(() => mend(`stopped (${d.reason})`), 300); });
  w.on('unresponsive', () => { if (!stuck) stuck = setTimeout(() => { stuck = null; if (!w.isDestroyed()) page.forcefullyCrashRenderer(); }, 10000); });
  w.on('responsive', () => { clearTimeout(stuck); stuck = null; });
}

// tab: opens on that tab (Yui's menu goes to hers)
let tabWanted = null;
ipcMain.handle('gel:tab-wanted', () => { const t = tabWanted; tabWanted = null; return t; });
function showMainWindow(tab = null) {
  if (!win || win.isDestroyed()) { tabWanted = tab; createWindow(); return; }
  if (tab) win.webContents.send('desktop:event', { type: 'show-tab', tab });
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Only one Gel at a time: opening it again brings the existing window forward
const FIRST_GEL = app.requestSingleInstanceLock();
if (!FIRST_GEL) {
  app.quit();
} else {
  app.on('second-instance', () => { if (app.isReady()) showMainWindow(); });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  if (SELFTEST) {
    require('./desktop/selftest').selftest({ app, BrowserWindow, screen, appDir: __dirname });
    return;
  }
  // A second Gel only hands over to the first: it mustn't touch the run record or start a watchdog
  if (!FIRST_GEL) return;
  if (guardian) startedAs = guardian.begin(process.argv);
  if (startedAs.goBack && goBack(startedAs.goBack)) return;
  const liveOn = desktop.start({ safe: startedAs.safe });
  // Safe mode shows Gel's window, so you know why the island and the wallpaper are off; so does a
  // Gel the watchdog started again when there's nothing else of Gel's to show
  const somethingOn = liveOn || desktop.islandOn() || desktop.companionOn() || desktop.glassOn();
  const showWindow = !BACKGROUND || startedAs.safe || (startedAs.recovered && !somethingOn);
  if (BACKGROUND && !showWindow && !somethingOn) { app.quit(); return; }
  if (guardian && WATCHDOG_WANTED) guardian.startWatching();
  watchGraphics();
  if (!startedAs.safe) { syncIslandShortcut(desktop.islandSettings()); syncGlassShortcut(desktop.glassSettings()); }
  if (showWindow) createWindow();
  setupUpdates();
  roblox.startWatching();
  youtube.refresh();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  if (ISLAND_CHECK) islandCheck();
  if (GLASS_CHECK) glassCheck().catch(err => { quitNote(`glass failed ${err.message}`); app.quit(); });
  if (STRESS_CHECK) stressCheck();
  if (QUIT_CHECK) {
    quitNote(`started, animated wallpaper saved: ${liveOn}`);
    setTimeout(() => {
      quitNote(`wallpaper ${JSON.stringify(desktop.liveState())}`);
      const iw = BrowserWindow.getAllWindows().find(w => w.getTitle() === 'Gel island');
      quitNote(`island ${JSON.stringify({
        state: desktop.islandState(),
        taskbar: desktop.taskbarOn(),
        primary: screen.getPrimaryDisplay().bounds,
        window: iw ? { visible: iw.isVisible(), onTop: iw.isAlwaysOnTop(), focused: iw.isFocused() } : null,
      })}`);
      quitNote('quitting');
      app.quit();
      let beat = 0;
      setInterval(() => quitNote(`still running: ${++beat} windows ${BrowserWindow.getAllWindows().length}`), 2000);
    }, 12000);
  }
});

// The island check: once the island shows, note where it is, everything its page hears from the
// mouse, and where its buttons are once it has opened. Gel quits by itself after a minute.
function islandCheck() {
  const islandWin = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.getTitle() === 'Gel island');
  const js = code => { const w = islandWin(); return w ? w.webContents.executeJavaScript(code).catch(err => `error ${err.message}`) : Promise.resolve(null); };
  let shown = false;
  let lastView = '';
  setInterval(async () => {
    const st = desktop.islandState();
    if (!shown && st && st.shown) {
      shown = true;
      quitNote(`island shown ${JSON.stringify(st)}`);
      await js(`window.__ev = []; ['mouseenter', 'mouseleave', 'mousemove', 'mousedown', 'mouseup', 'click'].forEach(t => document.addEventListener(t, e => { const el = e.target; const what = (el.closest && el.closest('[data-act]') && el.closest('[data-act]').dataset.act) || el.id || el.className || el.tagName; const last = window.__ev[window.__ev.length - 1]; const item = t + ':' + (typeof what === 'string' ? what : 'svg'); if (t !== 'mousemove' || last !== item) window.__ev.push(item); }, true)); 'listening'`);
    }
    if (shown) {
      const ev = await js('JSON.stringify((window.__ev || []).splice(0))');
      if (ev && ev !== '[]') quitNote(`page ${ev}`);
      const view = await js(`document.getElementById('stage').className + ' | ' + JSON.stringify(Object.fromEntries(['previous', 'toggle', 'next'].map(a => { const r = document.querySelector('.face-open [data-act=' + a + ']').getBoundingClientRect(); return [a, [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]]; })))`);
      if (view !== lastView) { lastView = view; quitNote(`view ${view}`); }
    }
  }, 500);
  setTimeout(() => app.quit(), 60000);
}

// The stress check: every 200 ms what the main screen's island shows (its stage and where its
// apps are), and every 5 s the longest Gel's main process went without answering, its memory and
// how its helpers are doing. Gel quits by itself after 15 minutes.
function stressCheck() {
  const islandWin = () => {
    const st = desktop.islandState();
    return BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.getTitle() === 'Gel island' && st && st.bounds && w.getBounds().x === st.bounds.x && w.getBounds().y === st.bounds.y);
  };
  let maxLag = 0;
  let last = Date.now();
  setInterval(() => { const now = Date.now(); maxLag = Math.max(maxLag, now - last - 100); last = now; }, 100);
  let lastView = '';
  setInterval(async () => {
    const w = islandWin();
    if (!w) return;
    const view = await w.webContents.executeJavaScript(`JSON.stringify({ cls: document.getElementById('stage').className, tiles: [...document.querySelectorAll('.tiles .tile')].map(t => { const r = t.getBoundingClientRect(); return [t.dataset.name || '', t.classList.contains('running'), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }) })`).catch(err => `error ${err.message}`);
    if (view !== lastView) { lastView = view; quitNote(`view ${view}`); }
  }, 200);
  setInterval(() => {
    let mem = 0;
    try { mem = Math.round(app.getAppMetrics().reduce((a, m) => a + m.memory.workingSetSize, 0) / 1024); } catch (_) { /* unknown */ }
    const h = desktop.health();
    quitNote(`beat ${JSON.stringify({ lag: maxLag, state: desktop.islandState(), mem, helpers: h.helpers, news: h.news, islands: h.islands })}`);
    maxLag = 0;
  }, 5000);
  setTimeout(() => app.quit(), 15 * 60 * 1000);
}

// For measuring Gel on the build machine (test/windows/resource-check.js): every 10 s, which of
// Gel's processes is which window, and the helpers' process ids
if (process.env.GEL_METRICS_OUT) {
  setInterval(async () => {
    try {
      const wins = await Promise.all(BrowserWindow.getAllWindows().filter(w => !w.isDestroyed()).map(async w => ({
        pid: w.webContents.getOSProcessId(), title: w.getTitle(), url: w.webContents.getURL().split('/').slice(-2).join('/').split('#')[0], visible: w.isVisible(),
        // raf: how many frames the page got in one second (the browser drawing it at all, and how often)
        live: await w.webContents.executeJavaScript(`window.gelLive ? new Promise(done => {
          const base = { paused: window.gelLive.paused, scene: window.gelLive.sceneMoving, frames: window.gelLive.frames || null, seen: document.visibilityState };
          let n = 0; const t0 = performance.now();
          const tick = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(tick); else done(Object.assign(base, { raf: n })); };
          requestAnimationFrame(tick);
          setTimeout(() => done(Object.assign(base, { raf: n, rafCut: true })), 1600);
        }) : null`).catch(() => null),
      })));
      const h = desktop.health();
      const line = JSON.stringify({ t: Date.now(), wins, helpers: h.helpers, metrics: app.getAppMetrics().map(m => ({ pid: m.pid, type: m.type, cpu: m.cpu.percentCPUUsage, ws: m.memory.workingSetSize, priv: m.memory.privateBytes })) });
      fs.appendFileSync(process.env.GEL_METRICS_OUT, `${line}\n`);
    } catch (_) { /* measuring only */ }
  }, 10000).unref();
}

// Closing Gel's window keeps it running only while the animated wallpaper, the island or Yui is on (see the jelly by the clock).
app.on('window-all-closed', () => { if (!IS_MAC && !SELFTEST && !desktop.keepsRunning()) app.quit(); });

// Quitting ("Quit Gel", "Restart and update"):
// 1. The animated wallpaper's windows go first, on purpose, so they're never put back and never
//    hold the quit up (Windows gives them no close button once they're part of the desktop).
// 2. Gel's clean-up (the helper, the jelly by the clock) runs, then Gel exits outright. Asking to
//    quit a second time from here is lost: Electron is still finishing the step it paused, and
//    ignores it, which left Gel running with no windows and blocked updates.
// 3. Whatever happens, Gel is gone within 10 seconds: a Gel that never closes stops updates from
//    replacing it and every Gel you open from starting.
let desktopCleaned = false;
let quitWatchdog = null;
app.on('before-quit', () => {
  quitNote('before-quit');
  if (pulse) pulse.stop(); // nothing to mend any more
  if (guardian) { try { guardian.cleanQuit(); } catch (_) { /* quitting anyway */ } }
  desktop.beforeQuit();
  if (!quitWatchdog) quitWatchdog = setTimeout(() => { quitNote('forced'); app.exit(0); }, 10000);
});
app.on('quit', () => quitNote('quit'));
app.on('will-quit', e => {
  quitNote('will-quit');
  try { globalShortcut.unregisterAll(); } catch (_) { /* quitting anyway */ }
  if (desktopCleaned || !desktop.needsCleanup()) return;
  e.preventDefault();
  desktopCleaned = true;
  const done = () => setTimeout(() => app.exit(0), 0);
  Promise.race([desktop.shutdown(), new Promise(r => setTimeout(r, 3000))]).then(done, done);
});
