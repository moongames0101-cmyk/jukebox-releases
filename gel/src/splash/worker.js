/* Paints Gel's loading screen away from the page, so it stays smooth while the page loads Gel. */
/* global importScripts, OffscreenCanvas */
importScripts('paint.js');
let painter = null;
// Its own pictures, straight from Gel's files: waiting for the page to hand them over would mean
// waiting for Gel to finish loading, which is what the painting is there to cover
const picture = async src => createImageBitmap(await (await fetch(src)).blob());
self.onmessage = async e => {
  const m = e.data;
  if (m.resize) {
    if (painter) painter.size(m.width, m.height, m.ratio); else self.late = m;
    return;
  }
  try {
    const [art, brush] = await Promise.all([picture('art.webp'), picture('brush.webp')]);
    painter = self.Gel.splash.painter(Object.assign({ art, brush, surface: (w, h) => new OffscreenCanvas(w, h) }, m, self.late || {}));
  } catch (_) { self.postMessage({ failed: true }); return; }
  let last = 0, told = false;
  const frame = now => {
    const done = painter.step(last ? Math.min(100, Math.max(1, now - last)) : 16);
    if (!last) self.postMessage({ started: true });
    last = now;
    if (done && !told) { told = true; self.postMessage({ done: true }); }
    self.requestAnimationFrame(frame);
  };
  self.requestAnimationFrame(frame);
};
