// Hands out Gel's downloads and updates from the gel_app folder on the NAS. It only ever reads.
//
//   /gel/releases.json     the versions that are out, newest first (written last by "Build Gel")
//   /gel/downloads         their installers
//   /gel/site              the website: index.html, and its videos and pictures in media
//
//   /                      the website (a plain page with a download button if it isn't there)
//   /media/<name>          its videos, pictures and fonts
//   /beta.yml              the newest version, for people who get updates early
//   /latest.yml            for everyone else: the newest version that has been out for a day
//   /Gel-Setup.exe         the same version as latest.yml
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const DAY = 24 * 60 * 60 * 1000;

function releases(home) {
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(home, 'releases.json'), 'utf8')).versions; } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter((v) => v && /^\d{1,3}\.\d{1,3}\.\d{1,6}$/.test(v.version) && v.file === `Gel-Setup-${v.version}.exe`
    && /^[A-Za-z0-9+/]{86}==$/.test(v.sha512) && Number.isSafeInteger(v.size) && Number.isFinite(Date.parse(v.at)));
}
// A version waits a day before everyone gets it, unless nothing older is there to give out.
const forEveryone = (list, now) => list.find((v) => v.everyone === true || now - Date.parse(v.at) >= DAY) || list[list.length - 1];

const yml = (v) => `version: ${v.version}
files:
  - url: ${v.file}
    sha512: ${v.sha512}
    size: ${v.size}
path: ${v.file}
sha512: ${v.sha512}
releaseDate: '${new Date(v.at).toISOString()}'
`;

const plainPage = (v) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gel</title>
<style>
:root{color-scheme:dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101218;color:#f2f4f8;font:17px/1.5 "Segoe UI",system-ui,sans-serif}
main{max-width:30rem;padding:2rem}
h1{font-size:3rem;margin:0 0 .5rem;letter-spacing:-.03em}
p{color:#b8bfcc;margin:.75rem 0}
a{display:inline-block;margin:1rem 0;padding:.8rem 1.4rem;border-radius:12px;background:#f2f4f8;color:#101218;text-decoration:none;font-weight:600}
a:hover{background:#fff}a:focus-visible{outline:3px solid #7fb0ff;outline-offset:3px}
</style>
<main><h1>Gel</h1><p>Themes for Spotify, Roblox, YouTube and your Windows desktop.</p>
${v ? `<a href="/Gel-Setup.exe">Download for Windows</a><p>Version ${v.version}, ${Math.round(v.size / 1e6)} MB. After that, Gel updates itself.</p>
<p>Windows may say "Windows protected your PC", because Gel isn't code-signed. Choose More info, then Run anyway.</p>` : '<p>There is nothing to download yet.</p>'}
</main></html>`;

// The website, with the version that's out filled in
function page(home, v) {
  let html;
  try { html = fs.readFileSync(path.join(home, 'site', 'index.html'), 'utf8'); } catch { return plainPage(v); }
  if (!v) return html.replace(/<!--gel:download-->[\s\S]*?<!--\/gel:download-->/g, '<p>There is nothing to download yet.</p>');
  return html.replaceAll('{{version}}', v.version).replaceAll('{{size}}', String(Math.round(v.size / 1e6)));
}
const TYPES = { mp4: 'video/mp4', webp: 'image/webp', png: 'image/png', woff2: 'font/woff2' };

function sendFile(req, res, file, size, type = 'application/octet-stream', cache = 'public, max-age=31536000, immutable') {
  const head = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': cache, 'x-content-type-options': 'nosniff' };
  let from = 0;
  let to = size - 1;
  let code = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(Number(m[2]), to); } else from = Math.max(0, size - Number(m[2]));
    if (from > to) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
    code = 206;
    head['content-range'] = `bytes ${from}-${to}/${size}`;
  }
  head['content-length'] = to - from + 1;
  if (req.method === 'HEAD') { res.writeHead(code, head); return res.end(); }
  const s = fs.createReadStream(file, { start: from, end: to });
  s.once('open', () => res.writeHead(code, head));
  s.once('error', () => { if (res.headersSent) res.destroy(); else { res.writeHead(404); res.end(); } });
  res.once('close', () => s.destroy());
  s.pipe(res);
}

function serve({ home, now = Date.now }) {
  return http.createServer((req, res) => {
    const text = (code, type, words, more) => {
      res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...more });
      res.end(req.method === 'HEAD' ? undefined : words);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'text/plain', 'Not allowed');
    const name = req.url.split('?')[0].slice(1);
    const list = releases(home);
    const main = forEveryone(list, now());
    if (name === '') return text(200, 'text/html', page(home, main));
    const media = /^media\/([a-z0-9-]+\.(mp4|webp|png|woff2))$/.exec(name);
    if (media) {
      const file = path.join(home, 'site', 'media', media[1]);
      let size;
      try { size = fs.statSync(file).size; } catch { return text(404, 'text/plain', 'Not found'); }
      return sendFile(req, res, file, size, TYPES[media[2]], 'public, max-age=3600');
    }
    if (name === 'health') return text(200, 'application/json', JSON.stringify({ ok: true, newest: list[0]?.version || null, everyone: main?.version || null }));
    if (name === 'beta.yml' && main) return text(200, 'text/yaml', yml(list[0]));
    if (name === 'latest.yml' && main) return text(200, 'text/yaml', yml(main));
    if (name === 'Gel-Setup.exe' && main) return text(302, 'text/plain', '', { location: `/${main.file}` });
    const v = list.find((x) => x.file === name);
    if (v) return sendFile(req, res, path.join(home, 'downloads', v.file), v.size);
    return text(404, 'text/plain', 'Not found');
  });
}

module.exports = { serve, forEveryone, yml, releases };
if (require.main === module) {
  const server = serve({ home: process.env.GEL_HOME || '/gel' });
  server.listen(Number(process.env.PORT) || 8080, () => console.log('Gel is ready to download.'));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(); server.closeAllConnections(); });
}
