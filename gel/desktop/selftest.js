// A self-check for Gel's build on Windows: opens the animated wallpaper behind the desktop icons,
// checks it is really there and drawing, then takes it down. Run with --gel-desktop-selftest.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return buf => { let c = 0xffffffff; for (const b of buf) c = t[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
})();

// A small solid-colour PNG, made without any image library
function solidPng(w, h, [r, g, b]) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(CRC(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Reads screen pixels the way you'd see them, to prove the wallpaper is really showing
function samplePixels(points) {
  const { execFileSync } = require('child_process');
  const list = points.map(p => `@(${Math.round(p.x)},${Math.round(p.y)})`).join(',');
  const script = `Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap 1,1; $g = [System.Drawing.Graphics]::FromImage($b); ` +
    `foreach ($p in @(${list})) { $g.CopyFromScreen($p[0], $p[1], 0, 0, (New-Object System.Drawing.Size 1,1)); $c = $b.GetPixel(0,0); "$($c.R),$($c.G),$($c.B)" }`;
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 })
      .trim().split(/\r?\n/).map(l => l.split(',').map(Number));
  } catch (err) {
    return [`error: ${err.message.split('\n')[0]}`];
  }
}
const pinkish = px => Array.isArray(px) && px[0] > 200 && px[2] > 110 && px[0] - px[1] > 40;

async function selftest({ app, BrowserWindow, screen, appDir }) {
  const out = process.env.GEL_SELFTEST_OUT || path.join(os.tmpdir(), 'gel-selftest.json');
  const result = { ok: false, log: [], runs: [] };
  const { createHelper } = require('./helper');
  const { createLive } = require('./live');
  const helper = createHelper({ dataDir: app.getPath('userData'), log: l => result.log.push(l) });
  try {
    result.mode = await helper.call('desktop-mode');
    const img = path.join(os.tmpdir(), 'gel-selftest.png');
    fs.writeFileSync(img, solidPng(160, 90, [255, 95, 162]));
    const d = screen.getPrimaryDisplay();
    const r = screen.dipToScreenRect ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
    const points = [[0.5, 0.5], [0.3, 0.45], [0.62, 0.7]].map(([fx, fy]) => ({ x: r.x + r.width * fx, y: r.y + r.height * fy }));
    result.before = samplePixels(points);
    const ways = result.mode === 'raised' ? ['', 'progman'] : [''];
    for (const how of ways) {
      const run = { how: how || 'auto', attached: [], pages: [] };
      const live = createLive({ BrowserWindow, screen, helper, appDir, attachHow: how, log: l => result.log.push(l) });
      const st = await live.start({
        image: img, effect: 'none', colors: ['FFFFFF'], glow: ['FF5FA2', 'FF5FA2', 'FF5FA2'], amount: 0.5, speed: 1,
        drift: true, clock: true, clockInk: 'FFFFFF', clockGlow: 'FF5FA2', bg: 'FF5FA2', pauseCovered: true,
      });
      run.live = st;
      await new Promise(res => setTimeout(res, 3500));
      for (const w of BrowserWindow.getAllWindows()) {
        const buf = w.getNativeWindowHandle();
        run.attached.push(await helper.call('is-attached', { hwnd: Number(buf.readBigUInt64LE(0)) }));
        run.pages.push(await w.webContents.executeJavaScript(
          '({ picture: document.getElementById("pic").classList.contains("ready"), animations: document.getAnimations().length, clock: document.getElementById("time").textContent, visible: document.visibilityState })'));
      }
      run.pixels = samplePixels(points);
      run.visible = run.pixels.filter(pinkish).length >= 2;
      live.pause(true);
      await new Promise(res => setTimeout(res, 300));
      run.runningWhilePaused = await Promise.all(BrowserWindow.getAllWindows().map(w => w.webContents.executeJavaScript('document.getAnimations().filter(a => a.playState === "running").length')));
      await live.stop();
      await new Promise(res => setTimeout(res, 1200));
      run.windowsAfterStop = BrowserWindow.getAllWindows().length;
      run.pixelsAfter = samplePixels(points);
      run.ok = !!st.running && run.attached.length > 0 && run.attached.every(Boolean) && run.pages.every(p => p.picture && p.animations > 0 && p.clock)
        && run.runningWhilePaused.every(n => n === 0) && run.windowsAfterStop === 0;
      result.runs.push(run);
    }
    result.covered = await helper.call('covered');
    const first = result.runs[0];
    result.ok = first.ok && first.visible;
  } catch (err) {
    result.error = err.message;
  }
  helper.stop();
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  setTimeout(() => app.exit(result.ok ? 0 : 1), 500);
}

module.exports = { selftest, solidPng };
