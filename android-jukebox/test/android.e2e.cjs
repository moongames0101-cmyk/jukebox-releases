// The Android jukebox, off the tablet: the real 3.3.2 jukebox screen (the app's assets/screen), running on
// the app's Java side (com.vybe.jukebox.core) with a stand-in YouTube, in a tablet-sized browser.
// A phone requests a song over the Wi-Fi page; staff sign in to VYBE Control's page and listen.
//
// Usage: node test/android.e2e.cjs   (from android-jukebox; needs the Java side compiled to $CLASSES)
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CLASSES = process.env.CLASSES || '/tmp/jb-out';
const WORK = process.env.WORK || '/tmp/jbtest';
const SHOTS = path.join(WORK, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (name, ok, detail = '') => { fs.writeSync(1, `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}\n`); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // A fresh jukebox: no settings, no robot memory
  const data = path.join(WORK, 'data-' + Date.now());
  fs.mkdirSync(data, { recursive: true });
  const java = spawn('java', ['-cp', CLASSES, 'com.vybe.jukebox.core.TestMain', path.join(ROOT, 'app/src/main/assets'), data, path.join(WORK, 'audio')], { stdio: ['ignore', 'pipe', 'pipe'] });
  const ep = await new Promise((resolve, reject) => {
    let out = '';
    java.stdout.on('data', (d) => { out += d; const line = out.split('\n')[0]; if (out.includes('\n')) resolve(JSON.parse(line)); });
    java.on('exit', (c) => reject(new Error('Java side stopped: ' + c)));
    setTimeout(() => reject(new Error('Java side did not start')), 20000);
  });
  const counts = async () => (await fetch(ep.control + '/counts')).json();

  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-web-security'] });
  // A 10" tablet, landscape
  const tablet = await browser.newContext({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await tablet.addInitScript((e) => {
    window.VybeJukebox = { endpoint: () => JSON.stringify(e), screenScale: () => '1', viewSize: () => '{"w":1280,"h":800}' };
    // Staff controls on phones need an admin PIN other than 1234 (the jukebox's own rule)
    try { if (!localStorage.getItem('pub_jukebox_settings')) localStorage.setItem('pub_jukebox_settings', JSON.stringify({ pin: '2468' })); } catch (err) { /* first run only */ }
  }, { base: ep.base, key: ep.key });
  // The internet: album covers are a test picture; music catalogues answer with nothing (so YouTube is used)
  const cover = fs.readFileSync(path.join(WORK, 'cover.jpg'));
  await tablet.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const req = route.request();
    if (req.resourceType() === 'image') return route.fulfill({ body: cover, contentType: 'image/jpeg' });
    if (/itunes\.apple\.com\/(search|lookup)/.test(req.url())) return route.fulfill({ contentType: 'application/json', body: '{"resultCount":0,"results":[]}', headers: { 'Access-Control-Allow-Origin': '*' } });
    if (/jamendo|musicbrainz|coverartarchive/.test(req.url())) return route.fulfill({ contentType: 'application/json', body: '{"results":[],"recordings":[]}', headers: { 'Access-Control-Allow-Origin': '*' } });
    return route.abort();
  });
  // The jukebox and the controls make their players off the page (new Audio()): keep hold of them
  const hookAudio = () => { const A = window.Audio; window.__audios = []; window.Audio = function (...x) { const a = new A(...x); window.__audios.push(a); return a; }; window.Audio.prototype = A.prototype; };
  await tablet.addInitScript(hookAudio);
  const screen = await tablet.newPage();
  const errors = [];
  screen.on('pageerror', (e) => errors.push(e.message));
  screen.on('console', (m) => { if (m.type() === 'error' && !/net::ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await screen.goto(ep.base + '/index.html');
  await sleep(12000); // the start-up screen, then the jukebox
  await screen.screenshot({ path: path.join(SHOTS, '1-tablet.png') });

  const looks = await screen.evaluate(() => ({
    android: !!(window.jukeboxElectron && window.jukeboxElectron.isAndroid),
    viewport: document.querySelector('meta[name="viewport"]').content,
    width: window.innerWidth,
    text: document.body.innerText.slice(0, 300),
  }));
  check('the jukebox screen runs on the Java side (as if it were the PC app)', looks.android, looks.text.replace(/\s+/g, ' ').slice(0, 120));
  check('…sized for a 10" tablet the way the PC sizes a small screen (0.7 zoom → 1829 wide)', /width=1829/.test(looks.viewport) && Math.abs(looks.width - 1829) <= 2, `${looks.viewport}; inner width ${looks.width}`);
  const c1 = await counts();
  check('…and says "still here" to the app every few seconds (the watchdog)', c1.lastHeartbeat > Date.now() - 15000, JSON.stringify(c1));

  // A phone on the pub's Wi-Fi
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phoneCtx.addInitScript(hookAudio);
  const phone = await phoneCtx.newPage();
  phone.on('pageerror', (e) => errors.push('phone: ' + e.message));
  await phone.goto(`http://127.0.0.1:${ep.phonePort}/`);
  await sleep(2500);
  await phone.screenshot({ path: path.join(SHOTS, '2-phone.png') });
  const hello = await (await fetch(`http://127.0.0.1:${ep.phonePort}/api/hello`)).json();
  check('phones on the Wi-Fi find it ("who are you?")', hello.vybe === 'jukebox' && hello.version === '3.3.2', JSON.stringify(hello));
  const state = await (await fetch(`http://127.0.0.1:${ep.phonePort}/api/state`)).json();
  check('the request page gets the jukebox’s state from the screen', state && state.ok !== false, JSON.stringify(state).slice(0, 160));

  // Request a song from the phone
  await phone.locator('#openSearch').click().catch(() => {});
  await sleep(500);
  await phone.locator('#q').fill('mr brightside');
  await sleep(3000);
  await phone.screenshot({ path: path.join(SHOTS, '3-phone-search.png') });
  const req = phone.getByRole('button', { name: /Request .*Brightside/i }).first();
  check('searching on the phone finds the song (YouTube through the Java side)', (await req.count()) > 0, (await phone.locator('#results').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160));
  if (await req.count()) {
    await req.click();
    await sleep(1200);
    if (await phone.locator('#nameSkip').isVisible().catch(() => false)) { await phone.locator('#nameSkip').click(); await sleep(1000); }
  }
  await sleep(9000);
  await phone.screenshot({ path: path.join(SHOTS, '4-phone-requested.png') });
  await screen.screenshot({ path: path.join(SHOTS, '5-tablet-playing.png') });
  const playing = await screen.evaluate(() => [...document.querySelectorAll('audio'), ...(window.__audios || [])].map((a) => ({ src: a.currentSrc || a.src, paused: a.paused, t: a.currentTime })));
  const c2 = await counts();
  const song = playing.find((a) => /\/stream\?v=tstBright01/.test(a.src));
  check('the jukebox plays it, streamed in pieces through the Java side', !!song && !song.paused && song.t > 1 && c2.audioRequests > 0, JSON.stringify(playing).slice(0, 300) + ` ${c2.audioRequests} pieces`);

  // Staff: VYBE Control's page, then Listen on this phone
  const ctl = await phoneCtx.newPage();
  await ctl.goto(`http://127.0.0.1:${ep.phonePort}/control`);
  await sleep(1500);
  for (const d of '2468') await ctl.locator(`#pad [data-k="${d}"]`).click();
  await ctl.locator('#pad [data-k="go"]').click();
  await sleep(2000);
  check('staff sign in to the controls with the admin PIN', await ctl.locator('#app').isVisible());
  await ctl.screenshot({ path: path.join(SHOTS, '6-control.png') });
  if (await ctl.locator('#bListen').count()) {
    await ctl.locator('#bListen').click();
    await sleep(5000);
    const ear = await ctl.evaluate(() => { const a = (window.__audios || []).find((x) => x.src); return a ? { src: a.src, paused: a.paused, t: a.currentTime } : null; });
    const heard = await screen.evaluate(() => { const a = (window.__audios || []).find((x) => !x.paused && /stream\?v=tstBright01/.test(x.src)); return a ? a.currentTime : -1; });
    check('Listen on this phone plays the jukebox’s song on the phone', !!ear && /\/api\/staff\/audio\?v=tstBright01/.test(ear.src || '') && !ear.paused, JSON.stringify(ear));
    check('…in time with the jukebox', ear && Math.abs(ear.t - heard) < 2, `${ear && ear.t.toFixed(2)} vs ${heard.toFixed(2)}`);
  } else {
    check('Listen on this phone is on the controls', false, 'no Listen button');
  }

  check('no errors on the screen or the phones', errors.length === 0, errors.slice(0, 5).join(' | '));
  await browser.close();
  java.kill();
  console.log(fails ? `\n${fails} FAILED` : '\nAll Android jukebox checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
