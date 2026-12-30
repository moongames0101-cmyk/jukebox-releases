const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { nextVersion, publish, publishSite } = require('../scripts/build-gel');
const { serve } = require('../scripts/serve');

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse('2027-01-01T12:00:00Z');

async function nas(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-nas-'));
  const clock = { now: T0 };
  const server = serve({ home, now: () => clock.now });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(home, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const put = (version, hours, more) => {
    const setup = path.join(home, 'built.exe');
    fs.writeFileSync(setup, `installer ${version}`);
    publish({ home, version, setup, serveJs: path.join(__dirname, '../scripts/serve.js'), at: new Date(T0 + hours * HOUR), ...more });
  };
  const at = async (name, hours) => { clock.now = T0 + hours * HOUR; return (/version: (\S+)/.exec(await (await fetch(`${url}/${name}`)).text()) || [])[1]; };
  return { home, url, put, at };
}

test('version numbers go up, starting above GitHub\'s 1.3.x', () => {
  assert.equal(nextVersion([]), '1.4.0');
  assert.equal(nextVersion([{ version: '1.4.9' }, { version: '1.4.10' }]), '1.4.11');
});

test('early people get a new version now, everyone else a day later', async (t) => {
  const { url, put, at } = await nas(t);
  assert.equal((await fetch(`${url}/latest.yml`)).status, 404);
  put('1.4.0', 0);
  assert.equal(await at('latest.yml', 1), '1.4.0', 'the first one is for everyone');
  put('1.4.1', 48);
  assert.equal(await at('beta.yml', 49), '1.4.1');
  assert.equal(await at('latest.yml', 49), '1.4.0');
  assert.equal(await at('latest.yml', 73), '1.4.1');
  put('1.4.2', 80, { everyone: true });
  assert.equal(await at('latest.yml', 80), '1.4.2');
});

test('many builds in a day never lose the version everyone has', async (t) => {
  const { home, put, at } = await nas(t);
  put('1.4.0', 0);
  for (let i = 1; i <= 8; i++) put(`1.4.${i}`, 30 + i);
  assert.equal(await at('latest.yml', 39), '1.4.0');
  assert.ok(fs.existsSync(path.join(home, 'downloads', 'Gel-Setup-1.4.0.exe')));
  put('1.4.9', 90);
  assert.ok(!fs.existsSync(path.join(home, 'downloads', 'Gel-Setup-1.4.0.exe')), 'then old ones are tidied away');
});

test('downloads match their checksum, in parts too, and nothing else can be read', async (t) => {
  const { url, put } = await nas(t);
  put('1.4.0', 0);
  const yml = await (await fetch(`${url}/latest.yml`)).text();
  const whole = Buffer.from(await (await fetch(`${url}/Gel-Setup.exe`)).arrayBuffer());
  assert.equal(whole.toString(), 'installer 1.4.0');
  assert.ok(yml.includes(crypto.createHash('sha512').update(whole).digest('base64')));
  assert.ok(yml.includes('path: Gel-Setup-1.4.0.exe'));
  const part = await fetch(`${url}/Gel-Setup-1.4.0.exe`, { headers: { range: 'bytes=10-14' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '1.4.0');
  assert.equal((await fetch(`${url}/Gel-Setup-1.4.0.exe`, { headers: { range: 'bytes=99-' } })).status, 416);
  for (const bad of ['releases.json', 'built.exe', 'downloads/Gel-Setup-1.4.0.exe', '..%2freleases.json', 'serve.js']) assert.equal((await fetch(`${url}/${bad}`)).status, 404, bad);
  assert.equal((await fetch(`${url}/`, { method: 'POST' })).status, 405);
});

test('the website shows the version that is out, and its videos can be played from any point', async (t) => {
  const { home, url, put } = await nas(t);
  const site = path.join(__dirname, '../site');
  assert.match(await (await fetch(url)).text(), /nothing to download yet/, 'without the website there is still a page');
  publishSite({ home, site });
  assert.match(await (await fetch(url)).text(), /nothing to download yet/);
  put('1.4.0', 0);
  const html = await (await fetch(url)).text();
  assert.match(html, /Version 1\.4\.0/);
  assert.doesNotMatch(html, /\{\{/);
  const used = new Set([...html.matchAll(/(?:src|poster|href)="(media\/[a-z0-9.-]+)"/g)].map((m) => m[1]));
  for (const [, id] of html.matchAll(/\['(dt-[a-z-]+)',/g)) used.add(`media/${id}.webp`);
  assert.ok(used.size > 60);
  for (const f of used) { const r = await fetch(`${url}/${f}`, { method: 'HEAD' }); assert.equal(r.status, 200, f); }
  const part = await fetch(`${url}/media/hero.mp4`, { headers: { range: 'bytes=0-9' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-type'), 'video/mp4');
  assert.equal((await part.arrayBuffer()).byteLength, 10);
  for (const bad of ['media/nothing.mp4', 'media/../index.html', 'media/..%2f..%2freleases.json', 'site/index.html', 'media/']) assert.equal((await fetch(`${url}/${bad}`)).status, 404, bad);
});

test("the website lists Gel's desktop themes as they are in the app", () => {
  const { THEMES } = require('../src/lib/desktop-themes');
  const html = fs.readFileSync(path.join(__dirname, '../site/index.html'), 'utf8');
  const listed = [...html.matchAll(/\['(dt-[a-z-]+)', '([^']+)', '([^']+)'\]/g)].map((m) => m.slice(1));
  assert.deepEqual(listed, THEMES.map((x) => [x.id, x.name, ['bg', 'deep', 'accent', 'accent2', 'ink'].map((k) => x.colors[k]).join(' ')]));
});
