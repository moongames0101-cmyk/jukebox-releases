// Talks to desktop/helper.ps1, a hidden PowerShell that does the Windows-only work for Gel's
// Desktop section: wallpaper, colours, taskbar settings and placing the animated wallpaper.
// One helper stays open while Gel needs it, so each request only takes a moment.

const { spawn } = require('child_process');
const path = require('path');

// Only plain ASCII goes down the pipe, so folder names with accents survive any code page.
const asciiJson = obj => JSON.stringify(obj).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

// What the quick helper does: opening and switching apps, keys, the window list, the island's
// music, volume and full-screen checks. Everything else (wallpaper, colours, TranslucentTB, the
// pinned apps, app icons, Discord replies) goes to a second helper, so a slow job there never
// holds up a click.
const QUICK_CMDS = ['ping', 'covered', 'media', 'media-control', 'volume', 'volume-watch', 'taskbar-state', 'taskbar-hide', 'windows', 'focus',
  'close-window', 'minimize', 'hook-state', 'keys', 'foreground', 'launch', 'launch-app', 'watch', 'bar-space', 'win-key', 'shortcut'];

// idleMs: with nothing asked of it for that long (and nothing kept on), the helper closes and
// the next request starts a fresh one, so an idle PowerShell isn't holding memory.
function createHelper({
  script = path.join(__dirname, 'helper.ps1'), dataDir = '', spawnImpl = spawn, timeoutMs = 30000, slowMs = 5000,
  log = () => {}, name = '', idleMs = 0, setTimer = setTimeout, clearTimer = clearTimeout,
  // [first, every]: tidy up memory (helper.ps1 'tidy') once it has settled, then now and then
  tidyMs = null,
} = {}) {
  let child = null;
  let buf = '';
  let errTail = '';
  let seq = 0;
  const pending = new Map();
  const label = name ? `helper (${name})` : 'helper';
  // News the helper sends without being asked (see 'watch' in helper.ps1)
  const listeners = new Map();
  // Requests kept on: made again whenever a new helper starts
  const sticky = new Map();
  let restarts = 0;
  let lastTrouble = null;
  let startedAt = 0;
  let revive = null;
  // How often each request is made (for Gel health and measuring)
  const counts = {};
  let idleTimer = null;
  let rests = 0;
  let tidyTimer = null;
  const stopTidy = () => { if (tidyTimer) { clearTimer(tidyTimer); tidyTimer = null; } };
  function tidyLater(proc, ms) {
    stopTidy();
    if (!tidyMs) return;
    tidyTimer = setTimer(async () => {
      tidyTimer = null;
      if (child !== proc) return;
      try {
        const r = await call('tidy', {}, { timeout: 20000 });
        if (r && Number.isFinite(r.before)) log(`${label} tidied up: ${r.before} MB -> ${r.after} MB`);
      } catch (_) { /* next time */ }
      if (child === proc) tidyLater(proc, tidyMs[1]);
    }, ms);
  }
  function restSoon() {
    if (idleTimer) { clearTimer(idleTimer); idleTimer = null; }
    if (!idleMs || !child || pending.size || sticky.size) return;
    idleTimer = setTimer(rest, idleMs);
  }
  function rest() {
    idleTimer = null;
    if (!child || pending.size || sticky.size) return;
    const proc = child;
    child = null;
    rests++;
    stopTidy();
    try { proc.stdin.end(); } catch (_) { /* already closed */ }
    setTimeout(() => { try { if (proc.exitCode == null) proc.kill(); } catch (_) { /* already gone */ } }, 5000);
  }

  function failAll(message) {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  }

  function onLine(line) {
    if (!line) return;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { log(`${label} said: ${line.slice(0, 200)}`); return; }
    if (msg.ready) { if (msg.letgo) log(`${label} let go of ${msg.letgo} of Gel's own lines`); return; }
    if (msg.event) {
      for (const fn of listeners.get(msg.event) || []) { try { fn(msg.data); } catch (err) { log(`${label}: ${err.message}`); } }
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || 'Windows said no.'));
    if (!pending.size) restSoon();
  }

  function start() {
    buf = '';
    errTail = '';
    const proc = spawnImpl('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-DataDir', dataDir], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child = proc;
    startedAt = Date.now();
    if (tidyMs) tidyLater(proc, tidyMs[0]);
    for (const [cmd, args] of sticky) setImmediate(() => { if (child === proc) call(cmd, args).catch(err => log(`${label}: ${cmd}: ${err.message}`)); });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        onLine(line);
      }
    });
    proc.stderr.on('data', chunk => { errTail = (errTail + String(chunk)).slice(-600); });
    const gone = why => {
      if (child !== proc) return;
      child = null;
      const detail = errTail.trim().split('\n').filter(Boolean).pop();
      log(`${label} stopped (${why})${detail ? `: ${detail}` : ''}`);
      lastTrouble = { at: Date.now(), what: `stopped (${why})` };
      failAll(detail ? `Windows' helper stopped: ${detail}` : "Windows' helper stopped unexpectedly.");
      comeBack(true);
    };
    proc.on('error', err => gone(err.message));
    proc.on('exit', code => gone(`exit ${code}`));
    if (proc.stdin && proc.stdin.on) proc.stdin.on('error', () => { /* the exit handler reports it */ });
  }

  // A helper that stops answering holds up everything after it (requests are answered in
  // turn), so it is ended and the next request starts a fresh one
  function replaceStuck(cmd, ms) {
    if (!child) return;
    log(`${label} stuck on ${cmd} for ${Math.round(ms / 1000)}s; starting a new one`);
    lastTrouble = { at: Date.now(), what: `stuck on ${cmd}` };
    restart(`stuck on ${cmd}`, `Windows' helper got stuck (${cmd}); Gel is starting it again.`);
  }
  // Ends this helper; the next request (or what's kept on) starts a fresh one
  function restart(why = 'asked to', message = "Gel restarted its Windows helper.") {
    const proc = child;
    child = null;
    if (proc) restarts++;
    failAll(message);
    if (proc) { try { proc.kill(); } catch (_) { /* already gone */ } }
    comeBack();
  }
  // With requests kept on, a new helper starts shortly by itself
  // (waiting longer each time a new one ends within seconds, up to 30 s)
  let quickFails = 0;
  function comeBack(ended = false) {
    if (!sticky.size || revive) return;
    quickFails = ended && startedAt && Date.now() - startedAt < 10000 ? quickFails + 1 : 0;
    revive = setTimeout(() => { revive = null; if (!child && sticky.size) start(); }, Math.min(30000, 500 * 2 ** quickFails));
  }
  function keep(cmd, args = {}) {
    sticky.set(cmd, args);
    return call(cmd, args);
  }
  function on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(fn);
  }

  function call(cmd, args = {}, { timeout } = {}) {
    if (idleTimer) { clearTimer(idleTimer); idleTimer = null; }
    if (!child) start();
    counts[cmd] = (counts[cmd] || 0) + 1;
    const id = ++seq;
    const began = Date.now();
    const limit = timeout || timeoutMs;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Windows took too long to answer (${cmd}).`));
        replaceStuck(cmd, limit);
      }, limit);
      pending.set(id, {
        resolve: v => {
          clearTimeout(timer);
          const took = Date.now() - began;
          if (took >= slowMs) log(`${label}: ${cmd} took ${(took / 1000).toFixed(1)}s (slow)`);
          resolve(v);
        },
        reject: e => { clearTimeout(timer); reject(e); },
      });
      try {
        child.stdin.write(asciiJson({ id, cmd, args }) + '\n');
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  function stop() {
    const proc = child;
    child = null;
    sticky.clear();
    stopTidy();
    if (idleTimer) { clearTimer(idleTimer); idleTimer = null; }
    if (revive) { clearTimeout(revive); revive = null; }
    failAll('Gel closed its Windows helper.');
    if (!proc) return;
    try { proc.stdin.end(); } catch (_) { /* already closed */ }
    setTimeout(() => { try { proc.kill(); } catch (_) { /* already gone */ } }, 1500);
  }

  const status = () => ({ running: !!child, restarts, lastTrouble, pending: pending.size, since: child ? startedAt : 0, pid: child && child.pid ? child.pid : 0, counts: Object.assign({}, counts), rests });
  return { call, stop, restart, keep, on, status, running: () => !!child };
}

// The two helpers behind one door: each request goes to the right one
function createHelpers(opts = {}) {
  // Each tidies up the memory its start left behind (compiling Gel's Windows code) once it has
  // settled, and every 10 minutes after
  const TIDY = [45_000, 600_000];
  const quick = createHelper(Object.assign({}, opts, { name: 'quick', tidyMs: TIDY }));
  // The slow helper's jobs (wallpaper, colours, pins, app icons, replies) come now and then, so
  // it closes after 2 minutes with nothing to do and starts again when it's next needed
  const slow = createHelper(Object.assign({}, opts, { name: 'slow', idleMs: 120_000, tidyMs: TIDY }));
  // The glass desktop's own (sound outputs, app pictures, brightness, Search): never in the way of
  // a click or of the wallpaper, and only there while they're used
  const glass = createHelper(Object.assign({}, opts, { name: 'glass', idleMs: 120_000, tidyMs: TIDY }));
  const pick = cmd => (cmd.startsWith('glass-') ? glass : QUICK_CMDS.includes(cmd) ? quick : slow);
  // News from Windows (see 'watch' in helper.ps1): while it works, Gel asks less often
  let watching = false;
  let watchAsked = null;
  function startWatching() {
    if (!watchAsked) {
      const log = opts.log || (() => {});
      watchAsked = quick.keep('watch', {})
        .then(r => { watching = !!(r && r.registered); log(`news from Windows: ${watching ? 'on' : 'off'} (${JSON.stringify(r)})`); return watching; })
        .catch(err => { watching = false; watchAsked = null; log(`news from Windows: ${err.message}`); return false; });
    }
    return watchAsked;
  }
  // The island and the animated wallpaper both want to know what's playing and whether a
  // window covers the screen. Asked within moments of each other, one look answers both.
  const now = opts.now || Date.now;
  const empty = a => !a || (typeof a === 'object' && !Object.keys(a).length);
  const covered = { at: 0, value: null, asking: null };
  const COVERED_SHARE_MS = 1000;
  // News that windows changed: an answer from before it isn't used again
  const fresh = () => { covered.at = 0; covered.asking = null; };
  quick.on('covered-maybe', fresh);
  quick.on('windows-changed', fresh);
  function shareCovered(args, o) {
    if (covered.asking) return covered.asking;
    if (covered.at && now() - covered.at < COVERED_SHARE_MS) return Promise.resolve(covered.value);
    const asking = quick.call('covered', args, o)
      .then(v => { if (covered.asking === asking) { covered.at = now(); covered.value = v; } return v; })
      .finally(() => { if (covered.asking === asking) covered.asking = null; });
    covered.asking = asking;
    return asking;
  }
  // What's playing: Windows sends a song's cover only the first time it's asked about that song,
  // so the cover is kept here and given to each caller that doesn't have it yet
  const MEDIA_SHARE_MS = 1200;
  const media = { at: 0, value: null, asking: null, key: '', cover: null };
  const mediaListeners = [];
  const withCover = (m, known) => {
    if (!m || typeof m !== 'object') return m;
    const out = Object.assign({}, m);
    if (out.key && out.key !== known && media.key === out.key && media.cover) out.cover = media.cover;
    return out;
  };
  function shareMedia(args, o) {
    const known = args && typeof args.known === 'string' ? args.known : '';
    if (!media.asking && media.at && now() - media.at < MEDIA_SHARE_MS) return Promise.resolve(withCover(media.value, known));
    if (!media.asking) {
      // (a page starting afresh, for a song whose cover wasn't ready before, asks for it again)
      const asking = quick.call('media', { known: !known && !media.cover ? '' : media.key }, o).then(r => {
        const m = r && typeof r === 'object' ? Object.assign({}, r) : r;
        if (m && typeof m === 'object') {
          const key = m.state !== 'none' && m.key ? m.key : '';
          if (key !== media.key) { media.key = key; media.cover = null; }
          if (m.cover) media.cover = m.cover;
          delete m.cover;
        }
        media.at = now();
        media.value = m;
        for (const fn of mediaListeners) { try { fn(withCover(m, '')); } catch (_) { /* a listener's own trouble */ } }
        return m;
      }).finally(() => { if (media.asking === asking) media.asking = null; });
      media.asking = asking;
    }
    return media.asking.then(m => withCover(m, known));
  }
  function call(cmd, args, o) {
    if (cmd === 'covered' && empty(args)) return shareCovered(args, o);
    if (cmd === 'media' && (empty(args) || Object.keys(args).every(k => k === 'known'))) return shareMedia(args, o);
    return pick(cmd).call(cmd, args, o);
  }
  return {
    startWatching,
    watching: () => watching && quick.running(),
    call,
    // The slow helper may be resting: have it ready for something about to be asked of it
    warm: () => slow.call('ping').then(() => true, () => false),
    // Each new look at what's playing (whoever asked), with the song's cover
    onMedia: fn => { mediaListeners.push(fn); },
    keep: (cmd, args) => pick(cmd).keep(cmd, args),
    on: (event, fn) => quick.on(event, fn),
    stop() { watching = false; watchAsked = null; quick.stop(); slow.stop(); glass.stop(); },
    restart(why) { quick.restart(why); slow.restart(why); if (glass.running()) glass.restart(why); },
    status: () => Object.assign({ quick: quick.status(), slow: slow.status() }, glass.running() ? { glass: glass.status() } : {}),
    running: () => quick.running() || slow.running() || glass.running(),
  };
}

module.exports = { createHelper, createHelpers, asciiJson, QUICK_CMDS };
