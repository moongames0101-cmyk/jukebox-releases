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
const QUICK_CMDS = ['ping', 'covered', 'media', 'media-control', 'volume', 'taskbar-state', 'taskbar-hide', 'windows', 'focus',
  'close-window', 'minimize', 'hook-state', 'keys', 'foreground', 'launch', 'launch-app', 'watch'];

function createHelper({ script = path.join(__dirname, 'helper.ps1'), dataDir = '', spawnImpl = spawn, timeoutMs = 30000, slowMs = 5000, log = () => {}, name = '' } = {}) {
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

  function failAll(message) {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  }

  function onLine(line) {
    if (!line) return;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { log(`${label} said: ${line.slice(0, 200)}`); return; }
    if (msg.ready) return;
    if (msg.event) {
      for (const fn of listeners.get(msg.event) || []) { try { fn(msg.data); } catch (err) { log(`${label}: ${err.message}`); } }
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || 'Windows said no.'));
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
    if (revive) { clearTimeout(revive); revive = null; }
    failAll('Gel closed its Windows helper.');
    if (!proc) return;
    try { proc.stdin.end(); } catch (_) { /* already closed */ }
    setTimeout(() => { try { proc.kill(); } catch (_) { /* already gone */ } }, 1500);
  }

  const status = () => ({ running: !!child, restarts, lastTrouble, pending: pending.size, since: child ? startedAt : 0, pid: child && child.pid ? child.pid : 0, counts: Object.assign({}, counts) });
  return { call, stop, restart, keep, on, status, running: () => !!child };
}

// The two helpers behind one door: each request goes to the right one
function createHelpers(opts = {}) {
  const quick = createHelper(Object.assign({}, opts, { name: 'quick' }));
  const slow = createHelper(Object.assign({}, opts, { name: 'slow' }));
  const pick = cmd => (QUICK_CMDS.includes(cmd) ? quick : slow);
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
  return {
    startWatching,
    watching: () => watching && quick.running(),
    call: (cmd, args, o) => pick(cmd).call(cmd, args, o),
    keep: (cmd, args) => pick(cmd).keep(cmd, args),
    on: (event, fn) => quick.on(event, fn),
    stop() { watching = false; watchAsked = null; quick.stop(); slow.stop(); },
    restart(why) { quick.restart(why); slow.restart(why); },
    status: () => ({ quick: quick.status(), slow: slow.status() }),
    running: () => quick.running() || slow.running(),
  };
}

module.exports = { createHelper, createHelpers, asciiJson, QUICK_CMDS };
