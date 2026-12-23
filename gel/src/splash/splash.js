/* Gel's loading screen (the first thing on the page): the brush paints Gel's icon while Gel gets
   ready behind it. It goes once the painting is done and Gel is ready. A click or a key skips it,
   and it can't get stuck: after 7 seconds it goes whatever happens, and the page's own styles clear
   it after 9 even if none of this runs. */
(function () {
  'use strict';
  const el = document.getElementById('splash');
  if (!el) return;
  const LEAVE = 420, LIMIT = 7000;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let canvas = el.querySelector('canvas');
  let painted = false, ready = false, skip = false, gone = false;
  let worker = null, painter = null, loop = 0;

  const view = () => ({ width: window.innerWidth, height: window.innerHeight, ratio: Math.min(1.5, window.devicePixelRatio || 1) });
  function resized() {
    if (worker) { try { worker.postMessage(Object.assign({ resize: true }, view())); } catch (_) { /* it keeps its size */ } }
    else if (painter) { const v = view(); painter.size(v.width, v.height, v.ratio); }
  }
  function leave() {
    if (gone) return;
    gone = true;
    window.removeEventListener('resize', resized);
    window.removeEventListener('pointerdown', hurry);
    window.removeEventListener('keydown', hurry);
    clearTimeout(limit);
    el.classList.add('leaving');
    setTimeout(() => {
      if (worker) worker.terminate();
      cancelAnimationFrame(loop);
      worker = painter = null;
      el.remove();
    }, LEAVE);
  }
  const check = () => { if (ready && (painted || skip)) leave(); };
  function hurry() { skip = true; check(); }
  const done = () => { painted = true; check(); };
  const limit = setTimeout(leave, LIMIT);
  window.addEventListener('resize', resized);
  window.addEventListener('pointerdown', hurry);
  window.addEventListener('keydown', hurry);

  // Gel is ready once its own scripts have run (boot.js says so) and it has been drawn. Not 'load':
  // that also waits for theme fonts from the internet, which may be slow or not come at all.
  let showing;
  const first = new Promise(r => { showing = r; });
  // Its first frame is drawn: two more of the page's own and it's on the screen
  const shown = () => requestAnimationFrame(() => requestAnimationFrame(showing));
  (window.Gel = window.Gel || {}).painting = { by: '', first, ready: () => requestAnimationFrame(() => requestAnimationFrame(() => { ready = true; check(); })) };

  const picture = async src => { const img = new window.Image(); img.src = src; await img.decode(); return img; };
  async function paintHere() {
    const [art, brush] = await Promise.all([picture('splash/art.webp'), picture('splash/brush.webp')]);
    if (gone) return;
    window.Gel.painting.by = 'page';
    shown();
    const surface = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    painter = window.Gel.splash.painter(Object.assign({ canvas, art, brush, surface, calm }, view()));
    let last = 0;
    const frame = now => {
      if (!painter) return;
      if (painter.step(last ? Math.min(100, Math.max(1, now - last)) : 16)) done();
      last = now;
      loop = requestAnimationFrame(frame);
    };
    loop = requestAnimationFrame(frame);
  }
  // The worker couldn't: the page paints it itself (done: the pictures are missing, so there's nothing to wait for)
  function instead(given) {
    if (worker) { worker.terminate(); worker = null; }
    if (given) fresh();
    if (!gone) paintHere().catch(() => { showing(); done(); });
  }
  let given = false;
  try {
    worker = new Worker('splash/worker.js');
    worker.onmessage = e => { if (e.data && e.data.started) { window.Gel.painting.by = 'worker'; shown(); } else if (e.data && e.data.done) done(); else if (e.data && e.data.failed && worker) instead(true); };
    worker.onerror = () => { if (worker) instead(given); };
    const off = canvas.transferControlToOffscreen();
    given = true;
    worker.postMessage(Object.assign({ canvas: off, calm }, view()), [off]);
  } catch (_) { instead(given); }
  // A canvas that has been handed to a worker can't be drawn on here any more
  function fresh() { const next = document.createElement('canvas'); canvas.replaceWith(next); canvas = next; }
})();
