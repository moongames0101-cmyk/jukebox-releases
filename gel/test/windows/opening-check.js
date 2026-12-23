// Run with Electron: opens Gel's own page the way Gel does and watches the loading screen.
//   electron test/windows/opening-check.js
// The brush must be painting (by the worker, so it's smooth) while Gel's scripts load behind it,
// and then be gone with nothing left behind; a click must skip it.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const G = path.join(__dirname, '..', '..');
const problems = [], notes = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));

// How much of the middle of the window is lit up, and how much that has changed since the last look
let before = null;
async function look(win) {
  const { width, height } = win.getContentBounds();
  const img = await win.webContents.capturePage({ x: Math.round(width / 2 - 260), y: Math.round(height / 2 - 260), width: 520, height: 520 });
  const px = img.resize({ width: 104, height: 104 }).toBitmap();
  let lit = 0, moved = 0;
  for (let i = 0; i < px.length; i += 4) {
    const v = Math.max(px[i], px[i + 1], px[i + 2]);
    if (v > 110) lit++;
    if (before && Math.abs(v - before[i / 4]) > 24) moved++;
  }
  before = Array.from({ length: px.length / 4 }, (_, i) => Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]));
  return { lit: lit / (px.length / 4), moved: moved / (px.length / 4) };
}
async function open({ click = false, calm = false } = {}) {
  before = null;
  const win = new BrowserWindow({ width: 1340, height: 860, frame: false, backgroundColor: '#0C0A1A', webPreferences: { preload: path.join(G, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  let started = 0;
  const seen = [];
  let gone = 0, state = null;
  // Windows' animations on or off, whatever this machine has (build machines have them off)
  await win.loadURL('about:blank');
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] });
  started = Date.now();
  win.loadFile(path.join(G, 'src', 'index.html'));
  while (!gone && Date.now() - started < 15000) {
    await sleep(80);
    state = await win.webContents.executeJavaScript(`({ there: !!document.getElementById('splash'), by: window.Gel && Gel.painting ? Gel.painting.by : '', scripts: document.querySelectorAll('script[type="text/gel"]').length, cards: document.querySelectorAll('button').length, scenes: !!(window.Gel && Gel.scenes && Gel.desktop) })`).catch(() => null);
    if (!state) continue;
    if (!state.there) { gone = Date.now() - started; break; }
    if (click && state.by) win.webContents.sendInputEvent({ type: 'mouseDown', x: 600, y: 500, button: 'left', clickCount: 1 });
    const l = await look(win).catch(() => null);
    if (l) seen.push({ at: Date.now() - started, lit: Number(l.lit.toFixed(3)), moved: Number(l.moved.toFixed(3)) });
  }
  win.destroy();
  return { gone, by: state && state.by, state, seen };
}
app.whenReady().then(async () => {
  try {
    // Gel's main process isn't here, so its questions get no answers
    for (const c of ['gel:update-state', 'gel:update-prefs', 'gel:status', 'roblox:assets', 'roblox:status', 'youtube:picture-data', 'youtube:status', 'gel:health', 'desktop:state', 'desktop:displays']) ipcMain.handle(c, async () => null);
    const r = await open();
    notes.push(`painted by the ${r.by || 'nobody'}, gone after ${r.gone} ms; looks (how lit, how much moved): ${r.seen.map(s => `${s.at}: ${s.lit}/${s.moved}`).join(', ')}`);
    if (!r.gone) problems.push('the loading screen never went away');
    if (r.gone > 9000) problems.push(`it took ${r.gone} ms`);
    if (r.by !== 'worker') problems.push(`painted by the ${r.by || 'nobody'}, not by the worker`);
    if (r.seen.filter(s => s.moved > 0.01).length < 5) problems.push('the brush was hardly seen moving');
    if (Math.max(0, ...r.seen.map(s => s.lit)) < 0.2) problems.push('the finished icon was never seen');
    if (r.state && (r.state.scripts || !r.state.scenes || r.state.cards < 20)) problems.push(`Gel hadn't loaded behind it: ${JSON.stringify(r.state)}`);
    const c = await open({ click: true });
    notes.push(`with a click: gone after ${c.gone} ms`);
    if (!c.gone || c.gone > r.gone - 300) problems.push(`a click didn't skip it (${c.gone} ms, ${r.gone} ms without)`);
    const q = await open({ calm: true });
    notes.push(`with Windows' animations off: gone after ${q.gone} ms`);
    if (!q.gone || q.gone > r.gone - 300) problems.push(`with Windows' animations off it still painted (${q.gone} ms)`);
  } catch (err) { problems.push(err.stack || String(err)); }
  for (const n of notes) console.log(n);
  console.log(`::${problems.length ? 'error' : 'notice'}::${JSON.stringify({ ok: !problems.length, problems, notes })}`);
  app.exit(problems.length ? 1 : 0);
});
app.on('window-all-closed', () => { /* the next one opens in a moment */ });
