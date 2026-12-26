const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const { createHelper, asciiJson } = require('../desktop/helper');
const { createLive, overlaps } = require('../desktop/live');

// A pretend PowerShell that answers each request line the way helper.ps1 does.
function fakeSpawn(answer, spawned) {
  return (exe, args, opts) => {
    const proc = new EventEmitter();
    proc.stdin = new PassThrough();
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.kill = () => { proc.killed = true; spawned.find(x => x.proc === proc).killed = true; proc.emit('exit', null); };
    spawned.push({ exe, args, opts, proc });
    proc.stdout.write('{"ready":true}\r\n');
    let buf = '';
    proc.stdin.on('data', chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const req = JSON.parse(line);
        const out = answer(req, line, proc);
        if (out !== undefined) proc.stdout.write(JSON.stringify(Object.assign({ id: req.id }, out)) + '\r\n');
      }
    });
    return proc;
  };
}

test('only plain ASCII goes to PowerShell, so any folder name survives', () => {
  const line = asciiJson({ path: 'C:\\Users\\Zoë\\桜.png' });
  assert.ok(/^[\x00-\x7f]*$/.test(line));
  assert.deepEqual(JSON.parse(line), { path: 'C:\\Users\\Zoë\\桜.png' });
});

test('requests go one per line and answers come back by id, in any order', async () => {
  const spawned = [];
  const held = [];
  const h = createHelper({
    dataDir: 'C:\\Gel',
    spawnImpl: fakeSpawn((req, line, proc) => {
      if (req.cmd === 'slow') { held.push(() => proc.stdout.write(JSON.stringify({ id: req.id, ok: true, result: 'slow' }) + '\n')); return undefined; }
      if (req.cmd === 'bad') return { ok: false, error: "Gel doesn't change that" };
      return { ok: true, result: { echo: req.args } };
    }, spawned),
  });
  const slow = h.call('slow');
  const fast = await h.call('ping', { n: 1 });
  assert.deepEqual(fast, { echo: { n: 1 } });
  held.forEach(f => f());
  assert.equal(await slow, 'slow');
  await assert.rejects(h.call('bad'), /doesn't change that/);
  assert.equal(spawned.length, 1, 'one helper for every request');
  assert.equal(spawned[0].exe, 'powershell.exe');
  assert.ok(spawned[0].args.includes('-NonInteractive'));
  assert.deepEqual(spawned[0].args.slice(-2), ['-DataDir', 'C:\\Gel']);
  assert.equal(spawned[0].opts.windowsHide, true);
  h.stop();
});

test('a request that gets no answer times out, and a helper that stops is restarted next time', async () => {
  const spawned = [];
  const h = createHelper({ timeoutMs: 50, spawnImpl: fakeSpawn(req => (req.cmd === 'hang' ? undefined : { ok: true, result: 1 }), spawned) });
  await assert.rejects(h.call('hang'), /took too long/);
  const pending = h.call('hang', {}, { timeout: 5000 });
  spawned[1].proc.stderr.write('Add-Type : compile error\n');
  spawned[1].proc.emit('exit', 1);
  await assert.rejects(pending, /compile error/);
  assert.equal(await h.call('ping'), 1);
  assert.equal(spawned.length, 3);
  h.stop();
});

test('a helper that gets stuck is replaced, so Gel carries on instead of waiting forever', async () => {
  const spawned = [];
  const logged = [];
  let stuck = true;
  const h = createHelper({ timeoutMs: 50, log: l => logged.push(l), spawnImpl: fakeSpawn(req => (stuck ? undefined : { ok: true, result: req.cmd }), spawned) });
  const queued = h.call('focus');
  await assert.rejects(h.call('windows'), /took too long|stuck/);
  await assert.rejects(queued, /took too long|stuck/);
  assert.equal(spawned.length, 1);
  assert.ok(spawned[0].killed, 'the stuck one is ended');
  assert.ok(logged.some(l => /stuck/.test(l) && /windows|focus/.test(l)), 'and that goes in the log');
  stuck = false;
  assert.equal(await h.call('key'), 'key', 'a fresh helper answers the next request');
  assert.equal(spawned.length, 2);
  h.stop();
});

test('an answer that takes a while is noted in the log', async () => {
  const spawned = [];
  const logged = [];
  let held = null;
  const h = createHelper({ slowMs: 20, log: l => logged.push(l), spawnImpl: fakeSpawn((req, line, proc) => { held = () => proc.stdout.write(JSON.stringify({ id: req.id, ok: true, result: 1 }) + '\n'); return undefined; }, spawned) });
  const p = h.call('covered');
  await new Promise(r => setTimeout(r, 40));
  held();
  assert.equal(await p, 1);
  assert.ok(logged.some(l => /covered/.test(l) && /slow|took/.test(l)), JSON.stringify(logged));
  h.stop();
});

test('two helpers: opening apps, keys and the window list never wait behind a slow job like the wallpaper', async () => {
  const spawned = [];
  let wallpaperDone = null;
  const { createHelpers } = require('../desktop/helper');
  const h = createHelpers({ spawnImpl: fakeSpawn((req, line, proc) => {
    if (req.cmd === 'set-wallpaper') { wallpaperDone = () => proc.stdout.write(JSON.stringify({ id: req.id, ok: true, result: 'set' }) + '\n'); return undefined; }
    return { ok: true, result: req.cmd };
  }, spawned) });
  const slow = h.call('set-wallpaper', { file: 'x' });
  assert.equal(await h.call('focus', { hwnd: 1 }), 'focus', 'answered while the wallpaper is still going');
  assert.equal(await h.call('keys', { name: 'start' }), 'keys');
  assert.equal(await h.call('windows'), 'windows');
  assert.equal(spawned.length, 2, 'one quick helper and one for slow jobs');
  wallpaperDone();
  assert.equal(await slow, 'set');
  for (const cmd of ['covered', 'media', 'volume', 'taskbar-hide', 'taskbar-state', 'close-window', 'minimize', 'foreground', 'launch', 'launch-app', 'watch']) {
    assert.ok(require('../desktop/helper').QUICK_CMDS.includes(cmd), cmd);
  }
  for (const cmd of ['set-wallpaper', 'pins-raw', 'app-logo', 'discord-reply', 'ttb', 'reg-set', 'attach']) {
    assert.equal(require('../desktop/helper').QUICK_CMDS.includes(cmd), false, cmd);
  }
  const st = h.status();
  assert.equal(st.quick.running, true);
  assert.equal(st.slow.running, true);
  h.stop();
});

test("the island and the wallpaper asking what's playing moments apart: Windows is asked once", async () => {
  const { createHelpers } = require('../desktop/helper');
  const asked = [];
  let clock = 1000;
  const song = key => ({ state: 'playing', key, title: key });
  let playing = 'A';
  const h = createHelpers({ now: () => clock, spawnImpl: fakeSpawn(req => {
    if (req.cmd !== 'media') return { ok: true, result: null };
    asked.push(req.args.known);
    const r = song(playing);
    if (req.args.known !== playing) r.cover = { mime: 'image/png', data: `cover-${playing}` };
    return { ok: true, result: r };
  }, []) });
  const seen = [];
  h.onMedia(m => seen.push(m));
  const [a, b] = await Promise.all([h.call('media', { known: '' }), h.call('media', { known: '' })]);
  assert.equal(asked.length, 1, 'one look for both');
  assert.equal(a.cover.data, 'cover-A');
  assert.equal(b.cover.data, 'cover-A');
  clock += 500;
  const c = await h.call('media', { known: 'A' });
  assert.equal(asked.length, 1, 'half a second later: the same answer');
  assert.equal(c.cover, undefined, 'already has the cover');
  const d = await h.call('media', { known: 'old' });
  assert.equal(d.cover.data, 'cover-A', "a caller that hasn't got it yet gets the cover from the one look");
  clock += 1500;
  playing = 'B';
  const e = await h.call('media', { known: 'A' });
  assert.equal(asked.length, 2);
  assert.equal(asked[1], 'A', 'Windows sends a cover only for a new song');
  assert.equal(e.cover.data, 'cover-B');
  clock += 1500;
  await h.call('media', { known: 'B' });
  assert.equal(asked[2], 'B');
  assert.equal(seen.length, 3, 'each new look is passed on to whoever listens');
  assert.equal(seen[2].cover.data, 'cover-B', "with the song's cover");
  h.stop();
});

test('covered: asked by both at once, one look; news of a change means a new look', async () => {
  const { createHelpers } = require('../desktop/helper');
  let asked = 0;
  let clock = 1000;
  let proc = null;
  const h = createHelpers({ now: () => clock, spawnImpl: fakeSpawn((req, line, p) => {
    proc = p;
    if (req.cmd === 'covered') { asked++; return { ok: true, result: { full: false, n: asked } }; }
    return { ok: true, result: true };
  }, []) });
  await Promise.all([h.call('covered', {}), h.call('covered', {})]);
  assert.equal(asked, 1);
  clock += 300;
  await h.call('covered', {});
  assert.equal(asked, 1);
  proc.stdout.write('{"event":"covered-maybe","data":{}}\n');
  await new Promise(r => setImmediate(r));
  assert.equal((await h.call('covered', {})).n, 2, "an answer from before the change isn't used");
  clock += 1500;
  await h.call('covered', {});
  assert.equal(asked, 3, 'and not for long');
  h.stop();
});

test("news that windows changed while a look is on its way: the next one asking gets a new look", async () => {
  const { createHelpers } = require('../desktop/helper');
  const waiting = [];
  let proc = null;
  const h = createHelpers({ spawnImpl: fakeSpawn((req, line, p) => {
    proc = p;
    if (req.cmd === 'covered') { waiting.push(req.id); return undefined; }
    return { ok: true, result: true };
  }, []) });
  const answer = (i, v) => proc.stdout.write(JSON.stringify({ id: waiting[i], ok: true, result: v }) + '\n');
  const first = h.call('covered', {});
  await new Promise(r => setImmediate(r));
  proc.stdout.write('{"event":"covered-maybe","data":{}}\n');
  await new Promise(r => setImmediate(r));
  const second = h.call('covered', {});
  await new Promise(r => setImmediate(r));
  assert.equal(waiting.length, 2);
  answer(1, { full: true });
  assert.equal((await second).full, true);
  answer(0, { full: false });
  await first;
  assert.equal((await h.call('covered', {})).full, true, "the old look's late answer isn't kept");
  h.stop();
});

test("a cover that wasn't ready the first time is asked for again by an island that starts afresh", async () => {
  const { createHelpers } = require('../desktop/helper');
  const asked = [];
  let clock = 1000;
  let ready = false;
  const h = createHelpers({ now: () => clock, spawnImpl: fakeSpawn(req => {
    if (req.cmd !== 'media') return { ok: true, result: null };
    asked.push(req.args.known);
    return { ok: true, result: { state: 'playing', key: 'A', cover: ready && req.args.known !== 'A' ? { mime: 'image/png', data: 'Q' } : null } };
  }, []) });
  assert.ok(!(await h.call('media', { known: '' })).cover);
  ready = true;
  clock += 2000;
  await h.call('media', { known: 'A' });
  clock += 2000;
  assert.equal((await h.call('media', { known: '' })).cover.data, 'Q');
  assert.deepEqual(asked, ['', 'A', '']);
  h.stop();
});

test('the slow helper can be woken before it is needed (writing a reply)', async () => {
  const { createHelpers } = require('../desktop/helper');
  const spawned = [];
  const h = createHelpers({ spawnImpl: fakeSpawn(() => ({ ok: true, result: 1 }), spawned) });
  await h.warm();
  assert.equal(spawned.length, 1);
  assert.equal(h.status().slow.running, true);
  assert.equal(h.status().quick.running, false);
  h.stop();
  const ipc = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'ipc.js'), 'utf8');
  const typing = ipc.slice(ipc.indexOf("'island:typing'"), ipc.indexOf("'island:reply'"));
  assert.match(typing, /\.warm\(\)/, 'as soon as Reply is pressed');
});

test("see-through and click-through windows filling a screen don't stop its wallpaper", () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  const cs = src.slice(src.indexOf('static string CoveredScreens()'), src.indexOf('return string.Join(";", found.ToArray())'));
  assert.match(cs, /if \(!IsZoomed\(h\) && \(ex & \(WS_EX_NOREDIRECTIONBITMAP \| WS_EX_TRANSPARENT \| WS_EX_NOACTIVATE\)\) != 0\) return true;/);
});

test('a helper with nothing to do for a while closes, and starts again the next time it is needed', async () => {
  const spawned = [];
  const timers = [];
  const h = createHelper({
    dataDir: 'C:\\Gel', idleMs: 120000,
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.live = false; },
    spawnImpl: fakeSpawn(req => ({ ok: true, result: req.cmd }), spawned),
  });
  assert.equal(await h.call('pins-raw'), 'pins-raw');
  const idle = () => timers.filter(t => t.live && t.ms === 120000);
  assert.equal(idle().length, 1);
  assert.equal(await h.call('app-logo'), 'app-logo');
  assert.equal(idle().length, 1, 'each request starts the wait again');
  idle()[0].fn();
  assert.equal(h.running(), false);
  assert.equal(spawned[0].proc.stdin.writableEnded, true, 'told to finish, like quitting');
  await new Promise(r => setImmediate(r));
  assert.equal(h.status().restarts, 0, "resting isn't trouble");
  assert.equal(h.status().lastTrouble, null);
  assert.equal(h.status().rests, 1);
  assert.equal(await h.call('pins-raw'), 'pins-raw');
  assert.equal(spawned.length, 2, 'a fresh one when needed');
});

test('a helper tidies its memory once it has settled, then every 10 minutes', async () => {
  const spawned = [];
  const timers = [];
  const logged = [];
  const h = createHelper({
    dataDir: 'C:\\Gel', name: 'quick', tidyMs: [45000, 600000], log: l => logged.push(l),
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.live = false; },
    spawnImpl: fakeSpawn(req => ({ ok: true, result: req.cmd === 'tidy' ? { before: 110, after: 80 } : req.cmd }), spawned),
  });
  await h.call('ping');
  const due = ms => timers.filter(t => t.live && t.ms === ms);
  assert.equal(due(45000).length, 1);
  await due(45000)[0].fn();
  await new Promise(r => setImmediate(r));
  assert.match(logged.join('\n'), /helper \(quick\) tidied up: 110 MB -> 80 MB/);
  assert.equal(due(600000).length, 1, 'again in 10 minutes');
  h.stop();
  assert.equal(due(600000).length, 0, 'not once it has gone');
  const quiet = createHelper({ dataDir: 'C:\\Gel', setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: () => {}, spawnImpl: fakeSpawn(() => ({ ok: true, result: 1 }), []) });
  const n = timers.length;
  await quiet.call('ping');
  assert.equal(timers.slice(n).filter(t => t.ms === 45000).length, 0, 'only when asked to');
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  assert.match(src, /'tidy' \{/);
  assert.match(src, /\[GC\]::Collect\(\)/);
});

test("a helper doesn't rest while a request is waiting, or while something is kept on", async () => {
  const spawned = [];
  const timers = [];
  let hold = null;
  const h = createHelper({
    dataDir: 'C:\\Gel', idleMs: 120000,
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.live = false; },
    spawnImpl: fakeSpawn((req, line, proc) => {
      if (req.cmd === 'slow') { hold = () => proc.stdout.write(JSON.stringify({ id: req.id, ok: true, result: 1 }) + '\n'); return undefined; }
      return { ok: true, result: req.cmd };
    }, spawned),
  });
  const waiting = h.call('slow');
  await h.call('ping');
  assert.equal(timers.filter(t => t.live && t.ms === 120000).length, 0, 'one still waiting');
  hold();
  await waiting;
  assert.equal(timers.filter(t => t.live && t.ms === 120000).length, 1);
  await h.keep('watch');
  assert.equal(timers.filter(t => t.live && t.ms === 120000).length, 0, 'kept on: it stays');
  // No idleMs: never rests (the quick helper)
  const q = createHelper({ dataDir: 'C:\\Gel', setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: () => {}, spawnImpl: fakeSpawn(() => ({ ok: true, result: 1 }), []) });
  const before = timers.length;
  await q.call('ping');
  assert.equal(timers.slice(before).filter(t => t.ms >= 60000).length, 0);
});

test('Gel gives only the slow helper a rest', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.js'), 'utf8');
  assert.match(src, /name: 'slow', idleMs: [0-9_]+/);
  assert.doesNotMatch(src, /name: 'quick', idleMs/);
});

test('news from the helper (a window opened, an app wants attention) reaches Gel without being asked for', async () => {
  const spawned = [];
  const h = createHelper({ spawnImpl: fakeSpawn(req => ({ ok: true, result: req.cmd }), spawned) });
  const heard = [];
  h.on('windows-changed', d => heard.push(['windows-changed', d]));
  h.on('attention', d => heard.push(['attention', d]));
  await h.call('ping');
  spawned[0].proc.stdout.write(JSON.stringify({ event: 'windows-changed', data: { code: 1 } }) + '\n');
  spawned[0].proc.stdout.write(JSON.stringify({ event: 'attention', data: { hwnd: 5 } }) + '\n');
  await new Promise(r => setImmediate(r));
  assert.deepEqual(heard, [['windows-changed', { code: 1 }], ['attention', { hwnd: 5 }]]);
  h.stop();
});

test("listening for news: Gel knows whether it's working, so it can ask less often", async () => {
  const spawned = [];
  const { createHelpers } = require('../desktop/helper');
  const h = createHelpers({ spawnImpl: fakeSpawn(req => ({ ok: true, result: req.cmd === 'watch' ? { registered: true, appbar: true } : 1 }), spawned) });
  assert.equal(h.watching(), false);
  assert.equal(await h.startWatching(), true);
  assert.equal(h.watching(), true);
  assert.equal(spawned.length, 1, 'only the quick helper listens');
  h.stop();
  const none = createHelpers({ spawnImpl: fakeSpawn(req => ({ ok: true, result: req.cmd === 'watch' ? { registered: false } : 1 }), []) });
  assert.equal(await none.startWatching(), false);
  assert.equal(none.watching(), false);
  none.stop();
});

test('a request Gel keeps on (listening for news) is made again whenever a new helper starts', async () => {
  const spawned = [];
  const seen = [];
  const h = createHelper({ timeoutMs: 40, spawnImpl: fakeSpawn(req => { seen.push(`${spawned.length}:${req.cmd}`); return req.cmd === 'hang' ? undefined : { ok: true, result: req.cmd }; }, spawned) });
  await h.keep('watch', {});
  assert.deepEqual(seen, ['1:watch']);
  await assert.rejects(h.call('hang'), /took too long|stuck/);
  await new Promise(r => setTimeout(r, 700));
  assert.ok(seen.includes('2:watch'), `a new helper listens again by itself: ${seen}`);
  assert.equal(h.status().restarts, 1);
  h.restart('Fix it');
  await new Promise(r => setTimeout(r, 700));
  assert.ok(seen.includes('3:watch'));
  assert.equal(h.status().restarts, 2);
  h.stop();
});

test('the helper tells Gel about changes: windows opening and closing, full-screen apps, apps wanting attention', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  const hook = src.slice(src.indexOf('public static class GelHook'), src.indexOf("'@", src.indexOf('public static class GelHook')));
  assert.match(src, /'watch' \{ Initialize-Bar; \[GelHook\]::Events = \$true/, "'watch' turns the news on");
  // Start() waits until the listening window is registered, so 'watch' never answers too soon
  assert.match(hook, /ready\.Set\(\)/);
  assert.match(hook, /ready\.WaitOne\(\d+\)/);
  assert.match(hook, /\{\\"event\\":\\"/, 'news goes out as its own JSON line');
  assert.match(hook, /Console\.Out\.WriteLine/);
  assert.match(hook, /"windows-changed"/);
  assert.match(hook, /"covered-maybe"/);
  assert.match(hook, /"attention"/);
  // A burst of changes is one piece of news
  assert.match(hook, /System\.Threading\.Timer/);
  assert.match(hook, /\.Change\(\d+, System\.Threading\.Timeout\.Infinite\)/);
  // Full-screen apps: the same appbar notice Windows' own taskbar gets
  assert.match(hook, /SHAppBarMessage\(0, ref/, 'registers for appbar notices (ABM_NEW), without reserving any space');
  assert.equal(/SHAppBarMessage\(3,/.test(hook), false, 'never ABM_SETPOS');
  assert.match(hook, /ABN_FULLSCREENAPP|w\.ToInt64\(\) == 2/);
  // Writing news never happens inside the lock the window list needs
  const inProc = hook.slice(hook.indexOf('static IntPtr Proc('));
  const locked = inProc.slice(inProc.indexOf('lock (flashing) {'), inProc.indexOf('// News, outside the lock'));
  assert.ok(locked.length > 100);
  assert.equal(/Emit\(/.test(locked), false);
  assert.equal(/[^\x00-\x7f]/.test(src), false);
});

// ---------- The animated wallpaper windows ----------
const PAGE_MS = 20000; // the limit on how long a page may take to open: not one of the timers these look at
function fakeElectron() {
  const made = [];
  class FakeWin extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.destroyed = false;
      this.shown = false;
      this.scripts = [];
      this.webContents = { setWindowOpenHandler: () => {}, on: () => {}, executeJavaScript: async js => { this.scripts.push(js); } };
      made.push(this);
    }
    async loadFile(file, o) { this.file = file; this.hash = o.hash; }
    getNativeWindowHandle() { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(0x10000 + made.indexOf(this))); return b; }
    showInactive() { this.shown = true; }
    isDestroyed() { return this.destroyed; }
    destroy() { if (this.destroyed) return; this.destroyed = true; this.emit('closed'); }
  }
  const screen = new EventEmitter();
  screen.getAllDisplays = () => [
    { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
  ];
  screen.dipToScreenRect = (_w, r) => Object.assign({}, r);
  screen.getPrimaryDisplay = () => screen.getAllDisplays()[0];
  return { BrowserWindow: FakeWin, screen, made };
}

test('the animated wallpaper opens one hidden window per screen and puts each behind the icons', async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const calls = [];
  const helper = { call: async (cmd, args) => { calls.push([cmd, args]); return cmd === 'attach' ? 'raised' : true; } };
  const states = [];
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel', onChange: s => states.push(s) });
  const st = await live.start({ image: '/data/gel-1-moving.png', effect: 'petals', bg: '2A1534', pauseCovered: true });
  assert.deepEqual([st.running, st.screens, st.mode], [true, 2, 'raised']);
  assert.equal(made.length, 2);
  for (const w of made) {
    assert.equal(w.opts.show, false, 'never flashes on top of your windows');
    assert.equal(w.opts.skipTaskbar, true);
    assert.equal(w.opts.focusable, false);
    assert.equal(w.opts.webPreferences.sandbox, true);
    assert.equal(w.opts.webPreferences.backgroundThrottling, false);
    assert.ok(w.file.endsWith('src/desktop/live.html') || w.file.endsWith('src\\desktop\\live.html'));
    assert.equal(w.shown, true);
    const cfg = JSON.parse(decodeURIComponent(w.hash));
    assert.match(cfg.img, /^file:\/\/.*gel-1-moving\.png\?v=\d+$/);
    assert.equal(cfg.effect, 'petals');
  }
  assert.deepEqual(calls.filter(c => c[0] === 'attach').map(c => [c[1].hwnd, c[1].x, c[1].w]), [[0x10000, 0, 1920], [0x10001, 1920, 1920]]);
  await live.stop();
  assert.ok(made.every(w => w.destroyed));
  assert.equal(live.state().on, false);
  assert.equal(calls.filter(c => c[0] === 'refresh-wallpaper').length, 0, 'the newer desktop repaints itself');
  assert.ok(states.length > 0);
});

test('if Windows closes the wallpaper (Explorer restarting), Gel puts it back', async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const timers = [];
  const helper = { call: async cmd => (cmd === 'attach' ? 'classic' : true) };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel', setTimer: (fn, ms) => (ms === PAGE_MS ? 0 : timers.push({ fn, ms })), clearTimer: () => {} });
  await live.start({ image: '/x.png', bg: '000000' });
  made[0].destroy();
  assert.equal(timers.length, 1);
  assert.equal(live.state().running, true, 'the other screen keeps going');
  await timers[0].fn();
  assert.equal(made.filter(w => !w.destroyed).length, 2);
  await live.stop();
});

test('when Windows refuses, Gel says why and keeps trying a few times', async () => {
  const { BrowserWindow, screen } = fakeElectron();
  const timers = [];
  const helper = { call: async cmd => { if (cmd === 'attach') throw new Error("Gel couldn't find the layer behind your desktop icons"); return true; } };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel', setTimer: (fn, ms) => (ms === PAGE_MS ? 0 : timers.push(ms)), clearTimer: () => {} });
  const st = await live.start({ image: '/x.png', bg: '000000' });
  assert.equal(st.running, false);
  assert.match(st.error, /layer behind your desktop icons/);
  assert.equal(timers.length, 1);
  await live.stop();
});

test('pausing reaches every screen, and a window filling a screen counts as covering it', async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const helper = { call: async cmd => (cmd === 'attach' ? 'raised' : true) };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel' });
  await live.start({ image: '/x.png', bg: '000000', pauseCovered: true });
  live.pause(true);
  assert.ok(made.every(w => w.scripts.some(s => s.includes('pause(true)'))));
  assert.equal(live.state().paused, true);
  await live.stop();
  const a = { x: 0, y: 0, width: 1920, height: 1080 };
  assert.equal(overlaps(a, { left: 0, top: 0, right: 1920, bottom: 1080 }), true);
  assert.equal(overlaps(a, { left: 1920, top: 0, right: 3840, bottom: 1080 }), false);
  assert.equal(overlaps(a, { left: 0, top: 0, right: 900, bottom: 1080 }), false, 'a half-screen window leaves the wallpaper visible');
  assert.equal(overlaps(a, null), false);
});

test("a window covering another screen (not the one in front) pauses that screen's wallpaper too", async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  let covered = { full: false, rect: null, screens: [{ left: 1920, top: 0, right: 3840, bottom: 1080 }] };
  const helper = { call: async cmd => (cmd === 'attach' ? 'raised' : cmd === 'covered' ? covered : true) };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel' });
  await live.start({ image: '/x.png', bg: '000000', pauseCovered: true });
  live.pause(false);
  await new Promise(r => setTimeout(r, 10));
  const last = w => w.scripts.filter(s => s.includes('.pause(')).at(-1) || '';
  assert.doesNotMatch(last(made[0]), /pause\(true\)/, 'screen 1 is in view');
  assert.match(last(made[1]), /pause\(true\)/, 'screen 2 is covered');
  covered = { full: false, rect: null, screens: [] };
  live.pause(false);
  await new Promise(r => setTimeout(r, 10));
  assert.match(last(made[1]), /pause\(false\)/, 'and moves again once the window has gone');
  await live.stop();
});

test('the helper says which screens a window covers, and looks again when a window is maximised or minimised', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  const desk = src.slice(src.indexOf('public static class GelDesk'), src.indexOf("'@", src.indexOf('public static class GelDesk')));
  assert.match(desk, /static string CoveredScreens\(\)/);
  assert.match(desk, /DwmGetWindowAttribute\(h, 14,/, 'windows on other desktops (cloaked) are not in the way');
  assert.match(desk, /WS_EX_LAYERED/, "see-through windows (Gel's island) are not in the way");
  assert.match(desk, /IsIconic/, 'nor minimised ones');
  assert.match(desk, /"\|" \+ CoveredScreens\(\)/);
  assert.match(src, /screens = @\(/);
  assert.match(src, /code == 5 \|\| code == 2 \|\| code == 4/, 'HSHELL_GETMINRECT: a window being maximised or minimised');
});

test('the glow drifts from the start, on wallpapers with no moving scene and no music too', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'desktop', 'live.js'), 'utf8').replace(/\r\n/g, '\n');
  const end = src.slice(src.indexOf('window.gelLive = {'));
  assert.match(end, /\n  \};\n(?:  \/\/[^\n]*\n)*  wake\(\);\n\}\)\(\);/, 'the page starts its own clock once everything is ready');
});

test("the wallpaper's music bars stay smooth without a moving scene, and lanterns behind the card's frost don't jump", () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'desktop', 'live.js'), 'utf8');
  assert.match(src, /if \(eqOn\) fps = Math\.max\(fps, EQ_FPS\)/, 'the bars keep their pace whatever else moves');
  assert.match(src, /const FROST_MS = \{ lanterns: 200 \}/);
  assert.match(src, /now - frostAt >= frostEvery/);
});

test('the now-playing card goes on every screen, or only the one you picked', async () => {
  const cfgOf = w => JSON.parse(decodeURIComponent(w.hash));
  const helper = { call: async cmd => (cmd === 'attach' ? 'raised' : cmd === 'media' ? { state: 'none' } : true) };
  for (const [choice, expected] of [['all', [true, true]], ['2', [false, true]], ['99', [true, false]]]) {
    const { BrowserWindow, screen, made } = fakeElectron();
    const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel' });
    await live.start({ image: '/x.png', bg: '000000', media: true, mediaScreen: choice });
    assert.deepEqual(made.map(w => cfgOf(w).showMedia), expected, `choice ${choice}`);
    await live.stop();
  }
  const { BrowserWindow, screen, made } = fakeElectron();
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel' });
  await live.start({ image: '/x.png', bg: '000000', media: false, mediaScreen: 'all' });
  assert.deepEqual(made.map(w => cfgOf(w).showMedia), [false, false], 'switched off means no card anywhere');
  await live.stop();
});

test("what's playing reaches the chosen screen, with the cover sent once per song", async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const asked = [];
  let answer = { state: 'playing', app: 'Spotify.exe', title: 'Song A', artist: 'Band', key: 'A', position: 10, duration: 200, updated: 1, cover: { mime: 'image/jpeg', data: 'QUJD' } };
  const helper = {
    call: async (cmd, args) => {
      if (cmd === 'attach') return 'raised';
      if (cmd === 'media') { asked.push(args.known); return Object.assign({}, answer); }
      return true;
    },
  };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel' });
  await live.start({ image: '/x.png', bg: '000000', media: true, mediaScreen: '2' });
  await new Promise(r => setTimeout(r, 20));
  const sentTo = w => w.scripts.filter(js => js.includes('gelLive.media('));
  const payloads = w => sentTo(w).map(js => JSON.parse(js.slice(js.indexOf('media(') + 6, -1)));
  assert.equal(sentTo(made[0]).length, 0, 'screen 1 was not picked');
  assert.equal(payloads(made[1])[0].title, 'Song A');
  assert.equal(payloads(made[1])[0].cover, 'data:image/jpeg;base64,QUJD');
  assert.equal(live.nowPlaying().title, 'Song A');
  assert.equal(asked[0], '', 'first time, Gel asks for the cover');

  answer = Object.assign({}, answer, { position: 12, cover: null });
  await live.rebuild();
  await new Promise(r => setTimeout(r, 20));
  const fresh = made.slice(2);
  assert.equal(payloads(fresh[1]).pop().cover, 'data:image/jpeg;base64,QUJD', 'a rebuilt wallpaper gets the cover again');
  await live.stop();
});

test("the wallpaper's card takes each look the island makes, and asks for itself only when nobody else does", async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const asked = [];
  const listeners = [];
  const timers = [];
  let clock = 0;
  const helper = {
    call: async (cmd, args) => {
      if (cmd === 'attach') return 'raised';
      if (cmd === 'media') { asked.push(args.known); return { state: 'playing', key: 'A', title: 'Song A' }; }
      return true;
    },
    onMedia: fn => listeners.push(fn),
  };
  const live = createLive({
    BrowserWindow, screen, helper, appDir: '/gel', now: () => clock,
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.live = false; },
  });
  await live.start({ image: '/x.png', bg: '000000', media: true, mediaScreen: '2' });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(asked.length, 1, 'a first look of its own');
  const payloads = w => w.scripts.filter(js => js.includes('gelLive.media(')).map(js => JSON.parse(js.slice(js.indexOf('media(') + 6, -1)));
  assert.equal(payloads(made[1]).length, 1, 'shown once');
  // The island looked: the card shows it
  listeners.forEach(fn => fn({ state: 'playing', key: 'B', title: 'Song B', cover: { mime: 'image/png', data: 'Qg==' } }));
  assert.equal(payloads(made[1]).at(-1).title, 'Song B');
  assert.equal(payloads(made[1]).at(-1).cover, 'data:image/png;base64,Qg==');
  const tick = async () => { const t = timers.filter(x => x.live && x.ms === 2000).at(-1); t.live = false; await t.fn(); await new Promise(r => setTimeout(r, 5)); };
  clock += 1000;
  await tick();
  assert.equal(asked.length, 1, 'the island is looking, so the wallpaper needn\'t');
  clock += 3000;
  await tick();
  assert.equal(asked.length, 2, 'nobody has looked for a while: it asks itself');
  assert.equal(payloads(made[0]).length, 0, 'screen 1 was not picked');
  await live.stop();
  listeners.forEach(fn => fn({ state: 'playing', key: 'C', title: 'Song C' }));
  assert.equal(payloads(made[1]).at(-1).title, 'Song A', 'off: nothing more is shown');
});

test("nobody asks Windows what's playing while the screen with the card is covered", async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  let asked = 0;
  const helper = { call: async cmd => { if (cmd === 'media') asked += 1; return cmd === 'attach' ? 'raised' : { state: 'none' }; } };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel' });
  await live.start({ image: '/x.png', bg: '000000', media: true, mediaScreen: 'all' });
  await new Promise(r => setTimeout(r, 20));
  const before = asked;
  live.pause(true);
  assert.ok(made.every(w => w.scripts.some(s => s.includes('pause(true)'))));
  await live.stop();
  assert.ok(before >= 1);
});

// Once the wallpaper is part of the desktop its windows have no close button, so Electron won't
// close them and would call off the whole quit. Quitting takes them down first, at once.
test("quitting takes the wallpaper windows down at once and doesn't put them back", async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const timers = [];
  const helper = { call: async cmd => (cmd === 'attach' ? 'classic' : true) };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel', setTimer: (fn, ms) => (ms === PAGE_MS ? 0 : timers.push({ fn, ms })), clearTimer: () => {} });
  await live.start({ image: '/x.png', bg: '000000' });
  const res = live.dropAll();
  assert.ok(made.length === 2 && made.every(w => w.destroyed), 'every window is gone before Electron starts closing windows');
  assert.deepEqual(res, { refresh: true }, 'the older desktop needs a repaint afterwards');
  assert.deepEqual([live.state().on, live.state().running], [false, false]);
  assert.equal(timers.length, 0, 'nothing is scheduled to bring them back');
  screen.emit('display-added');
  assert.equal(timers.length, 0, 'not even when a screen changes');
  assert.deepEqual(live.dropAll(), { refresh: false }, 'a second time does nothing');
});

test('quitting while the wallpaper is still going up stops it part way', async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  let release;
  const gate = new Promise(r => { release = r; });
  const helper = { call: async cmd => { if (cmd === 'attach') { await gate; return 'raised'; } return true; } };
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel' });
  const starting = live.start({ image: '/x.png', bg: '000000' });
  await new Promise(r => setImmediate(r));
  assert.equal(made.length, 1, 'the first screen is waiting to go behind the icons');
  live.dropAll();
  release();
  await starting;
  assert.equal(made.length, 1, "the second screen's window is never made");
  assert.ok(made.every(w => w.destroyed && !w.shown));
  assert.equal(live.state().running, false);
});

test('each screen shows its own picture, and the main one if its own has gone missing', async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const helper = { call: async cmd => (cmd === 'attach' ? 'raised' : true) };
  const have = new Set(['/data/gel-1-moving.png', '/data/gel-1-moving-1.png']);
  const live = createLive({ BrowserWindow, screen, helper, appDir: '/gel', exists: f => have.has(f) });
  await live.start({ image: '/data/gel-1-moving.png', images: { 2: '/data/gel-1-moving-1.png' }, bg: '000000' });
  const shown = made.map(w => JSON.parse(decodeURIComponent(w.hash)));
  assert.match(shown[0].img, /gel-1-moving\.png\?v=/);
  assert.match(shown[1].img, /gel-1-moving-1\.png\?v=/);
  assert.ok(shown.every(c => c.images === undefined), "the page isn't handed the list of files");
  await live.stop();
  have.delete('/data/gel-1-moving-1.png');
  await live.start({ image: '/data/gel-1-moving.png', images: { 2: '/data/gel-1-moving-1.png' }, bg: '000000' });
  assert.match(JSON.parse(decodeURIComponent(made[3].hash)).img, /gel-1-moving\.png\?v=/);
  await live.stop();
});

test("the helper knows the island's commands", () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  for (const cmd of ['media-control', 'volume']) assert.match(src, new RegExp(`'${cmd}' \\{`), `helper.ps1 has no '${cmd}' command`);
  assert.match(src, /IsPlaybackPositionEnabled/, 'media says which buttons the app supports');
  assert.match(src, /whole = /, 'covered says when a window fills the whole screen');
});

test('the helper watches the volume itself and says only when it changes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  assert.match(src, /'volume-watch' \{/);
  assert.ok(require('../desktop/helper').QUICK_CMDS.includes('volume-watch'));
  const audio = src.slice(src.indexOf('public static class GelAudio'), src.indexOf("'@", src.indexOf('public static class GelAudio')));
  assert.match(audio, /public static bool Watch\(bool on\)/);
  assert.match(audio, /new System\.Threading\.Timer/);
  assert.match(audio, /if \(now == seen\) return;/, 'only changes');
  assert.match(audio, /\\"event\\":\\"volume\\"/);
  assert.match(audio, /Interlocked\.Exchange\(ref busy, 1\)/, 'one look at a time');
});

test("the helper knows the island taskbar's commands", () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  for (const cmd of ['taskbar-state', 'taskbar-hide', 'pins-raw', 'app-logo', 'windows', 'focus', 'minimize', 'keys', 'launch']) {
    assert.match(src, new RegExp(`'${cmd}' \\{`), `helper.ps1 has no '${cmd}' command`);
  }
  assert.match(src, /Shell_SecondaryTrayWnd/, 'every screen\'s taskbar, not just the main one');
});

test('the helper opens a notification\'s app only if Windows lists that app', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  const i = src.indexOf("'launch-app' {");
  assert.ok(i > 0, "helper.ps1 has no 'launch-app' command");
  const body = src.slice(i, src.indexOf('\n    }', i));
  assert.match(body, /Get-StartApps/, "checked against Windows' own list of apps");
  assert.match(body, /shell:AppsFolder/);
  assert.equal(/[^\x09\x0a\x0d\x20-\x7e]/.test(src), false, 'helper.ps1 stays plain ASCII');
});

test('the helper types a reply into Discord only while Discord is in front and shows the right chat', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  const i = src.indexOf("'discord-reply' {");
  assert.ok(i > 0, "helper.ps1 has no 'discord-reply' command");
  const body = src.slice(i, src.indexOf("\n    }\n", i));
  assert.match(body, /\$inDiscord/, 'checks Discord is in front');
  assert.match(body, /\$isChat/, "checks Discord's title shows the chat");
  const typed = body.indexOf('Type($text)');
  const enter = body.lastIndexOf('Press(0x0D)');
  assert.ok(typed > 0 && typed < enter, 'Enter only after the reply');
  assert.match(body.slice(0, typed), /-not \(& \$inDiscord\) -or -not \(& \$isChat\)[^\n]*return/, 'checked just before the reply is typed');
  assert.match(body.slice(typed, enter), /-not \(& \$inDiscord\) -or -not \(& \$isChat\)[^\n]*return/, 'and again just before Enter');
  assert.match(src, /'foreground' \{/);
  assert.match(src, /KEYEVENTF_UNICODE|UNICODE = 4/);
  assert.equal(/[^\x09\x0a\x0d\x20-\x7e]/.test(src), false, 'helper.ps1 stays plain ASCII');
});

test('the helper hears which windows want attention, says where windows are, and closes only app windows', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8');
  assert.match(src, /RegisterShellHookWindow/);
  // On Windows 11 a flash reaches other shell hook windows as a redraw (6), not 0x8006: a redraw
  // that isn't a new title, for a window that isn't in front, is an app asking for you
  assert.match(src, /code == 6 \|\| code == 0x8006/, "Windows' 'wants attention' signals");
  assert.match(src, /!inFront &&/, 'never the window in front');
  assert.match(src, /settling/, 'nor a window still being made');
  assert.match(src, /titles\.TryGetValue/, 'a new title is not a flash');
  assert.match(src, /GelHook\.Seen\(/, 'titles are known from the window list');
  // Nothing that can wait on another window while holding the lock the window list needs
  const proc = src.slice(src.indexOf('static IntPtr Proc('), src.indexOf('public static bool Flashing('));
  assert.ok(proc.length > 100);
  const locked = proc.slice(proc.indexOf('lock (flashing)'));
  assert.equal(/GetWindowText|GetForegroundWindow/.test(locked), false, 'window titles and the window in front are read before taking the lock');
  assert.match(src, /static string TitleOf[\s\S]{0,120}InternalGetWindowText/, "a title read that never sends the window a message");
  assert.equal(/[^l]GetWindowText\(/.test(src.slice(src.indexOf('public static class GelHook'), src.indexOf('public static bool Flashing('))), false);
  assert.match(src, /GelHook\]::Start\(\)/);
  const i = src.indexOf("'close-window' {");
  assert.ok(i > 0, "helper.ps1 has no 'close-window' command");
  const body = src.slice(i, src.indexOf('\n    }\n', i));
  assert.match(body, /\[GelBar\]::Windows\(\)/, "only a window in Gel's own list of app windows");
  for (const k of ['search = 0x53', 'taskview = 0x09', 'tray = 0x42']) assert.ok(src.includes(k), k);
});

test("each screen keeps its own wallpaper picture, and now playing its screen, though Windows gives them new numbers", async () => {
  const { BrowserWindow, screen, made } = fakeElectron();
  const nowId = id => ({ 71: '1', 72: '2' }[id] || String(id));
  const live = createLive({ BrowserWindow, screen, helper: { call: async cmd => (cmd === 'attach' ? 'raised' : true) }, appDir: '/gel', exists: () => true, nowId });
  await live.start({ image: '/main.png', images: { 71: '/one.png', 72: '/two.png' }, bg: '000000', media: true, mediaScreen: '72' });
  const seen = made.map(w => JSON.parse(decodeURIComponent(w.hash)));
  assert.deepEqual(seen.map(c => /(one|two|main)\.png/.exec(c.img)[1]), ['one', 'two']);
  assert.deepEqual(seen.map(c => c.showMedia), [false, true]);
  await live.stop();
});

test('a wallpaper page that crashes or never opens is started again', async () => {
  const { BrowserWindow, screen, made } = fakeElectron(); const timers = [];
  const listeners = []; const Base = BrowserWindow;
  class Win extends Base { constructor(o) { super(o); this.webContents.on = (ev, fn) => listeners.push([ev, fn]); } }
  const live = createLive({ BrowserWindow: Win, screen, helper: { call: async cmd => (cmd === 'attach' ? 'raised' : true) }, appDir: '/gel', setTimer: (fn, ms) => (ms === PAGE_MS ? 0 : timers.push({ fn, ms })), clearTimer: () => {} });
  await live.start({ image: '/x.png', bg: '000000' });
  const before = made.length; listeners.find(([ev]) => ev === 'render-process-gone')[1]({}, { reason: 'crashed' });
  const again = timers.find(t => t.ms === 2500); assert.ok(again); await again.fn(); assert.ok(made.length > before);
  await live.stop();
  // Never opens
  class Hang extends Base { loadFile() { return new Promise(() => {}); } }
  const waits = []; const stuck = createLive({ BrowserWindow: Hang, screen, helper: { call: async () => true }, appDir: '/gel', setTimer: (fn, ms) => { waits.push({ fn, ms }); return waits.length; }, clearTimer: () => {} });
  const up = stuck.start({ image: '/x.png', bg: '000000' }); await new Promise(r => setImmediate(r)); waits.find(t => t.ms === 20000).fn(); await up;
  assert.ok(waits.some(t => t.ms === 2500), 'another go'); await stuck.stop();
});

test("a helper that let go of some of Gel's own lines says so in Gel's log", async () => {
  const lines = []; const spawned = [];
  const base = fakeSpawn(() => ({ ok: true, result: 1 }), spawned);
  const h = createHelper({ dataDir: 'C:\\Gel', name: 'quick', log: l => lines.push(l), spawnImpl: (...a) => { const p = base(...a); p.stdout.read(); p.stdout.write('{"ready":true,"letgo":3}\r\n'); return p; } });
  await h.call('ping'); assert.ok(lines.some(l => /let go of 3/.test(l)), lines.join('|')); h.stop();
});

// ---------- Not a picture more than somebody can see ----------
test('the wallpaper stands still on every screen while a full-screen game or video is in front of one of them', async () => {
  const { BrowserWindow, screen, made } = fakeElectron(); const box = { left: 0, top: 0, right: 1920, bottom: 1080 };
  let covered = {}; const live = createLive({ BrowserWindow, screen, helper: { call: async cmd => (cmd === 'attach' ? 'raised' : cmd === 'covered' ? covered : true) }, appDir: '/gel' });
  await live.start({ image: '/x.png', bg: '000000', pauseCovered: true });
  const look = async c => { covered = Object.assign({ full: false, rect: null, screens: [] }, c); live.pause(false); await new Promise(r => setTimeout(r, 10)); return made.map(w => /pause\(true\)/.test(w.scripts.filter(s => s.includes('.pause(')).at(-1) || '')); };
  assert.deepEqual(await look({ whole: true, zoomed: false, screen: box, rect: box, screens: [box] }), [true, true], 'a borderless game on screen 1');
  assert.deepEqual(await look({ whole: true, zoomed: true, screen: box, rect: box, screens: [box] }), [true, false], 'a maximised window only covers its own');
  assert.deepEqual(await look({}), [false, false]); await live.stop();
});

test('nothing moves while the PC is locked or asleep, or nobody has been there for 5 minutes', async () => {
  const { BrowserWindow, screen, made } = fakeElectron(); let idle = 0;
  const live = createLive({ BrowserWindow, screen, helper: { call: async cmd => (cmd === 'attach' ? 'raised' : cmd === 'covered' ? { screens: [] } : true) }, appDir: '/gel', idleSeconds: () => idle });
  await live.start({ image: '/x.png', bg: '000000', pauseCovered: false });
  const still = async () => { await new Promise(r => setTimeout(r, 10)); return made.every(w => /pause\(true\)/.test(w.scripts.filter(s => s.includes('.pause(')).at(-1) || '')); };
  live.rest(true); assert.equal(await still(), true, 'locked'); live.rest(false); assert.equal(await still(), false);
  idle = 299; live.look(); assert.equal(await still(), false); idle = 301; live.look(); assert.equal(await still(), true, 'away');
  idle = 0; live.look(); assert.equal(await still(), false, 'back'); assert.equal(live.state().paused, false, 'which is not the pause you choose yourself');
  await live.stop();
});

test('two windows side by side cover a screen just as well as one', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'helper.ps1'), 'utf8'), desk = src.slice(src.indexOf('public static class GelDesk'), src.indexOf('$letGo = 0'));
  assert.match(desk, /static bool\[\] Grid/, 'it keeps count of what each window hides of a screen');
});
