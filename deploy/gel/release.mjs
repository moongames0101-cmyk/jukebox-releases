// Puts Gel's installer and update files on the "gel" release of its own Git server (Gitea).
//   node deploy/gel/release.mjs publish <dist folder> <version>   a new build, for early PCs
//   node deploy/gel/release.mjs promote [now]                     after a day, for everyone
// SERVER: the server's address. On the build PC use its address at home (http://192.168.x.x:30300):
//   Cloudflare's free plan turns away uploads over 100 MB. REPO: owner/name. TOKEN: from the workflow.
import fs from 'node:fs';
import path from 'node:path';

const { SERVER, REPO, TOKEN } = process.env, TAG = 'gel', DAY = 24 * 60 * 60 * 1000, KEEP = 4;
const TITLE = 'Gel (themes for Spotify, Roblox, YouTube and your Windows desktop)';
const NOTES = 'Download Gel-Setup.exe once. After that Gel updates itself from here.\n\nWindows may say "Windows protected your PC" because Gel isn\'t code-signed: choose More info, then Run anyway.';
if (!SERVER || !REPO || !TOKEN) throw new Error('SERVER, REPO and TOKEN are needed.');
const base = SERVER.replace(/\/+$/, '');

async function api(method, where, body, ok404 = false) {
  const form = body instanceof FormData;
  const r = await fetch(`${base}/api/v1/repos/${REPO}/${where}`, { method, headers: Object.assign({ Authorization: `token ${TOKEN}` }, body && !form ? { 'Content-Type': 'application/json' } : {}), body: form ? body : body && JSON.stringify(body) });
  if (r.status === 404 && ok404) return null;
  if (!r.ok) throw new Error(`${method} ${where}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}
const release = () => api('GET', `releases/tags/${TAG}`, null, true);
async function put(rel, name, data) {
  // The new file goes up under a waiting name, then the old one goes and it takes its place: a
  // failed upload leaves the old file where it was
  const f = new FormData();
  f.append('attachment', data instanceof Blob ? data : new Blob([data]), name);
  const up = await api('POST', `releases/${rel.id}/assets?name=${encodeURIComponent(`${name}.new`)}`, f);
  for (const a of (await release()).assets) if (a.name === name) await api('DELETE', `releases/${rel.id}/assets/${a.id}`);
  await api('PATCH', `releases/${rel.id}/assets/${up.id}`, { name });
  console.log(`put ${name}`);
}
async function get(rel, name) {
  const a = rel.assets.find(x => x.name === name);
  if (!a) return null;
  const r = await fetch(`${base}/${REPO}/releases/download/${TAG}/${encodeURIComponent(name)}`, { headers: { Authorization: `token ${TOKEN}` } });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.blob();
}
const field = (yml, k) => (new RegExp(`^${k}: '?([^'\\r\\n]+)'?`, 'm').exec(yml) || [])[1] || '';

async function publish(dist, version) {
  const exe = `Gel-Setup-${version}.exe`, yml = fs.readFileSync(path.join(dist, 'beta.yml'), 'utf8');
  if (field(yml, 'version') !== version || field(yml, 'path') !== exe) throw new Error("beta.yml isn't about this version.");
  let rel = await release();
  if (!rel) rel = await api('POST', 'releases', { tag_name: TAG, name: TITLE, body: NOTES, prerelease: true });
  // The installer first, then beta.yml, so no Gel sees a version before its file is there
  const file = await fs.openAsBlob(path.join(dist, exe));
  await put(rel, exe, file);
  await put(rel, 'beta.yml', yml);
  // The very first build is for everyone: there's nothing older to keep people on
  if (!rel.assets.some(a => a.name === 'latest.yml')) await promote(true);
}
async function promote(now) {
  const rel = await release();
  const beta = rel && await get(rel, 'beta.yml');
  if (!beta) { console.log('No early update yet.'); return; }
  const yml = await beta.text(), version = field(yml, 'version'), exe = field(yml, 'path');
  const latest = await get(rel, 'latest.yml');
  if (latest && field(await latest.text(), 'version') === version) { console.log(`Everyone already has ${version}.`); return; }
  if (rel.assets.some(a => a.name === 'hold.txt')) { console.log(`${version} is held back (hold.txt is on the release).`); return; }
  const age = Date.now() - Date.parse(field(yml, 'releaseDate'));
  if (!now && !(age >= DAY)) { console.log(`${version} has been out for ${Math.floor(age / 3600000)}h; everyone gets it after 24h.`); return; }
  const file = await get(rel, exe);
  if (!file) throw new Error(`${exe} is missing from the release.`);
  await put(rel, 'Gel-Setup.exe', file);
  await put(rel, 'latest.yml', yml);
  console.log(`Everyone now gets Gel ${version}.`);
  const num = n => n.match(/\d+/g).map(Number), old = (await release()).assets.filter(a => /^Gel-Setup-\d+\.\d+\.\d+\.exe$/.test(a.name) && a.name !== exe)
    .sort((a, b) => { const x = num(a.name), y = num(b.name); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
  for (const a of old.slice(KEEP - 1)) { await api('DELETE', `releases/${rel.id}/assets/${a.id}`); console.log(`removed ${a.name}`); }
}
const [what, a, b] = process.argv.slice(2);
if (what === 'publish') await publish(a, b); else if (what === 'promote') await promote(a === 'now' || a === 'true'); else throw new Error('publish or promote?');
