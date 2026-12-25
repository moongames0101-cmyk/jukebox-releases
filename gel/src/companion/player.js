/* Shows Yui on a canvas: the frame she's on, a little hop, lean or squash on top of it, and her
   hearts and Zs. Used by the desktop window and by the preview in Gel. */
(function (root) {
  'use strict';
  const KEEP = 40; // frames kept ready, at the size they're shown

  function createPlayer({ canvas, actor, base, scale = 0.4, dpr = 1, onDraw = () => {} }) {
    const { FRAMES, VIEW } = root.Gel.yui;
    const ctx = canvas.getContext('2d');
    const kept = new Map();
    let shown = 0, k = 1, dirty = true, swing = 0, swingTo = 0, running = false, timer = 0, raf = 0, last = 0, ghost = '';

    function size(s, ratio) {
      scale = s; dpr = ratio; k = s * ratio;
      canvas.width = Math.ceil(VIEW.w * k); canvas.height = Math.ceil(VIEW.h * k);
      canvas.style.width = `${VIEW.w * s}px`; canvas.style.height = `${VIEW.h * s}px`;
      for (const e of kept.values()) if (e.bmp) e.bmp.close();
      kept.clear(); shown = 0; dirty = true;
    }
    function load(n) {
      let e = kept.get(n);
      if (e) { kept.delete(n); kept.set(n, e); return e; }
      e = { bmp: null }; kept.set(n, e);
      const f = FRAMES[n - 1], img = new Image();
      img.src = `${base}${f.file}`;
      const w = Math.max(1, Math.round(f.w * k)), h = Math.max(1, Math.round(f.h * k));
      img.decode().then(() => createImageBitmap(img, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })).then(b => { if (kept.get(n) === e) { e.bmp = b; if (n === actor.frame) dirty = true; } else b.close(); }).catch(() => { if (kept.get(n) === e) kept.delete(n); });
      while (kept.size > KEEP) { const [old, x] = kept.entries().next().value; if (old === shown) { kept.delete(old); kept.set(old, x); continue; } kept.delete(old); if (x.bmp) x.bmp.close(); }
      return e;
    }
    const heart = r => { ctx.beginPath(); ctx.moveTo(0, r * 0.9); ctx.bezierCurveTo(-r * 1.5, -r * 0.1, -r * 0.85, -r * 1.15, 0, -r * 0.35); ctx.bezierCurveTo(r * 0.85, -r * 1.15, r * 1.5, -r * 0.1, 0, r * 0.9); ctx.closePath(); };
    function draw() {
      const now = load(actor.frame); if (now.bmp) shown = actor.frame;
      const e = kept.get(shown), f = FRAMES[shown - 1]; if (!e || !e.bmp) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
      const place = () => {
        ctx.setTransform(k, 0, 0, k, VIEW.cx * k, (VIEW.floor - actor.hop) * k);
        if (swing) { const px = f.hx - VIEW.cx, py = f.hy - VIEW.floor; ctx.translate(px, py); ctx.rotate(swing * 0.24); ctx.translate(-px, -py); }
        ctx.transform(1 + actor.squash * 0.05, 0, -actor.lean * 0.03, 1 - actor.squash * 0.06, 0, 0);
      };
      place();
      ctx.drawImage(e.bmp, f.x - VIEW.cx, f.y - VIEW.floor, f.w, f.h);
      for (const b of actor.bits) {
        ctx.save(); ctx.translate(f.hx - VIEW.cx + b.x, f.hy - VIEW.floor + b.y); ctx.rotate(b.spin + Math.sin(b.t * 3) * 0.12);
        const p = b.t / b.life; ctx.globalAlpha = Math.min(1, b.t * 6) * Math.min(1, (1 - p) * 2.4);
        if (b.kind === 'heart') { heart(b.size * (0.6 + 0.4 * Math.min(1, b.t * 5))); ctx.fillStyle = b.pale ? '#ffb3d6' : '#ff5f9e'; ctx.fill(); ctx.lineWidth = 2.4; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke(); } else { ctx.font = `800 ${b.size}px "Segoe UI", system-ui, sans-serif`; ctx.lineWidth = 6; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(40,20,64,.85)'; ctx.strokeText('Z', 0, 0); ctx.fillStyle = '#f3e4ff'; ctx.fillText('Z', 0, 0); }
        ctx.restore();
      }
      onDraw(f);
    }
    // One look at her: move her on, and draw only when something changed
    function look(dt) {
      for (let left = Math.min(dt, 0.5); left > 0; left -= 0.1) actor.step(Math.min(0.1, left));
      swing += (swingTo - swing) * (1 - Math.exp(-dt * 10)); if (Math.abs(swing) < 0.004 && !swingTo) swing = 0;
      for (const n of actor.ahead(7)) load(n);
      const pic = `${actor.frame} ${actor.hop.toFixed(1)} ${actor.squash.toFixed(3)} ${actor.lean.toFixed(3)} ${swing.toFixed(3)}`;
      if (dirty || pic !== ghost || actor.bits.length) { ghost = pic; dirty = false; draw(); }
    }
    function next() {
      if (!running) return;
      const fps = swing || swingTo ? 60 : actor.fps;
      if (fps >= 60) {
        // Normally with the screen's own pictures. If those stop coming she still carries on by the
        // clock, so what she's doing (and what a click started) never stands still halfway.
        raf = requestAnimationFrame(t => { clearTimeout(timer); frame(t); });
        timer = setTimeout(() => { cancelAnimationFrame(raf); frame(performance.now()); }, 300);
      } else timer = setTimeout(() => frame(performance.now()), 1000 / fps);
    }
    function frame(t) {
      if (!running) return;
      const dt = (t - last) / 1000;
      if (dt > 0.0145 || dt < 0) { last = t; look(Math.max(0, dt)); }
      next();
    }
    // Windows started its graphics afresh and took the canvas with it: everything is drawn again
    canvas.addEventListener('contextrestored', () => size(scale, dpr));
    size(scale, dpr);
    return {
      size, look, draw,
      get running() { return running; },
      swing(v) { swingTo = v; },
      start() { if (running) return; running = true; last = performance.now(); next(); },
      stop() { running = false; clearTimeout(timer); cancelAnimationFrame(raf); },
      // Straight away, instead of at the next slow look (she's been clicked, or told something)
      nudge() { if (!running) return; clearTimeout(timer); cancelAnimationFrame(raf); next(); },
      // Is this spot of the canvas (in its own CSS pixels) on her?
      touches(x, y) {
        const f = FRAMES[(shown || 1) - 1], c = VIEW.cell, col = Math.floor(x / scale / c), row = Math.floor((y / scale + actor.hop) / c), cols = Math.ceil(VIEW.w / c);
        if (col < 0 || row < 0 || col >= cols || y / scale > VIEW.h) return false;
        if (!f.bits) f.bits = atob(f.mask);
        const i = row * cols + col; return !!(f.bits.charCodeAt(i >> 3) & (1 << (i & 7)));
      },
      face() { const f = FRAMES[(shown || 1) - 1]; return { x: f.hx * scale, y: (f.hy - actor.hop) * scale, top: (f.y - actor.hop) * scale, r: VIEW.head * scale }; },
      frames: () => kept.size,
    };
  }
  (root.Gel = root.Gel || {}).yui = Object.assign(root.Gel.yui || {}, { createPlayer });
})(self);
