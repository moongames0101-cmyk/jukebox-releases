// Test only: what Electron itself does when its graphics process stops, in a window with nothing of Gel's
const { app, BrowserWindow, screen } = require('electron');
const how = process.env.PROBE_HOW || 'kill', look = process.env.PROBE_LOOK || 'plain', cure = process.env.PROBE_CURE || '';
const t0 = Date.now(), say = t => console.log(`[${how} ${look} ${cure}] ${((Date.now() - t0) / 1000).toFixed(1)}s ${t}`);
for (const s of (process.env.PROBE_SWITCHES || '').split(' ').filter(Boolean)) { const [k, v] = s.split('='); if (v) app.commandLine.appendSwitch(k, v); else app.commandLine.appendSwitch(k); }
app.on('child-process-gone', (_e, d) => say(`gone: ${JSON.stringify(d)}`));
const PAGE = 'data:text/html,' + encodeURIComponent('<canvas id=c width=200 height=200></canvas><script>let n=0;const x=c.getContext("2d");const f=()=>{n++;x.fillRect(n%200,0,2,200);requestAnimationFrame(f)};requestAnimationFrame(f)</script>');
const open = () => { const w = new BrowserWindow(look === 'plain' ? { width: 400, height: 300, webPreferences: { backgroundThrottling: false } } : { width: 400, height: 300, frame: false, transparent: true, focusable: false, type: 'toolbar', alwaysOnTop: true, skipTaskbar: true, webPreferences: { backgroundThrottling: false } }); w.loadURL(PAGE); return w; };
const gpu = () => app.getAppMetrics().find(m => m.type === 'GPU');
const ask = (w, c) => Promise.race([w.webContents.executeJavaScript(c).catch(e => `error ${e.message}`), new Promise(r => setTimeout(() => r('no answer'), 1500))]);
app.whenReady().then(async () => {
  const w = open(); let w2 = null; const wait = ms => new Promise(r => setTimeout(r, ms)); await wait(4000);
  const state = async n => { const a = await ask(w, 'n'); await wait(1000); const b = await ask(w, 'n'); say(`${n}: gpu ${gpu() ? gpu().pid : 'none'}, frames a second ${typeof a === 'number' && typeof b === 'number' ? b - a : `${a}/${b}`}${w2 ? `, new window ${await ask(w2, 'n')}` : ''}, status ${app.getGPUFeatureStatus().gpu_compositing}`); };
  await state('before');
  const times = how === 'kill3' ? 3 : 1;
  for (let i = 0; i < times; i++) {
    if (how.startsWith('kill')) { const g = gpu(); if (g) process.kill(g.pid); } else { const x = new BrowserWindow({ show: false }); x.loadURL(how === 'crash' ? 'chrome://gpucrash' : 'chrome://gpuhang').catch(() => {}); setTimeout(() => { try { x.destroy(); } catch (_) {} }, 1500); }
    await wait(how === 'hang' ? 25000 : 3000); await state(`after ${how} ${i + 1}`);
  }
  await wait(6000); await state('later');
  say(`info: ${await Promise.race([app.getGPUInfo('basic').then(i => JSON.stringify(i.gpuDevice || i).slice(0, 120), e => e.message), new Promise(r => setTimeout(() => r('no answer'), 5000))])}`);
  await state('after asking about graphics'); w.hide(); await wait(300); w.show(); await wait(1500); await state('after hide and show');
  w.webContents.reload(); await wait(2500); await state('after a reload'); w2 = open(); await wait(2500); await state('with a new window'); await wait(12000); await state('at the end');
  app.exit(0);
});
setTimeout(() => { say('gave up'); app.exit(0); }, 110000);
