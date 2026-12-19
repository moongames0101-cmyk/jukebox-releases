/* Gel's wallpaper painter. Draws a desktop picture in a theme's colours at any size: the same code
   paints the little cards, the preview and the full-size wallpaper, so what you see is what you get. */
(function (root) {
  const C = root.Gel.color;
  const G = root.Gel.glyphs;
  const D = root.Gel.desktop;
  const TAU = Math.PI * 2;

  // ---------- Small helpers ----------
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  const rgba = (h, a) => { const { r, g, b } = C.hexToRgb(h); return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a))})`; };
  const hex = h => '#' + h;
  const mix = C.mix;
  const between = (r, lo, hi) => lo + (hi - lo) * r();

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  function vgrad(ctx, W, H, stops) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    for (const [o, col] of stops) g.addColorStop(o, col);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  function glow(ctx, x, y, r, color, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(color, a));
    g.addColorStop(0.45, rgba(color, a * 0.45));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  let noiseTile = null;
  function grain(ctx, W, H, amount) {
    if (!noiseTile) {
      noiseTile = makeCanvas(160, 160);
      const n = noiseTile.getContext('2d');
      const img = n.createImageData(160, 160);
      const r = rng(99);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.round(r() * 255);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      n.putImageData(img, 0, 0);
    }
    ctx.save();
    ctx.globalAlpha = amount;
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = ctx.createPattern(noiseTile, 'repeat');
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // Draws one of Gel's emblems (24×24 paths) at x, y with the given size.
  function drawGlyph(ctx, id, x, y, size, fill, alpha) {
    const g = G.GLYPHS[id] || G.GLYPHS.gel;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 24, size / 24);
    for (const p of g.paths) {
      ctx.save();
      const m = p.t && /rotate\(([-\d.]+) ([-\d.]+) ([-\d.]+)\)/.exec(p.t);
      if (m) { ctx.translate(+m[2], +m[3]); ctx.rotate(+m[1] * Math.PI / 180); ctx.translate(-m[2], -m[3]); }
      ctx.globalAlpha = (alpha == null ? 1 : alpha) * (p.o || 1);
      ctx.fillStyle = fill;
      ctx.fill(new Path2D(p.d), p.r === 'evenodd' ? 'evenodd' : 'nonzero');
      ctx.restore();
    }
    ctx.restore();
  }

  function stars(ctx, W, top, H, r, k, count, scale) {
    for (let i = 0; i < count; i++) {
      const x = r() * W;
      const y = r() * top;
      const big = r() < 0.08;
      const rad = (big ? between(r, 1.2, 2.2) : between(r, 0.4, 1.2)) * scale;
      ctx.fillStyle = rgba(r() < 0.8 ? 'FFFFFF' : mix('FFFFFF', k.accent2, 0.5), between(r, 0.25, 0.9) * (1 - y / (top * 1.4)));
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, TAU);
      ctx.fill();
      if (big) glow(ctx, x, y, rad * 6, 'FFFFFF', 0.18);
    }
  }

  // A rolling hill: returns its height at any x, so trees and emblems can stand on it
  function hillFn(W, baseY, amp, r) {
    const f1 = between(r, 0.6, 1.4), f2 = between(r, 1.8, 3.2), f3 = between(r, 4, 7);
    const p1 = r() * TAU, p2 = r() * TAU, p3 = r() * TAU;
    return x => {
      const u = x / W;
      return baseY - amp * (0.6 * Math.sin(u * f1 * Math.PI + p1) + 0.3 * Math.sin(u * f2 * Math.PI + p2) + 0.1 * Math.sin(u * f3 * Math.PI + p3));
    };
  }
  function tracePath(ctx, W, H, fy) {
    const step = Math.max(4, W / 240);
    ctx.beginPath();
    ctx.moveTo(-10, H + 10);
    for (let x = -10; x <= W + 10; x += step) ctx.lineTo(x, fy(x));
    ctx.lineTo(W + 10, H + 10);
    ctx.closePath();
  }
  function hillPath(ctx, W, H, baseY, amp, r) {
    const fy = hillFn(W, baseY, amp, r);
    tracePath(ctx, W, H, fy);
    return fy;
  }
  function tree(ctx, x, y, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x - h * 0.04, y - h * 0.2, h * 0.08, h * 0.25);
    for (let i = 0; i < 3; i++) {
      const w = h * (0.42 - i * 0.1), top = y - h * (0.42 + i * 0.22), bottom = y - h * (0.1 + i * 0.22);
      ctx.beginPath();
      ctx.moveTo(x, top - h * 0.14);
      ctx.lineTo(x + w / 2, bottom);
      ctx.lineTo(x - w / 2, bottom);
      ctx.closePath();
      ctx.fill();
    }
  }

  // ---------- Gel the jelly ----------
  const JELLY_BODY = (() => { const d = G.GLYPHS.jelly.paths[0].d; return d.slice(0, d.indexOf('z') + 1); })();
  function mascot(ctx, cx, cy, size, k) {
    ctx.save();
    ctx.save();
    ctx.filter = `blur(${Math.max(1, size * 0.03)}px)`;
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + size * 0.42, size * 0.33, size * 0.05, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.translate(cx - size / 2, cy - size / 2);
    ctx.scale(size / 24, size / 24);
    const body = new Path2D(JELLY_BODY);
    const g = ctx.createLinearGradient(4, 2, 20, 22);
    g.addColorStop(0, hex(mix(k.accent, 'FFFFFF', 0.3)));
    g.addColorStop(0.5, hex(k.accent));
    g.addColorStop(1, hex(mix(k.accent, k.accent2, 0.65)));
    ctx.fillStyle = g;
    ctx.fill(body);
    ctx.save();
    ctx.clip(body);
    const hl = ctx.createRadialGradient(9, 8, 0, 9, 8, 11);
    hl.addColorStop(0, 'rgba(255,255,255,.42)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    ctx.fillRect(0, 0, 24, 24);
    const rim = ctx.createLinearGradient(0, 14, 0, 22);
    rim.addColorStop(0, 'rgba(255,255,255,0)');
    rim.addColorStop(1, rgba(k.accent2, 0.5));
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, 24, 24);
    ctx.restore();
    ctx.lineWidth = 0.22;
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.stroke(body);
    const eye = mix(k.deep, '000000', 0.35);
    for (const ex of [9.2, 14.8]) {
      ctx.fillStyle = hex(eye);
      ctx.beginPath(); ctx.ellipse(ex, 13.9, 1.35, 1.75, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(ex + 0.42, 13.25, 0.45, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = rgba(mix(k.accent, 'FF2E6E', 0.5), 0.45);
    for (const ex of [7.3, 16.7]) { ctx.beginPath(); ctx.ellipse(ex, 15.7, 1.05, 0.6, 0, 0, TAU); ctx.fill(); }
    ctx.strokeStyle = hex(eye);
    ctx.lineWidth = 0.45;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(10.7, 16.5); ctx.quadraticCurveTo(12, 17.7, 13.3, 16.5); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    ctx.beginPath(); ctx.ellipse(8.4, 6.9, 2.1, 1.05, -0.55, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function bubble(ctx, x, y, rad, color, light) {
    ctx.save();
    const g = ctx.createRadialGradient(x - rad * 0.3, y - rad * 0.3, rad * 0.1, x, y, rad);
    g.addColorStop(0, rgba(color, 0.05));
    g.addColorStop(0.85, rgba(color, light ? 0.22 : 0.14));
    g.addColorStop(1, rgba(color, light ? 0.5 : 0.4));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, TAU); ctx.fill();
    ctx.strokeStyle = rgba(color, 0.6);
    ctx.lineWidth = Math.max(1, rad * 0.06);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.beginPath(); ctx.ellipse(x - rad * 0.38, y - rad * 0.42, rad * 0.22, rad * 0.12, -0.7, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function orb(ctx, x, y, rad, a, b) {
    const g = ctx.createRadialGradient(x - rad * 0.35, y - rad * 0.4, rad * 0.05, x, y, rad);
    g.addColorStop(0, hex(mix(a, 'FFFFFF', 0.55)));
    g.addColorStop(0.45, hex(a));
    g.addColorStop(1, hex(b));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, TAU); ctx.fill();
  }

  // ---------- The scenes ----------
  function soft(ctx, W, H, k, r, s) {
    const light = D.isLight(k);
    const sc = s || H / 1080;
    vgrad(ctx, W, H, [[0, hex(k.bg)], [1, hex(mix(k.bg, k.deep, 0.75))]]);
    glow(ctx, W * 0.78, H * 0.2, H * 0.95, k.accent, light ? 0.28 : 0.34);
    glow(ctx, W * 0.25, H * 0.98, H * 0.9, k.accent2, light ? 0.26 : 0.26);
    // A soft bloom of overlapping petals of light
    const off = makeCanvas(W, H);
    const o = off.getContext('2d');
    const petals = [
      { x: 0.7, y: 0.52, rx: 0.5, ry: 0.15, rot: -0.55, c: k.accent },
      { x: 0.72, y: 0.5, rx: 0.46, ry: 0.13, rot: 0.12, c: k.accent2 },
      { x: 0.68, y: 0.55, rx: 0.36, ry: 0.11, rot: 0.85, c: mix(k.accent, k.accent2, 0.5) },
      { x: 0.71, y: 0.52, rx: 0.3, ry: 0.09, rot: -1.25, c: mix(k.accent, 'FFFFFF', 0.3) },
    ];
    for (const p of petals) {
      o.save();
      o.translate(p.x * W, p.y * H);
      o.rotate(p.rot);
      const rx = p.rx * H * 1.2, ry = p.ry * H;
      const g = o.createLinearGradient(-rx, 0, rx, 0);
      g.addColorStop(0, rgba(p.c, 0));
      g.addColorStop(0.55, rgba(p.c, light ? 0.5 : 0.55));
      g.addColorStop(1, rgba(p.c, 0.15));
      o.fillStyle = g;
      o.beginPath(); o.ellipse(0, 0, rx, ry, 0, 0, TAU); o.fill();
      o.restore();
    }
    ctx.save();
    ctx.globalCompositeOperation = light ? 'source-over' : 'screen';
    ctx.filter = `blur(${Math.max(2, Math.round(26 * sc))}px)`;
    ctx.drawImage(off, 0, 0);
    ctx.filter = 'none';
    ctx.globalAlpha = 0.4;
    ctx.drawImage(off, 0, 0);
    ctx.restore();
  }

  function glassScene(ctx, W, H, k, r, s, theme) {
    const light = D.isLight(k);
    vgrad(ctx, W, H, [[0, hex(k.bg)], [1, hex(k.deep)]]);
    glow(ctx, W * 0.7, H * 0.32, H * 0.8, k.accent, light ? 0.55 : 0.7);
    glow(ctx, W * 0.92, H * 0.85, H * 0.65, k.accent2, light ? 0.5 : 0.6);
    glow(ctx, W * 0.42, H * 0.95, H * 0.55, mix(k.accent, k.accent2, 0.5), 0.35);
    glow(ctx, W * 0.15, H * 0.05, H * 0.55, k.accent2, light ? 0.25 : 0.22);
    orb(ctx, W * 0.66, H * 0.4, H * 0.15, k.accent, k.accent2);
    orb(ctx, W * 0.87, H * 0.72, H * 0.085, k.accent2, k.accent);
    orb(ctx, W * 0.5, H * 0.8, H * 0.055, mix(k.accent, 'FFFFFF', 0.2), k.accent);
    const blurred = makeCanvas(W, H);
    const b = blurred.getContext('2d');
    b.filter = `blur(${Math.max(2, Math.round(30 * s))}px)`;
    b.drawImage(ctx.canvas, 0, 0);
    const panes = [
      { x: 0.72, y: 0.42, w: 0.3, h: 0.5, rot: -7 },
      { x: 0.86, y: 0.66, w: 0.16, h: 0.27, rot: 9 },
      { x: 0.53, y: 0.69, w: 0.14, h: 0.22, rot: 5 },
    ];
    panes.forEach((p, i) => {
      const pw = p.w * H * 1.25, ph = p.h * H, rad = H * 0.028;
      const shape = () => { ctx.beginPath(); ctx.roundRect(-pw / 2, -ph / 2, pw, ph, rad); };
      ctx.save();
      ctx.translate(p.x * W, p.y * H);
      ctx.rotate(p.rot * Math.PI / 180);
      ctx.shadowColor = `rgba(0,0,0,${light ? 0.12 : 0.35})`;
      ctx.shadowBlur = 40 * s;
      ctx.shadowOffsetY = 18 * s;
      shape();
      ctx.fillStyle = 'rgba(0,0,0,.01)';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      shape();
      ctx.clip();
      const m = ctx.getTransform();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(blurred, 0, 0);
      ctx.fillStyle = light ? 'rgba(255,255,255,.32)' : 'rgba(255,255,255,.07)';
      ctx.fillRect(0, 0, W, H);
      ctx.setTransform(m);
      const sheen = ctx.createLinearGradient(-pw / 2, -ph / 2, pw / 2, ph / 2);
      sheen.addColorStop(0, 'rgba(255,255,255,.22)');
      sheen.addColorStop(0.4, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      if (i === 0 && theme.emblem) {
        const es = H * 0.13;
        ctx.shadowColor = rgba(k.accent, 0.8);
        ctx.shadowBlur = 30 * s;
        drawGlyph(ctx, theme.emblem, -es / 2, -es / 2 - ph * 0.04, es, light ? hex(k.accent) : '#ffffff', 0.92);
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = light ? rgba(k.ink, 0.25) : 'rgba(255,255,255,.28)';
        ctx.beginPath(); ctx.roundRect(-pw * 0.28, ph * 0.22, pw * 0.56, H * 0.012, H * 0.006); ctx.fill();
        ctx.beginPath(); ctx.roundRect(-pw * 0.18, ph * 0.22 + H * 0.025, pw * 0.36, H * 0.012, H * 0.006); ctx.fill();
      }
      ctx.restore();
      ctx.save();
      ctx.translate(p.x * W, p.y * H);
      ctx.rotate(p.rot * Math.PI / 180);
      shape();
      const edge = ctx.createLinearGradient(-pw / 2, -ph / 2, pw / 2, ph / 2);
      edge.addColorStop(0, light ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.5)');
      edge.addColorStop(0.5, light ? 'rgba(255,255,255,.4)' : 'rgba(255,255,255,.12)');
      edge.addColorStop(1, light ? 'rgba(255,255,255,.8)' : 'rgba(255,255,255,.3)');
      ctx.strokeStyle = edge;
      ctx.lineWidth = Math.max(1, 1.6 * s);
      ctx.stroke();
      ctx.restore();
    });
  }

  function auroraScene(ctx, W, H, k, r, s) {
    const light = D.isLight(k);
    vgrad(ctx, W, H, [[0, hex(light ? mix(k.bg, k.accent2, 0.25) : k.deep)], [0.65, hex(k.bg)], [1, hex(mix(k.bg, k.accent2, 0.12))]]);
    if (!light) stars(ctx, W, H * 0.75, H, r, k, Math.round(220 * (W * H) / (1920 * 1080)) + 20, s);
    const off = makeCanvas(W, H);
    const o = off.getContext('2d');
    o.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const bands = [
      { y: 0.2, amp: 0.06, len: 0.36, col: k.accent, a: light ? 0.32 : 0.55, f: 1.6 },
      { y: 0.3, amp: 0.05, len: 0.3, col: k.accent2, a: light ? 0.28 : 0.5, f: 2.4 },
      { y: 0.14, amp: 0.035, len: 0.22, col: mix(k.accent, k.accent2, 0.5), a: light ? 0.2 : 0.35, f: 1.1 },
    ];
    const step = Math.max(2, Math.round(3 * s));
    for (const band of bands) {
      const ph = r() * TAU, ph2 = r() * TAU;
      for (let x = -step; x < W + step; x += step) {
        const u = x / W;
        const top = H * (band.y + Math.sin(u * band.f * TAU + ph) * band.amp + Math.sin(u * 7.3 + ph2) * band.amp * 0.35);
        const len = H * band.len * (0.7 + 0.3 * Math.sin(u * 11 + ph));
        const flick = 0.55 + 0.45 * Math.abs(Math.sin(u * 37 + ph * 3) * Math.sin(u * 13 + ph2));
        const g = o.createLinearGradient(0, top, 0, top + len);
        g.addColorStop(0, rgba(band.col, 0));
        g.addColorStop(0.18, rgba(band.col, band.a * flick));
        g.addColorStop(1, rgba(band.col, 0));
        o.fillStyle = g;
        o.fillRect(x, top, step + 1, len);
      }
    }
    ctx.save();
    ctx.filter = `blur(${Math.max(1, Math.round(9 * s))}px)`;
    ctx.drawImage(off, 0, 0);
    ctx.filter = 'none';
    ctx.globalAlpha = 0.45;
    ctx.drawImage(off, 0, 0);
    ctx.restore();
    glow(ctx, W * 0.55, H * 0.78, H * 0.6, k.accent, light ? 0.15 : 0.18);
    ctx.fillStyle = hex(light ? mix(k.deep, k.bg, 0.3) : mix(k.deep, k.accent2, 0.08));
    hillPath(ctx, W, H, H * 0.8, H * 0.07, r);
    ctx.fill();
    ctx.fillStyle = hex(light ? k.deep : mix(k.deep, '000000', 0.35));
    hillPath(ctx, W, H, H * 0.89, H * 0.05, r);
    ctx.fill();
  }

  function hillsScene(ctx, W, H, k, r, s, theme) {
    const light = D.isLight(k);
    vgrad(ctx, W, H, [[0, hex(light ? mix(k.bg, k.accent2, 0.4) : k.deep)], [0.62, hex(light ? k.bg : mix(k.bg, k.accent, 0.14))], [1, hex(k.bg)]]);
    if (!light) {
      stars(ctx, W, H * 0.7, H, r, k, Math.round(320 * (W * H) / (1920 * 1080)) + 30, s);
      ctx.save();
      ctx.translate(W * 0.5, H * 0.3);
      ctx.rotate(-0.32);
      for (let i = 0; i < 260; i++) {
        const x = between(r, -0.7, 0.7) * W;
        const y = (r() + r() + r() - 1.5) * H * 0.05;
        ctx.fillStyle = rgba(mix('FFFFFF', k.accent2, 0.3), between(r, 0.15, 0.55));
        ctx.beginPath(); ctx.arc(x, y, between(r, 0.4, 1.1) * s, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
    const mx = W * 0.76, my = H * 0.22, mr = H * 0.065;
    glow(ctx, mx, my, mr * 5, light ? 'FFFFFF' : mix(k.ink, k.accent2, 0.3), light ? 0.6 : 0.32);
    ctx.fillStyle = hex(light ? 'FFFFFF' : mix('FFF8F0', k.accent2, 0.12));
    ctx.beginPath(); ctx.arc(mx, my, mr, 0, TAU); ctx.fill();
    ctx.fillStyle = rgba(k.deep, 0.07);
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(mx + between(r, -0.5, 0.5) * mr, my + between(r, -0.5, 0.5) * mr, between(r, 0.08, 0.2) * mr, 0, TAU); ctx.fill(); }
    glow(ctx, W * 0.6, H * 0.62, H * 0.7, k.accent, light ? 0.16 : 0.24);
    let emblemFy = null;
    for (let i = 0; i < 4; i++) {
      const baseY = H * (0.57 + i * 0.1);
      const amp = H * (0.1 - i * 0.014);
      const fill = light ? mix(k.bg, k.deep, 0.3 + i * 0.22) : mix(mix(k.bg, k.deep, 0.12 + i * 0.29), k.accent, 0.12 - i * 0.03);
      const haze = ctx.createLinearGradient(0, baseY - amp * 1.6, 0, baseY + amp * 0.4);
      haze.addColorStop(0, rgba(light ? 'FFFFFF' : k.accent2, 0));
      haze.addColorStop(1, rgba(light ? 'FFFFFF' : k.accent2, light ? 0.45 : 0.1));
      ctx.fillStyle = haze;
      ctx.fillRect(0, baseY - amp * 1.6, W, amp * 2);
      ctx.fillStyle = hex(fill);
      const fy = hillPath(ctx, W, H, baseY, amp, r);
      ctx.fill();
      ctx.strokeStyle = light ? 'rgba(255,255,255,.6)' : rgba(k.accent, 0.3 - i * 0.06);
      ctx.lineWidth = Math.max(1, 1.4 * s);
      ctx.stroke();
      if (i >= 1) {
        const n = 10 + i * 8;
        const tc = hex(light ? mix(fill, k.ink, 0.12) : mix(fill, '000000', 0.2));
        for (let j = 0; j < n; j++) {
          const x = r() * W;
          if (i === 1 && Math.abs(x - W * 0.62) < H * 0.08) continue;
          tree(ctx, x, fy(x) + H * 0.012, H * between(r, 0.025, 0.05) * (1 + i * 0.35), tc);
        }
      }
      if (i === 1) emblemFy = fy;
    }
    if (theme.emblem && emblemFy) {
      const es = H * 0.09;
      const ex = W * 0.62;
      ctx.save();
      ctx.shadowColor = rgba(k.accent, 0.75);
      ctx.shadowBlur = 26 * s;
      drawGlyph(ctx, theme.emblem, ex - es / 2, emblemFy(ex) - es * 0.92, es, hex(k.accent), 0.95);
      ctx.restore();
    }
  }

  function horizonScene(ctx, W, H, k, r, s) {
    const hy = H * 0.62;
    vgrad(ctx, W, H, [[0, hex(k.deep)], [0.42, hex(k.bg)], [hy / H, hex(mix(k.bg, k.accent, 0.4))], [1, hex(k.deep)]]);
    stars(ctx, W, hy * 0.75, H, r, k, Math.round(160 * (W * H) / (1920 * 1080)) + 16, s);
    const cx = W * 0.62, sr = H * 0.21;
    glow(ctx, cx, hy - sr * 0.4, sr * 2.8, k.accent, 0.42);
    const sun = makeCanvas(sr * 2, sr * 2);
    const so = sun.getContext('2d');
    const sg = so.createLinearGradient(0, 0, 0, sr * 2);
    sg.addColorStop(0, hex(mix(k.accent2, 'FFE08A', 0.45)));
    sg.addColorStop(0.55, hex(mix(k.accent, k.accent2, 0.3)));
    sg.addColorStop(1, hex(k.accent));
    so.fillStyle = sg;
    so.beginPath(); so.arc(sr, sr, sr, 0, TAU); so.fill();
    so.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 7; i++) {
      const y = sr * (1.0 + i * 0.14);
      so.fillRect(0, y, sr * 2, sr * (0.02 + i * 0.016));
    }
    ctx.drawImage(sun, cx - sr, hy - sr * 1.45);
    // far mountains
    ctx.beginPath();
    ctx.moveTo(0, hy);
    let x = 0;
    while (x < W) {
      const w = between(r, 0.04, 0.1) * W;
      const h = between(r, 0.03, 0.11) * H * (Math.abs(x + w / 2 - cx) < sr * 1.2 ? 0.45 : 1);
      ctx.lineTo(x + w / 2, hy - h);
      ctx.lineTo(x + w, hy);
      x += w;
    }
    ctx.closePath();
    ctx.fillStyle = hex(mix(k.deep, k.accent2, 0.12));
    ctx.fill();
    ctx.strokeStyle = rgba(k.accent2, 0.65);
    ctx.lineWidth = Math.max(1, 1.5 * s);
    ctx.stroke();
    // ground and grid
    const gg = ctx.createLinearGradient(0, hy, 0, H);
    gg.addColorStop(0, hex(mix(k.deep, k.accent, 0.12)));
    gg.addColorStop(1, hex(k.deep));
    ctx.fillStyle = gg;
    ctx.fillRect(0, hy, W, H - hy);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, hy, W, H - hy); ctx.clip();
    ctx.shadowColor = hex(k.accent);
    ctx.shadowBlur = 10 * s;
    ctx.lineWidth = Math.max(1, 1.6 * s);
    for (let i = 1; i <= 16; i++) {
      const tt = i / 16;
      const y = hy + (H - hy) * Math.pow(tt, 2.1);
      ctx.strokeStyle = rgba(mix(k.accent, 'FFFFFF', 0.15), 0.18 + 0.7 * tt);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    for (let j = -26; j <= 26; j++) {
      const g = ctx.createLinearGradient(0, hy, 0, H);
      g.addColorStop(0, rgba(k.accent, 0));
      g.addColorStop(0.35, rgba(k.accent, 0.55));
      g.addColorStop(1, rgba(mix(k.accent, 'FFFFFF', 0.2), 0.95));
      ctx.strokeStyle = g;
      ctx.beginPath(); ctx.moveTo(cx + j * W * 0.006, hy); ctx.lineTo(cx + j * W * 0.11, H * 1.05); ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.shadowColor = hex(k.accent);
    ctx.shadowBlur = 18 * s;
    ctx.strokeStyle = hex(mix(k.accent, 'FFFFFF', 0.45));
    ctx.lineWidth = Math.max(1, 2 * s);
    ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(W, hy); ctx.stroke();
    ctx.restore();
  }

  function blossomScene(ctx, W, H, k, r, s) {
    const light = D.isLight(k);
    if (light) vgrad(ctx, W, H, [[0, hex(mix(k.bg, k.accent2, 0.3))], [0.7, hex(k.bg)], [1, hex(mix(k.bg, k.deep, 0.3))]]);
    else vgrad(ctx, W, H, [[0, hex(k.deep)], [0.7, hex(k.bg)], [1, hex(mix(k.bg, k.accent, 0.16))]]);
    if (!light) stars(ctx, W, H * 0.6, H, r, k, Math.round(90 * (W * H) / (1920 * 1080)) + 10, s);
    const mx = W * 0.64, my = H * 0.4, mr = H * 0.2;
    glow(ctx, mx, my, mr * 2.6, light ? 'FFFFFF' : mix(k.accent, 'FFFFFF', 0.4), light ? 0.6 : 0.3);
    ctx.fillStyle = hex(light ? 'FFFDFB' : mix('FFF4EC', k.accent, 0.14));
    ctx.beginPath(); ctx.arc(mx, my, mr, 0, TAU); ctx.fill();
    ctx.save();
    ctx.filter = `blur(${Math.max(1, Math.round(14 * s))}px)`;
    ctx.fillStyle = light ? 'rgba(255,255,255,.55)' : rgba(k.accent2, 0.16);
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(between(r, 0.4, 0.95) * W, between(r, 0.3, 0.6) * H, between(r, 0.12, 0.25) * W, H * 0.018, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = hex(light ? mix(k.deep, k.bg, 0.45) : mix(k.deep, k.accent, 0.1));
    hillPath(ctx, W, H, H * 0.88, H * 0.06, r);
    ctx.fill();
    // branches
    const bark = light ? mix(k.ink, k.accent, 0.2) : mix(k.deep, '000000', 0.5);
    const spots = [];
    function branch(x, y, ang, len, w, depth) {
      const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
      const bend = (r() - 0.5) * len * 0.3;
      const qx = (x + x2) / 2 + Math.cos(ang + Math.PI / 2) * bend, qy = (y + y2) / 2 + Math.sin(ang + Math.PI / 2) * bend;
      ctx.strokeStyle = hex(bark);
      ctx.lineWidth = w;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(qx, qy, x2, y2); ctx.stroke();
      if (depth <= 1) spots.push([x2, y2]);
      else if (depth === 2 && r() < 0.6) spots.push([qx, qy]);
      if (depth <= 0) return;
      const kids = depth > 3 ? 2 : 2 + (r() < 0.5 ? 1 : 0);
      for (let i = 0; i < kids; i++) {
        branch(x2, y2, ang + between(r, -0.75, 0.75) + (i - (kids - 1) / 2) * 0.25, len * between(r, 0.62, 0.8), Math.max(1, w * 0.66), depth - 1);
      }
    }
    branch(W * 1.02, H * 0.04, Math.PI * 1.07, H * 0.36, 30 * s, 5);
    branch(W * 1.02, H * 0.6, Math.PI * 1.03, H * 0.27, 22 * s, 4);
    branch(W * 0.36, -H * 0.02, Math.PI * 0.4, H * 0.22, 15 * s, 4);
    const cols = [k.accent, mix(k.accent, 'FFFFFF', 0.5), mix(k.accent, k.accent2, 0.35), mix(k.accent, 'FFFFFF', 0.75)];
    for (const [x, y] of spots) {
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        ctx.globalAlpha = between(r, 0.8, 1);
        flower(ctx, x + between(r, -1, 1) * H * 0.035, y + between(r, -1, 1) * H * 0.03, between(r, 0.013, 0.026) * H, cols[Math.floor(r() * cols.length)], r() * TAU, k);
      }
      ctx.globalAlpha = 1;
    }
  }

  function flower(ctx, x, y, size, color, rot, k) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = hex(color);
    for (let i = 0; i < 5; i++) {
      ctx.rotate(TAU / 5);
      ctx.beginPath();
      ctx.ellipse(0, -size * 0.55, size * 0.36, size * 0.52, 0, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = hex(mix(k.accent, 'FFE08A', 0.55));
    ctx.beginPath(); ctx.arc(0, 0, size * 0.2, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function wavesScene(ctx, W, H, k, r, s) {
    const light = D.isLight(k);
    vgrad(ctx, W, H, [[0, hex(light ? k.bg : k.deep)], [1, hex(light ? mix(k.bg, k.accent2, 0.3) : k.bg)]]);
    glow(ctx, W * 0.78, H * 0.18, H * 0.7, k.accent2, light ? 0.35 : 0.38);
    glow(ctx, W * 0.22, H * 0.3, H * 0.5, k.accent, 0.2);
    glow(ctx, W * 0.68, H * 0.44, H * 0.45, mix(k.accent, 'FFE08A', 0.3), light ? 0.35 : 0.5);
    ctx.fillStyle = rgba(mix(k.accent, 'FFF2C4', 0.45), light ? 0.7 : 0.85);
    ctx.beginPath(); ctx.arc(W * 0.68, H * 0.42, H * 0.1, 0, TAU); ctx.fill();
    const n = 6;
    for (let i = 0; i < n; i++) {
      const tt = i / (n - 1);
      const baseY = H * (0.44 + tt * 0.4);
      const amp = H * (0.05 - tt * 0.016);
      const f1 = between(r, 0.8, 1.6), f2 = between(r, 2.2, 4), p1 = r() * TAU, p2 = r() * TAU;
      const top = [];
      const step = Math.max(3, W / 300);
      for (let x = -step; x <= W + step; x += step) {
        const u = x / W;
        top.push([x, baseY + Math.sin(u * f1 * TAU + p1) * amp + Math.sin(u * f2 * TAU + p2) * amp * 0.4]);
      }
      ctx.beginPath();
      ctx.moveTo(-step, H + 5);
      for (const [x, y] of top) ctx.lineTo(x, y);
      ctx.lineTo(W + step, H + 5);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, baseY - amp, W, H);
      const a = light ? 0.28 + tt * 0.5 : 0.22 + tt * 0.55;
      g.addColorStop(0, rgba(mix(k.accent, k.accent2, tt), a));
      g.addColorStop(1, rgba(mix(mix(k.accent2, k.accent, tt), k.deep, light ? 0.08 : 0.22 + tt * 0.12), Math.min(1, a + 0.15)));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      top.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.strokeStyle = `rgba(255,255,255,${light ? 0.45 : 0.16})`;
      ctx.lineWidth = Math.max(1, 1.5 * s);
      ctx.stroke();
    }
  }

  function jellyScene(ctx, W, H, k, r, s) {
    const light = D.isLight(k);
    vgrad(ctx, W, H, [[0, hex(k.bg)], [1, hex(k.deep)]]);
    glow(ctx, W * 0.66, H * 0.5, H * 0.75, k.accent, light ? 0.3 : 0.42);
    glow(ctx, W * 0.9, H * 0.15, H * 0.55, k.accent2, 0.3);
    glow(ctx, W * 0.35, H * 0.9, H * 0.5, k.accent2, 0.22);
    for (let i = 0; i < 34; i++) {
      const x = W * between(r, 0.18, 1.02), y = H * between(r, 0.02, 0.95);
      if (Math.hypot(x - W * 0.66, y - H * 0.56) < H * 0.3) continue;
      bubble(ctx, x, y, H * between(r, 0.008, 0.05) * (r() < 0.15 ? 1.8 : 1), r() < 0.5 ? k.accent2 : mix(k.accent2, 'FFFFFF', 0.4), light);
    }
    mascot(ctx, W * 0.66, H * 0.54, H * 0.5, k);
    sparkle(ctx, W * 0.8, H * 0.26, H * 0.035, 'FFFFFF', 0.9);
    sparkle(ctx, W * 0.52, H * 0.3, H * 0.022, k.accent2, 0.9);
    sparkle(ctx, W * 0.78, H * 0.78, H * 0.02, 'FFFFFF', 0.7);
  }

  let sparkPath = null; // made on first use
  function sparkle(ctx, x, y, size, color, a) {
    if (!sparkPath) sparkPath = new Path2D('M12 0c.6 6.6 5.4 11.4 12 12-6.6.6-11.4 5.4-12 12-.6-6.6-5.4-11.4-12-12C6.6 11.4 11.4 6.6 12 0z');
    ctx.save();
    ctx.translate(x - size / 2, y - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.globalAlpha = a;
    ctx.shadowColor = hex(color);
    ctx.shadowBlur = 12;
    ctx.fillStyle = hex(color);
    ctx.fill(sparkPath);
    ctx.restore();
  }

  function burstScene(ctx, W, H, k, r, s, theme) {
    const light = D.isLight(k);
    const fx = W * 0.64, fy = H * 0.45;
    const bg = ctx.createRadialGradient(fx, fy, 0, fx, fy, Math.hypot(W, H) * 0.6);
    bg.addColorStop(0, hex(mix(k.bg, k.accent, light ? 0.12 : 0.3)));
    bg.addColorStop(0.5, hex(k.bg));
    bg.addColorStop(1, hex(k.deep));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const star = (n, inner, outer, rot, col, a) => {
      ctx.beginPath();
      for (let i = 0; i <= n * 2; i++) {
        const ang = rot + (i / (n * 2)) * TAU;
        const rad = i % 2 ? inner : outer;
        ctx.lineTo(fx + Math.cos(ang) * rad, fy + Math.sin(ang) * rad);
      }
      ctx.fillStyle = rgba(col, a);
      ctx.fill();
    };
    star(16, H * 0.2, H * 0.5, 0.1, k.accent2, light ? 0.3 : 0.2);
    star(12, H * 0.16, H * 0.34, 0.35, k.accent, light ? 0.35 : 0.3);
    const far = Math.hypot(W, H);
    for (let i = 0; i < 240; i++) {
      const a = r() * TAU;
      const inner = H * between(r, 0.24, 0.5);
      const wid = between(r, 1.5, 9) * s;
      const px = -Math.sin(a), py = Math.cos(a);
      const tipX = fx + Math.cos(a) * inner, tipY = fy + Math.sin(a) * inner;
      const ox = fx + Math.cos(a) * far, oy = fy + Math.sin(a) * far;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(ox + px * wid * 6, oy + py * wid * 6);
      ctx.lineTo(ox - px * wid * 6, oy - py * wid * 6);
      ctx.closePath();
      ctx.fillStyle = i % 7 === 0 ? rgba(k.accent, light ? 0.3 : 0.22) : rgba(light ? k.ink : k.ink, between(r, 0.03, light ? 0.14 : 0.12));
      ctx.fill();
    }
    const dots = (cx, cy, reach) => {
      const gap = Math.max(6, 15 * s);
      ctx.fillStyle = rgba(k.accent, light ? 0.35 : 0.3);
      for (let y = cy - reach; y < cy + reach; y += gap) {
        for (let x = cx - reach; x < cx + reach; x += gap) {
          const f = 1 - Math.hypot(x - cx, y - cy) / reach;
          if (f <= 0) continue;
          ctx.beginPath(); ctx.arc(x, y, gap * 0.46 * f, 0, TAU); ctx.fill();
        }
      }
    };
    dots(W, 0, H * 0.45);
    dots(W * 0.2, H, H * 0.4);
    const es = H * 0.26;
    ctx.save();
    ctx.shadowColor = hex(k.accent);
    ctx.shadowBlur = 50 * s;
    drawGlyph(ctx, theme.emblem || 'star', fx - es / 2, fy - es / 2, es, light ? hex(k.accent) : hex(mix(k.ink, k.accent2, 0.1)), 1);
    ctx.restore();
  }

  function photoScene(ctx, W, H, k, r, s, theme, opts) {
    const img = opts.photo;
    if (!img || !img.naturalWidth) { soft(ctx, W, H, k, r, s); return; }
    const sc = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const iw = img.naturalWidth * sc, ih = img.naturalHeight * sc;
    ctx.drawImage(img, (W - iw) / 2, (H - ih) / 2, iw, ih);
    const tint = opts.photoTint == null ? 0.35 : opts.photoTint;
    if (tint > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = Math.min(1, tint * 1.6);
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, hex(k.accent));
      g.addColorStop(1, hex(k.accent2));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = tint;
      glow(ctx, W, 0, H * 0.8, k.accent, 0.45);
      glow(ctx, 0, H, H * 0.8, k.accent2, 0.4);
      ctx.restore();
    }
    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    v.addColorStop(0, rgba(k.deep, 0));
    v.addColorStop(1, rgba(k.deep, 0.5));
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }

  // ---------- Particles frozen in the picture ----------
  function petal(ctx, x, y, size, rot, color, leaf) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    const w = size * (leaf ? 0.55 : 0.7), h = size;
    ctx.beginPath();
    ctx.moveTo(0, -h / 2);
    ctx.bezierCurveTo(w, -h / 2, w * 0.8, h / 2, 0, h / 2);
    ctx.bezierCurveTo(-w * 0.8, h / 2, -w, -h / 2, 0, -h / 2);
    const g = ctx.createLinearGradient(-w, -h / 2, w, h / 2);
    g.addColorStop(0, hex(mix(color, 'FFFFFF', 0.35)));
    g.addColorStop(1, hex(color));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  let heartPath = null;
  function scatter(ctx, W, H, theme, amount, r, s) {
    const k = theme.colors;
    const effect = theme.effect;
    if (!effect || effect === 'none') return;
    const cols = D.particleColors(effect, k);
    const pickC = () => cols[Math.floor(r() * cols.length)];
    const area = Math.max(0.2, (W * H) / (1920 * 1080));
    const base = { petals: 46, leaves: 26, snow: 120, rain: 140, bubbles: 30, hearts: 24, sparkles: 34, stars: 60, embers: 50, fireflies: 34 }[effect] || 30;
    const n = Math.max(4, Math.round(base * amount * Math.min(1.6, Math.sqrt(area)) * 1.2));
    ctx.save();
    for (let i = 0; i < n; i++) {
      const x = r() * W, y = r() * H;
      const a = between(r, 0.45, 0.95);
      ctx.globalAlpha = a;
      switch (effect) {
        case 'petals': petal(ctx, x, y, between(r, 10, 22) * s, r() * TAU, pickC(), false); break;
        case 'leaves': petal(ctx, x, y, between(r, 16, 30) * s, r() * TAU, pickC(), true); break;
        case 'snow': {
          const rad = between(r, 1.2, 4.5) * s;
          const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
          g.addColorStop(0, hex(pickC()));
          g.addColorStop(0.6, rgba(cols[0], 0.8));
          g.addColorStop(1, rgba(cols[0], 0));
          ctx.fillStyle = g;
          ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
          break;
        }
        case 'rain': {
          const len = between(r, 30, 80) * s;
          ctx.globalAlpha = a * 0.45;
          ctx.strokeStyle = hex(pickC());
          ctx.lineWidth = Math.max(1, 1.2 * s);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - len * 0.18, y + len); ctx.stroke();
          break;
        }
        case 'bubbles': bubble(ctx, x, y, between(r, 4, 18) * s, pickC(), D.isLight(k)); break;
        case 'hearts': {
          if (!heartPath) heartPath = new Path2D(G.GLYPHS.heart.paths[0].d);
          const sz = between(r, 12, 26) * s;
          ctx.save(); ctx.translate(x, y); ctx.rotate(between(r, -0.4, 0.4)); ctx.scale(sz / 24, sz / 24); ctx.translate(-12, -12);
          ctx.fillStyle = hex(pickC()); ctx.fill(heartPath); ctx.restore();
          break;
        }
        case 'sparkles': sparkle(ctx, x, y, between(r, 10, 24) * s, pickC(), a); break;
        case 'stars': {
          if (r() < 0.15) sparkle(ctx, x, y, between(r, 8, 16) * s, pickC(), a);
          else { ctx.fillStyle = hex(pickC()); ctx.beginPath(); ctx.arc(x, y, between(r, 0.8, 2.2) * s, 0, TAU); ctx.fill(); }
          break;
        }
        case 'embers':
        case 'fireflies': {
          const yy = effect === 'embers' ? H * (1 - Math.pow(r(), 1.6)) : y;
          const rad = between(r, 2, effect === 'embers' ? 4 : 6) * s;
          const col = pickC();
          glow(ctx, x, yy, rad * 5, col, 0.5);
          ctx.fillStyle = hex(mix(col, 'FFFFFF', 0.4));
          ctx.beginPath(); ctx.arc(x, yy, rad * 0.6, 0, TAU); ctx.fill();
          break;
        }
        default: break;
      }
    }
    ctx.restore();
  }

  const PAINTERS = {
    glass: glassScene, aurora: auroraScene, horizon: horizonScene, blossom: blossomScene, hills: hillsScene,
    waves: wavesScene, jelly: jellyScene, burst: burstScene, soft, photo: photoScene,
  };
  const EMBLEM_IN_SCENE = ['glass', 'burst', 'hills', 'jelly'];

  // ---------- Worlds: scenes that live in their own file (worlds.js) ----------
  // A world works out where everything goes first (layout), so the animated wallpaper can move
  // things in exactly the places the picture has them. layout(W, H, k, r, s) -> L;
  // paint(ctx, W, H, k, L, r, s, theme, opts); motion: { start(L, W, H, k, s) -> m, frame(ctx, m, t) }
  const WORLDS = {};
  function world(id, w) { WORLDS[id] = w; }
  const seedOf = theme => { const k = theme.colors; return hashStr([theme.scene, k.bg, k.deep, k.accent, k.accent2, theme.emblem].join('|')); };
  function layoutOf(w, theme, W, H) {
    return w.layout ? w.layout(W, H, theme.colors, rng(seedOf(theme)), H / 1080) : {};
  }
  // The moving part of a world's picture, for a picture painted at W x H. null if it has none.
  function motion(theme, W, H) {
    const w = WORLDS[theme && theme.scene];
    if (!w || !w.motion || !(W > 0 && H > 0)) return null;
    const k = theme.colors, s = H / 1080;
    const m = w.motion.start(layoutOf(w, theme, W, H), W, H, k, s, rng(seedOf(theme) ^ 0x2545f491));
    return { frame: (ctx, t) => w.motion.frame(ctx, m, t) };
  }
  const has = id => !!(PAINTERS[id] || WORLDS[id]);

  // opts: { particles, amount, words, photo (a loaded <img>), photoTint }
  function paint(canvas, theme, opts) {
    const o = opts || {};
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    const k = theme.colors;
    const s = H / 1080;
    const seed = seedOf(theme);
    const r = rng(seed);
    const w = WORLDS[theme.scene];
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    if (w) {
      ctx.save();
      w.paint(ctx, W, H, k, layoutOf(w, theme, W, H), rng(seed ^ 0x9e3779b9), s, theme, o);
      ctx.restore();
    } else (PAINTERS[theme.scene] || PAINTERS.soft)(ctx, W, H, k, r, s, theme, o);
    if (o.particles) scatter(ctx, W, H, theme, o.amount == null ? 0.5 : o.amount, rng(seed ^ 0x5bd1e995), s);
    const light = D.isLight(k);
    if (theme.mascot && theme.scene !== 'jelly') mascot(ctx, W * 0.8, H * 0.76, H * 0.24, k);
    if (theme.emblem && !EMBLEM_IN_SCENE.includes(theme.scene) && !(w && w.emblem)) {
      const es = H * 0.06;
      ctx.save();
      ctx.shadowColor = rgba(k.accent, 0.6);
      ctx.shadowBlur = 18 * s;
      drawGlyph(ctx, theme.emblem, W - es - H * 0.05, (theme.mascot || (w && w.emblemTop) ? H * 0.06 : H - es - H * 0.1), es, light ? hex(k.ink) : '#ffffff', 0.8);
      ctx.restore();
    }
    const words = String(o.words || '').trim();
    if (words) {
      const size = Math.round(H * 0.075);
      ctx.save();
      ctx.font = `800 ${size}px "Gel Display", "Segoe UI", sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      const x = W * 0.95, y = H * 0.16;
      const width = ctx.measureText(words).width;
      const g = ctx.createLinearGradient(x - width, 0, x, 0);
      g.addColorStop(0, hex(light ? mix(k.accent, k.ink, 0.25) : mix(k.accent, 'FFFFFF', 0.15)));
      g.addColorStop(1, hex(light ? mix(k.accent2, k.ink, 0.25) : mix(k.accent2, 'FFFFFF', 0.15)));
      ctx.shadowColor = rgba(k.accent, light ? 0.35 : 0.7);
      ctx.shadowBlur = 30 * s;
      ctx.fillStyle = g;
      ctx.fillText(words, x, y);
      ctx.restore();
    }
    grain(ctx, W, H, light ? 0.035 : 0.05);
    ctx.restore();
    return canvas;
  }

  // The drawing kit, shared with worlds.js
  const kit = {
    TAU, rng, hashStr, rgba, hex, mix, between, makeCanvas, vgrad, glow, grain, drawGlyph, stars, hillFn, tracePath, hillPath,
    tree, mascot, bubble, orb, sparkle, petal, flower, isLight: k => D.isLight(k),
  };
  (root.Gel = root.Gel || {}).scenes = { paint, drawGlyph, mascot, world, motion, has, kit };
})(typeof window !== 'undefined' ? window : globalThis);
