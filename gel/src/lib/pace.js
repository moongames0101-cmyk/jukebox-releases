/* How often Gel's window moves what's in its background. Its panels are frosted glass, so every
   time the lights behind them move, everything on top has to be blurred and drawn again. The
   browser would do that as often as the monitor can show it (60 to 240 times a second) for lights
   that drift two pixels a second. So they're moved once a second instead, which can't be told
   apart. What's scrolled out of sight doesn't move, and while you're using another window nothing
   in Gel's moves at all. */
(function (root) {
  const SLOW = ['drift-a', 'drift-b', 'drift-c', 'd-drift-a', 'd-drift-b', 'd-drift-c', 'gel-aurora'];
  const STEP_MS = 1000;
  const REST_MS = 1500; // away from Gel's window for this long before it goes quiet

  function createPace({ animations, seen = () => true, focused, hidden, now, tell = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let timer = null, soon = null, resting = false, last = 0;
    let held = [];
    const unseen = new Set();
    const endless = a => { try { return a.effect.getTiming().iterations === Infinity; } catch (_) { return false; } };
    function step() {
      const t = now(), dt = Math.min(2000, t - last); last = t;
      timer = setTimer(step, STEP_MS);
      for (const a of animations()) {
        if (!SLOW.includes(a.animationName)) {
          if (!endless(a)) continue;
          if (!seen(a)) { if (a.playState === 'running') { unseen.add(a); a.pause(); } } else if (unseen.delete(a)) a.play();
          continue;
        }
        if (a.playState === 'running') a.pause();
        a.currentTime = (Number(a.currentTime) || 0) + dt;
      }
    }
    function rest(on) {
      if (on === resting) return;
      resting = on;
      if (on) {
        clearTimer(timer); timer = null;
        held = animations().filter(a => a.playState === 'running' && endless(a));
        held.forEach(a => a.pause());
      } else {
        held.forEach(a => { try { a.play(); } catch (_) { /* gone meanwhile */ } });
        held = []; last = now(); step();
      }
      tell(on);
    }
    // Gel's window came to the front, went to the back, or was hidden or shown
    function changed() {
      if (soon) { clearTimer(soon); soon = null; }
      const use = focused() && !hidden();
      if (use) rest(false); else if (!resting) soon = setTimer(() => { soon = null; if (!(focused() && !hidden())) rest(true); }, REST_MS);
    }
    return { start() { last = now(); step(); changed(); }, changed, get resting() { return resting; } };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { createPace }; return; }
  const pace = createPace({
    animations: () => document.getAnimations(),
    seen: a => { const t = a.effect && a.effect.target; if (!t) return true; const r = t.getBoundingClientRect(); return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth; },
    focused: () => document.hasFocus(), hidden: () => document.hidden, now: () => performance.now(),
    tell: on => { document.documentElement.classList.toggle('resting', on); window.dispatchEvent(new CustomEvent('gel:rest', { detail: on })); },
  });
  for (const ev of ['focus', 'blur']) window.addEventListener(ev, pace.changed);
  document.addEventListener('visibilitychange', pace.changed);
  (root.Gel = root.Gel || {}).pace = pace;
  pace.start();
})(typeof window !== 'undefined' ? window : globalThis);
