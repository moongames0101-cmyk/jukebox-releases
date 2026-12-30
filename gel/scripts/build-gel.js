// Builds a new version of Gel and puts it in the gel_app folder on the NAS. "Build Gel.bat" runs this.
//
//   node scripts/build-gel.js \\truenas\gel_app              people with early updates now, everyone in a day
//   node scripts/build-gel.js \\truenas\gel_app --everyone   everyone at once
//   node scripts/build-gel.js \\truenas\gel_app --website    only the website, no new version
//
// It's tested and built first. releases.json, which says what's newest, goes in last, so nobody is
// ever given half a version. The version number goes up by itself.
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const KEEP = 5;
const FIRST = '1.4.0'; // GitHub's were 1.3.x
const sum = (file, how = 'sha256', as = 'hex') => crypto.createHash(how).update(fs.readFileSync(file)).digest(as);

function nextVersion(list) {
  const top = list.map((v) => v.version.split('.').map(Number)).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
  return top ? `${top[0]}.${top[1]}.${top[2] + 1}` : FIRST;
}
// Copies under another name, checks it, then renames.
function copyIn(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const part = `${to}.part`;
  fs.copyFileSync(from, part);
  if (sum(part) !== sum(from)) throw new Error(`${path.basename(to)} didn't copy properly. Try again.`);
  fs.renameSync(part, to);
}
function readList(home) {
  const file = path.join(home, 'releases.json');
  if (!fs.existsSync(file)) return [];
  const { versions } = JSON.parse(fs.readFileSync(file, 'utf8')); // if it can't be read, stop: guessing could undo versions
  if (!Array.isArray(versions)) throw new Error('releases.json on the NAS is damaged. Nothing was changed.');
  return versions;
}

// The code itself, so it's on the NAS too. Never downloads or built files.
const LEAVE = /(^|\/)(node_modules|dist|vendor|\.git)(\/|$)|\.part$|(^|\/)\.env/i;
function filesIn(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    const name = path.relative(base, full).split(path.sep).join('/');
    if (LEAVE.test(name)) return [];
    return e.isDirectory() ? filesIn(full, base) : e.isFile() ? [name] : [];
  });
}

// The website (gel/site). Its page goes in after its videos and pictures, so it never asks for one that isn't there.
function publishSite({ home, site }) {
  const files = filesIn(site).filter((f) => f !== 'index.html');
  for (const f of [...files, 'index.html']) copyIn(path.join(site, f), path.join(home, 'site', f));
}

function publish({ home, version, setup, serveJs, code, site, everyone = false, at = new Date() }) {
  const list = readList(home);
  if (list.some((v) => v.version === version)) throw new Error(`${version} is already out.`);
  const file = `Gel-Setup-${version}.exe`;
  copyIn(setup, path.join(home, 'downloads', file));
  if (code) for (const f of filesIn(code).filter((n) => !n.startsWith('site/media/'))) copyIn(path.join(code, f), path.join(home, 'code', version, f));
  if (site) publishSite({ home, site });
  copyIn(serveJs, path.join(home, 'serve.js'));
  const mine = { version, file, size: fs.statSync(setup).size, sha512: sum(setup, 'sha512', 'base64'), at: at.toISOString(), ...(everyone && { everyone: true }) };
  const all = [mine, ...list];
  // The version everyone has must never be dropped, however many are built in one day.
  const out = all.findIndex((v) => v.everyone || at - Date.parse(v.at) >= 24 * 60 * 60 * 1000);
  const versions = all.slice(0, out < 0 ? all.length : Math.max(KEEP, out + 1));
  const to = path.join(home, 'releases.json');
  fs.writeFileSync(`${to}.part`, JSON.stringify({ versions }, null, 1));
  fs.renameSync(`${to}.part`, to);
  for (const v of all.slice(versions.length)) fs.rmSync(path.join(home, 'downloads', v.file), { force: true });
}

// Gel carries Spicetify and TranslucentTB, unchanged from their makers' newest releases, with their licences.
const BUNDLES = [
  { name: 'spicetify', repo: 'spicetify/cli', zip: /^spicetify-.*-windows-x64\.zip$/, exe: 'spicetify.exe' },
  { name: 'translucenttb', repo: 'TranslucentTB/TranslucentTB', zip: /^TranslucentTB-portable-x64\.zip$/, exe: 'TranslucentTB.exe' },
];
async function get(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'build-script' } });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}. Try again later.`);
  return r;
}
async function bundle() {
  const vendor = path.join(root, 'vendor');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-build-'));
  const info = {};
  try {
    fs.rmSync(vendor, { recursive: true, force: true });
    for (const b of BUNDLES) {
      const rel = await (await get(`https://api.github.com/repos/${b.repo}/releases/latest`)).json();
      const asset = rel.assets.find((a) => b.zip.test(a.name));
      if (!asset) throw new Error(`${b.name} ${rel.tag_name} has no Windows download.`);
      const zip = path.join(tmp, `${b.name}.zip`);
      fs.writeFileSync(zip, Buffer.from(await (await get(asset.browser_download_url)).arrayBuffer()));
      if (!/^sha256:/.test(asset.digest || '') || asset.digest !== `sha256:${sum(zip)}`) throw new Error(`${asset.name} doesn't match its maker's checksum, so it wasn't used.`);
      const out = path.join(tmp, b.name);
      const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'Expand-Archive -LiteralPath $env:GEL_ZIP -DestinationPath $env:GEL_OUT -Force'], { stdio: 'inherit', env: { ...process.env, GEL_ZIP: zip, GEL_OUT: out } });
      if (r.status !== 0) throw new Error(`${asset.name} didn't unpack.`);
      const exe = filesIn(out).find((f) => path.posix.basename(f).toLowerCase() === b.exe.toLowerCase());
      if (!exe) throw new Error(`${b.exe} is missing from ${asset.name}.`);
      const dest = path.join(vendor, b.name);
      fs.cpSync(path.dirname(path.join(out, exe)), dest, { recursive: true });
      const lic = await (await get(`https://api.github.com/repos/${b.repo}/license`)).json();
      fs.writeFileSync(path.join(dest, 'LICENSE.txt'), Buffer.from(lic.content, 'base64'));
      info[b.name] = { version: b.name === 'spicetify' ? rel.tag_name.replace(/^v/, '') : rel.tag_name, licence: lic.license.spdx_id, source: rel.html_url };
    }
    fs.writeFileSync(path.join(vendor, 'vendor.json'), JSON.stringify(info, null, 2));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function main() {
  const args = process.argv.slice(2);
  const home = args.find((a) => !a.startsWith('--'));
  if (!home || !fs.existsSync(home)) throw new Error("The Gel folder on the NAS isn't there. Is the NAS on?");
  const site = path.join(root, 'site');
  const serveJs = path.join(root, 'scripts', 'serve.js');
  if (args.includes('--website')) {
    publishSite({ home, site });
    copyIn(serveJs, path.join(home, 'serve.js'));
    console.log('\nDone. The website is updated.');
    return;
  }
  const version = nextVersion(readList(home));
  const step = (words, cmd) => {
    console.log(`\n=== ${words} ===`);
    if (spawnSync(cmd, { cwd: root, stdio: 'inherit', shell: true }).status !== 0) throw new Error(`Stopped at: ${words}. Nothing was changed on the NAS.`);
  };
  step('Getting the building tools', 'npm ci');
  step('Testing Gel', 'npm test');
  console.log('\n=== Getting Spicetify and TranslucentTB ===');
  await bundle();
  fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
  step(`Building Gel ${version}`, `npx electron-builder --win nsis --x64 --publish never -c.extraMetadata.version=${version}`);
  const setup = path.join(root, 'dist', 'Gel-Setup.exe');
  const yml = fs.readFileSync(path.join(root, 'dist', 'latest.yml'), 'utf8');
  if (!yml.includes(`version: ${version}`) || !yml.includes(sum(setup, 'sha512', 'base64'))) throw new Error("The installer isn't the one that was just built. Build again.");
  console.log(`\n=== Putting ${version} on the NAS ===`);
  publish({ home, version, setup, code: root, serveJs, site, everyone: args.includes('--everyone') });
  console.log(`\nDone. Gel ${version} is out.`);
}

module.exports = { nextVersion, publish, publishSite, readList };
if (require.main === module) main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
