// Files from your phone, with nothing to install on it: Gel shows a QR code, the phone opens a page
// from this PC over your own Wi-Fi and sends files to it. They go in Downloads.
//
// It's only there while you want it: it starts when you press Share and stops 10 minutes after the
// last file (or when you press Stop). The address has a long random part, so nobody else on the
// Wi-Fi can find it; without it every request gets the same "not found". Files are never opened by
// Gel, never replace another file, and are marked as coming from elsewhere, as a browser would.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream');

const QUIET_MS = 10 * 60 * 1000;
const BIGGEST = 4 * 1024 * 1024 * 1024;
const VIRTUAL = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|tailscale|zerotier|hamachi|loopback|vpn|tun|tap/i;

// This PC's address on your Wi-Fi or cable
function localAddress(nets = os.networkInterfaces()) {
  const all = [];
  for (const [name, list] of Object.entries(nets || {})) {
    for (const a of list || []) {
      if (a.internal || (a.family !== 'IPv4' && a.family !== 4) || /^169\.254\./.test(a.address)) continue;
      const home = /^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 2 : 9;
      all.push({ address: a.address, rank: home + (VIRTUAL.test(name) ? 20 : 0) });
    }
  }
  all.sort((a, b) => a.rank - b.rank);
  return all.length && all[0].rank !== 9 && all[0].rank !== 29 ? all[0].address : null;
}
// A name Windows takes, with nothing in it that could point anywhere else
function safeName(name) {
  let n = String(name || '').replace(/^.*[\\/]/, '').replace(/[<>:"|?*\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/[. ]+$/, '').trim();
  if (!n || /^\.+$/.test(n)) n = 'File';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n}`;
  if (n.length > 150) { const e = path.extname(n).slice(0, 12); n = n.slice(0, 150 - e.length) + e; }
  return n;
}
function freeName(dir, name, exists = fs.existsSync) {
  const e = path.extname(name), stem = name.slice(0, name.length - e.length);
  let file = path.join(dir, name);
  for (let i = 2; exists(file) || exists(`${file}.gelpart`); i++) file = path.join(dir, `${stem} (${i})${e}`);
  return file;
}
function deviceOf(ua) {
  const u = String(ua || '');
  const device = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows PC' : 'Phone';
  return { device, via: 'Browser' };
}

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Send to your PC</title>
<style>:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;font:17px/1.4 -apple-system,system-ui,'Segoe UI',sans-serif;color:#10203f;background:linear-gradient(160deg,#e3ebfb,#b9d2f5)}main{width:min(420px,100%);text-align:center}h1{font-size:34px;letter-spacing:-.03em;margin:0 0 6px}p{margin:0 0 22px;opacity:.75}label{display:block;padding:20px;border-radius:24px;background:#2f6bff;color:#fff;font-weight:650;font-size:19px}label:focus-within{outline:3px solid #10203f;outline-offset:3px}input{position:absolute;opacity:0;width:1px;height:1px}ul{list-style:none;padding:0;margin:20px 0 0;text-align:left}li{background:#ffffffb8;border-radius:16px;padding:12px 16px;margin-top:8px;overflow:hidden}li b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}progress{width:100%;accent-color:#2f6bff}@media(prefers-color-scheme:dark){body{color:#eef3ff;background:linear-gradient(160deg,#101a30,#1c3766)}li{background:#ffffff1c}}</style>
<main><h1>Send to your PC</h1><p>Files go straight over your Wi-Fi into Downloads.</p><label>Choose photos or files<input type="file" multiple id="f"></label><ul id="l" aria-live="polite"></ul></main>
<script>const f=document.getElementById('f'),l=document.getElementById('l');let q=Promise.resolve();
f.onchange=()=>{for(const x of f.files){const li=document.createElement('li'),b=document.createElement('b'),s=document.createElement('span'),p=document.createElement('progress');b.textContent=x.name;s.textContent='Waiting';p.max=1;p.value=0;li.append(b,p,s);l.prepend(li);q=q.then(()=>new Promise(d=>{const r=new XMLHttpRequest();r.open('POST','up?name='+encodeURIComponent(x.name));r.setRequestHeader('Content-Type','application/octet-stream');s.textContent='Sending';r.upload.onprogress=e=>{if(e.lengthComputable)p.value=e.loaded/e.total};r.onload=()=>{p.remove();s.textContent=r.status===200?'Sent':(r.responseText||"That didn't work");d()};r.onerror=()=>{p.remove();s.textContent="Your PC didn't answer. Open Share on it again.";d()};r.send(x)}))}f.value=''}</script></html>`;

function createShare({ dir, onFile = () => {}, onState = () => {}, log = () => {}, address = localAddress, setTimer = setTimeout, clearTimer = clearTimeout, win = process.platform === 'win32', biggest = BIGGEST }) {
  let server = null, token = '', url = '', quiet = null, busy = 0, starting = null;
  const state = () => ({ on: !!server && !!url, url });
  function settle() {
    if (quiet) clearTimer(quiet);
    quiet = server ? setTimer(() => { quiet = null; if (busy) settle(); else { log('share: nothing for 10 minutes, so it stopped'); stop(); } }, QUIET_MS) : null;
  }
  const same = t => { const a = Buffer.from(String(t)), b = Buffer.from(token); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  function answer(res, code, text, type = 'text/plain; charset=utf-8') {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
    res.end(text);
  }
  function handle(req, res) {
    let u;
    try { u = new URL(req.url, 'http://pc'); } catch (_) { return answer(res, 404, 'Not found'); }
    const [, t, what, more] = u.pathname.split('/');
    if (!t || !same(t) || more !== undefined) return answer(res, 404, 'Not found');
    if (req.method === 'GET' && what === '') return answer(res, 200, PAGE, 'text/html; charset=utf-8');
    if (req.method !== 'POST' || what !== 'up') return answer(res, 404, 'Not found');
    // A page on another site can't post here even if it had the address
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return answer(res, 403, 'Not from here');
    if (Number(req.headers['content-length']) > biggest) { answer(res, 413, 'That file is too big (4 GB at most).'); req.destroy(); return undefined; }
    receive(req, res, u.searchParams.get('name'));
    return undefined;
  }
  function receive(req, res, name) {
    busy++;
    settle();
    let file, part, size = 0;
    const done = err => {
      busy--;
      settle();
      if (!err) {
        try {
          fs.renameSync(part, file);
          if (win) { try { fs.writeFileSync(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n'); } catch (_) { /* a drive that can't keep the mark */ } }
        } catch (e) { err = e; }
      }
      if (err) {
        log(`share: a file didn't arrive: ${err.message}`);
        try { fs.unlinkSync(part); } catch (_) { /* nothing written */ }
        if (!res.headersSent && !res.destroyed) answer(res, err.code === 'TOO_BIG' ? 413 : 500, err.code === 'TOO_BIG' ? 'That file is too big (4 GB at most).' : "Your PC couldn't save it.");
        return;
      }
      answer(res, 200, 'ok');
      onFile(Object.assign({ file, name: path.basename(file), size }, deviceOf(req.headers['user-agent'])));
    };
    try {
      fs.mkdirSync(dir(), { recursive: true });
      file = freeName(dir(), safeName(name));
      part = `${file}.gelpart`;
      const out = fs.createWriteStream(part, { flags: 'wx' });
      req.on('data', c => { size += c.length; if (size > biggest) req.destroy(Object.assign(new Error('too big'), { code: 'TOO_BIG' })); });
      pipeline(req, out, done);
    } catch (err) { done(err); }
  }
  function start() {
    if (server && url) { settle(); return Promise.resolve(state()); }
    if (starting) return starting;
    const ip = address();
    if (!ip) return Promise.resolve({ on: false, url: '', problem: "This PC isn't on a Wi-Fi or home network right now." });
    token = crypto.randomBytes(16).toString('hex');
    const s = http.createServer(handle);
    s.requestTimeout = 0; // a big video over slow Wi-Fi takes as long as it takes
    starting = new Promise(resolve => {
      s.once('error', err => { log(`share: ${err.message}`); if (server === s) server = null; resolve({ on: false, url: '', problem: `Windows wouldn't let Gel share: ${err.message}` }); });
      s.listen(0, ip, () => { server = s; url = `http://${ip}:${s.address().port}/${token}/`; settle(); onState(state()); resolve(state()); });
    }).finally(() => { starting = null; });
    return starting;
  }
  function stop() {
    const s = server;
    server = null; url = ''; token = '';
    if (quiet) { clearTimer(quiet); quiet = null; }
    if (s) { s.close(); if (s.closeAllConnections) s.closeAllConnections(); onState(state()); }
  }
  return { start, stop, state };
}
module.exports = { createShare, localAddress, safeName, freeName, deviceOf };
