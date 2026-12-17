// Talks to desktop/helper.ps1, a hidden PowerShell that does the Windows-only work for Gel's
// Desktop section: wallpaper, colours, taskbar settings and placing the animated wallpaper.
// One helper stays open while Gel needs it, so each request only takes a moment.

const { spawn } = require('child_process');
const path = require('path');

// Only plain ASCII goes down the pipe, so folder names with accents survive any code page.
const asciiJson = obj => JSON.stringify(obj).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

function createHelper({ script = path.join(__dirname, 'helper.ps1'), dataDir = '', spawnImpl = spawn, timeoutMs = 30000, slowMs = 5000, log = () => {} } = {}) {
  let child = null;
  let buf = '';
  let errTail = '';
  let seq = 0;
  const pending = new Map();

  function failAll(message) {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  }

  function onLine(line) {
    if (!line) return;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { log(`helper said: ${line.slice(0, 200)}`); return; }
    if (msg.ready) return;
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
      log(`helper stopped (${why})${detail ? `: ${detail}` : ''}`);
      failAll(detail ? `Windows' helper stopped: ${detail}` : "Windows' helper stopped unexpectedly.");
    };
    proc.on('error', err => gone(err.message));
    proc.on('exit', code => gone(`exit ${code}`));
    if (proc.stdin && proc.stdin.on) proc.stdin.on('error', () => { /* the exit handler reports it */ });
  }

  // A helper that stops answering holds up everything after it (requests are answered in
  // turn), so it is ended and the next request starts a fresh one
  function replaceStuck(cmd, ms) {
    const proc = child;
    if (!proc) return;
    child = null;
    log(`helper stuck on ${cmd} for ${Math.round(ms / 1000)}s; starting a new one`);
    failAll(`Windows' helper got stuck (${cmd}); Gel is starting it again.`);
    try { proc.kill(); } catch (_) { /* already gone */ }
  }

  function call(cmd, args = {}, { timeout } = {}) {
    if (!child) start();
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
          if (took >= slowMs) log(`helper: ${cmd} took ${(took / 1000).toFixed(1)}s (slow)`);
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
    failAll('Gel closed its Windows helper.');
    if (!proc) return;
    try { proc.stdin.end(); } catch (_) { /* already closed */ }
    setTimeout(() => { try { proc.kill(); } catch (_) { /* already gone */ } }, 1500);
  }

  return { call, stop, running: () => !!child };
}

module.exports = { createHelper, asciiJson };
