// Gel's pulse: are Gel's windows really being drawn?
//
// Everything Gel shows goes through one graphics process that Electron runs beside it. If that
// ends (a graphics driver starting afresh, a screen going, Windows short of memory), Electron
// starts another and nobody notices. But if Electron isn't told it ended, or it hangs, Gel's
// windows stand still: clicks still arrive and Gel still answers, yet nothing on the screen
// changes, so it looks as if no button works. (Up to 1.3.83 Gel's own Windows helpers could keep
// Electron from being told; see GelPipes in helper.ps1.)
//
// So every 2 seconds this looks whether the graphics process is really there, and the windows say
// every 10 seconds whether they got a new picture. When something is wrong:
//   1. gone without Electron knowing: the helpers are started afresh, which lets Electron notice
//   2. there, but no pictures while you're using the PC: it's ended, so Electron starts another
//   3. neither helped: Gel starts itself afresh, at most once every half an hour
const fs = require('fs');
const path = require('path');

const LOOK_MS = 2000;
const ASK_MS = 10000;               // which process it is: asked this often (looking is cheaper)
const NOTICE_MS = 5000;             // how long Electron gets to notice by itself
const BACK_MS = 12000;              // and to be back once it has
const DRAWN_MS = 25000;             // how long the windows get to be drawn again
const STILL_MS = 9000;              // no pictures for this long, in at least two answers
const AGAIN_MS = 30 * 60 * 1000;
const NOTE = 'gel-graphics.json';

function createPulse({ dataDir, graphicsPid, running, here = () => true, letGo, endGraphics, restartGel, log = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null, on = false;
  let pid = 0, askedAt = -Infinity, goneAt = 0;
  let step = null;                  // { what: 'letgo' | 'ended', at }: what's being tried
  let stillAt = 0, stills = 0;
  const file = path.join(dataDir, NOTE);

  function ask() { askedAt = now(); try { pid = Number(graphicsPid()) || 0; } catch (_) { pid = 0; } return pid; }
  const there = p => { try { return !!p && !!running(p); } catch (_) { return true; } };
  function fresh() { stillAt = 0; stills = 0; }

  function afresh(why) {
    step = null; fresh(); goneAt = 0;
    let last = 0; try { last = Number(JSON.parse(fs.readFileSync(file, 'utf8')).at) || 0; } catch (_) { last = 0; }
    if (last && now() - last < AGAIN_MS && now() >= last) { log(`graphics: ${why}; Gel started afresh for this a moment ago, so not again for now`); gaveUp = now(); return; }
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ at: now(), why })); } catch (_) { /* best effort */ }
    log(`graphics: ${why}; starting Gel afresh`);
    gaveUp = now();
    restartGel(why);
  }
  let gaveUp = -Infinity;

  function look() {
    timer = null;
    if (!on) return;
    try { check(); } catch (err) { log(`graphics: ${err.message}`); }
    timer = setTimer(look, LOOK_MS);
  }
  function check() {
    const t = now();
    if (t - gaveUp < AGAIN_MS) return;
    if (!pid || t - askedAt >= ASK_MS) ask();
    if (there(pid)) {
      if (goneAt || (step && step.what === 'letgo')) { if (step && step.what === 'letgo') { log('graphics: back'); step = null; } goneAt = 0; }
      if (step && step.what === 'ended' && !here()) step.at = t; // nobody to draw for
      if (step && step.what === 'ended' && t - step.at > DRAWN_MS) afresh('the windows still get no new pictures');
      return;
    }
    // Not there: Electron may already have another
    const was = pid;
    if (ask() && pid !== was && there(pid)) { goneAt = 0; return; }
    if (!was && !pid) { if (step && t - step.at > BACK_MS) afresh("the graphics process didn't come back"); return; }
    if (!goneAt) { goneAt = t; return; }
    if (!step && t - goneAt >= NOTICE_MS) {
      log("graphics: Gel's graphics process has gone and Gel wasn't told; closing the helpers so it notices");
      step = { what: 'letgo', at: t };
      letGo();
    } else if (step && t - step.at > BACK_MS) afresh("the graphics process didn't come back");
  }

  // A window's answer: did it get a new picture just now?
  function drew(ok) {
    if (!on) return;
    if (ok) { fresh(); if (step && step.what === 'ended') { log('graphics: windows are being drawn again'); step = null; } return; }
    if (!here()) { fresh(); return; }
    const t = now();
    if (t - gaveUp < AGAIN_MS) return;
    stills++;
    if (!stillAt) { stillAt = t; return; }
    if (step || t - stillAt < STILL_MS || stills < 2) return;
    const p = ask();
    if (!there(p)) return; // gone: the look every 2 seconds sees to that
    log("graphics: Gel's windows get no new pictures; replacing the graphics process");
    step = { what: 'ended', at: t }; fresh();
    endGraphics(p);
  }

  return {
    start() { if (on) return; on = true; timer = setTimer(look, LOOK_MS); },
    stop() { on = false; if (timer) { clearTimer(timer); timer = null; } },
    drew, fresh,
  };
}

module.exports = { createPulse, LOOK_MS };
