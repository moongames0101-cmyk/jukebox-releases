/* Gel's worlds: big, detailed scenes for Desktop themes, each with its own motion for the
   animated wallpaper. Painted fresh in the theme's colours at the screen's size, like every scene.
   Every world works out where things go first (layout), so the moving parts line up with the
   picture. All art here is Gel's own. Loaded after scenes.js. */
(function (root) {
  const S = root.Gel.scenes;
  const K = S.kit;
  const { TAU, rng, rgba, hex, mix, between, makeCanvas, vgrad, glow, drawGlyph } = K;
  const isLight = K.isLight;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const pickOf = (r, list) => list[Math.floor(r() * list.length)];

  // ---------- Noise ----------
  // Smooth 1D noise in -1..1, layered (fbm). x in "cells".
  function noise1(r, octaves) {
    const tab = new Float32Array(512);
    for (let i = 0; i < tab.length; i++) tab[i] = r() * 2 - 1;
    const v = x => { const i = Math.floor(x), f = x - i; const a = tab[i & 511], b = tab[(i + 1) & 511]; return a + (b - a) * smooth(f); };
    const n = octaves || 4;
    return x => {
      let sum = 0, amp = 1, freq = 1, norm = 0;
      for (let o = 0; o < n; o++) { sum += v(x * freq + o * 37.3) * amp; norm += amp; amp *= 0.5; freq *= 2.07; }
      return sum / norm;
    };
  }
  // A w x h field of smooth 2D noise in 0..1. cells: lattice cells across the width at the first octave.
  function field(w, h, r, cells, octaves, opts) {
    const o = opts || {};
    const out = new Float32Array(w * h);
    let norm = 0, amp = 1;
    for (let oc = 0; oc < octaves; oc++) {
      const cw = cells * Math.pow(2, oc);
      const gw = Math.ceil(cw) + 2, gh = Math.ceil(cw * h / w) + 2;
      const g = new Float32Array(gw * gh);
      for (let i = 0; i < g.length; i++) g[i] = r();
      const sx = cw / w;
      for (let y = 0; y < h; y++) {
        const fy = y * sx, iy = Math.floor(fy), ty = smooth(fy - iy);
        for (let x = 0; x < w; x++) {
          const fx = x * sx, ix = Math.floor(fx), tx = smooth(fx - ix);
          const a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
          let v = lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
          if (o.ridged) v = 1 - Math.abs(v * 2 - 1);
          out[y * w + x] += v * amp;
        }
      }
      norm += amp;
      amp *= o.gain || 0.5;
    }
    for (let i = 0; i < out.length; i++) out[i] /= norm;
    return out;
  }
  // Turns a field into a picture: paint(v, x, y) -> [r, g, b, a] (0..255)
  function fieldCanvas(w, h, f, paintPx) {
    const c = makeCanvas(w, h);
    const x = c.getContext('2d');
    const img = x.createImageData(w, h);
    for (let i = 0, p = 0; i < f.length; i++, p += 4) {
      const px = paintPx(f[i], i % w, (i / w) | 0);
      img.data[p] = px[0]; img.data[p + 1] = px[1]; img.data[p + 2] = px[2]; img.data[p + 3] = px[3];
    }
    x.putImageData(img, 0, 0);
    return c;
  }
  const rgbOf = h => { const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  // How finely to work out a noise picture: small cards need far less than a 4K wallpaper
  const detailW = (W, most) => Math.round(clamp(W / 6, 48, most));

  // ---------- Painting helpers ----------
  function vignette(ctx, W, H, color, a) {
    const g = ctx.createRadialGradient(W / 2, H * 0.48, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.hypot(W, H) * 0.62);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(1, rgba(color, a));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  // A soft round sprite (for glows that are drawn many times)
  const spriteCache = {};
  function softSprite(color, size) {
    const key = color + size;
    if (!spriteCache[key]) {
      const c = makeCanvas(size, size);
      const x = c.getContext('2d');
      const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, rgba(color, 1));
      g.addColorStop(0.25, rgba(color, 0.55));
      g.addColorStop(0.6, rgba(color, 0.12));
      g.addColorStop(1, rgba(color, 0));
      x.fillStyle = g;
      x.fillRect(0, 0, size, size);
      spriteCache[key] = c;
    }
    return spriteCache[key];
  }
  function blob(ctx, sprite, x, y, rad, a) {
    ctx.globalAlpha = a;
    ctx.drawImage(sprite, x - rad, y - rad, rad * 2, rad * 2);
  }
  // A ridge line: y at any x, built from layered noise with sharp peaks.
  function ridgeFn(W, base, amp, r, opts) {
    const o = opts || {};
    const n = noise1(r, o.octaves || 5);
    const cells = o.cells || 3;
    const off = r() * 100;
    const sharp = o.sharp == null ? 1 : o.sharp;
    return x => {
      const u = x / W * cells + off;
      let v = n(u);
      v = sharp > 0 ? lerp((v + 1) / 2, 1 - Math.abs(v), sharp) : (v + 1) / 2;
      return base - amp * v;
    };
  }
  function fillUnder(ctx, W, H, fy, step) {
    ctx.beginPath();
    ctx.moveTo(-2, H + 2);
    for (let x = -2; x <= W + step; x += step) ctx.lineTo(x, fy(x));
    ctx.lineTo(W + 2, H + 2);
    ctx.closePath();
  }
  // A pine tree silhouette standing at x, y (its foot), h tall
  function pine(ctx, x, y, h, w, r) {
    const tiers = 6 + Math.floor(r() * 4);
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    for (let i = 1; i <= tiers; i++) {
      const t = i / tiers;
      const ty = y - h + h * 0.9 * t;
      const tw = w * (0.18 + 0.82 * t) * between(r, 0.8, 1.1);
      ctx.lineTo(x + tw / 2, ty);
      if (i < tiers) ctx.lineTo(x + tw * 0.22, ty - h * 0.02);
    }
    ctx.lineTo(x + w * 0.06, y - h * 0.1);
    ctx.lineTo(x + w * 0.06, y + 2);
    ctx.lineTo(x - w * 0.06, y + 2);
    ctx.lineTo(x - w * 0.06, y - h * 0.1);
    for (let i = tiers; i >= 1; i--) {
      const t = i / tiers;
      const ty = y - h + h * 0.9 * t;
      const tw = w * (0.18 + 0.82 * t) * between(r, 0.8, 1.1);
      if (i < tiers) ctx.lineTo(x - tw * 0.22, ty - h * 0.02);
      ctx.lineTo(x - tw / 2, ty);
    }
    ctx.closePath();
    ctx.fill();
  }
  // Mirrors everything above y0 into the water below it, with ripples
  function reflect(ctx, W, H, y0, s, r, opts) {
    const o = opts || {};
    const src = makeCanvas(W, H);
    src.getContext('2d').drawImage(ctx.canvas, 0, 0);
    const band = Math.max(1, Math.round(2 * s));
    const depth = H - y0;
    const amp = (o.amp || 6) * s;
    const ph = r() * TAU;
    ctx.save();
    for (let d = 0; d < depth; d += band) {
      const t = d / depth;
      const sy = y0 - d * (o.squash || 1) - band;
      if (sy < 0) break;
      const off = Math.sin(d / (6 * s) + ph) * amp * (0.25 + t) + Math.sin(d / (2.3 * s)) * amp * 0.3 * t;
      ctx.globalAlpha = (o.alpha || 0.85) * (1 - t * 0.35);
      ctx.drawImage(src, 0, sy, W, band, off, y0 + d, W, band + 0.5);
    }
    ctx.restore();
  }
  // Soft horizontal haze band
  function band(ctx, W, y, h, color, a) {
    const g = ctx.createLinearGradient(0, y - h, 0, y + h);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(0.5, rgba(color, a));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, y - h, W, h * 2);
  }
  // Lots of little stars, brighter and fewer at the top of the given area
  function starField(ctx, W, top, bottom, r, k, density, s, fade) {
    const n = Math.round(density * (W * (bottom - top)) / (1920 * 1080 * 0.6));
    const tint = [mix('FFFFFF', k.accent2, 0.35), mix('FFFFFF', k.accent, 0.3), 'FFFFFF', 'FFFFFF', mix('FFFFFF', 'FFD9A8', 0.5)];
    for (let i = 0; i < n; i++) {
      const x = r() * W, y = top + Math.pow(r(), 1.3) * (bottom - top);
      const big = r() < 0.04;
      const rad = (big ? between(r, 1.1, 2) : between(r, 0.35, 1.05)) * Math.max(0.6, s);
      const a = between(r, 0.3, 1) * (fade ? 1 - (y - top) / (bottom - top) * 0.8 : 1);
      ctx.fillStyle = rgba(pickOf(r, tint), a);
      ctx.beginPath(); ctx.arc(x, y, rad, 0, TAU); ctx.fill();
      if (big) glow(ctx, x, y, rad * 7, pickOf(r, tint), 0.22 * a);
    }
  }
  // Rays of light fanning out from x, y
  function rays(ctx, x, y, len, from, to, count, color, a, r, spread) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const ang = lerp(from, to, (i + r() * 0.6) / count);
      const wdt = (spread || 0.03) * between(r, 0.4, 1.4);
      const g = ctx.createRadialGradient(x, y, 0, x, y, len);
      const aa = a * between(r, 0.35, 1);
      g.addColorStop(0, rgba(color, aa));
      g.addColorStop(0.5, rgba(color, aa * 0.35));
      g.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, len, ang - wdt, ang + wdt);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  // Clouds: puffs merged into one soft shape, lit on top and shaded underneath.
  // puffs: [[x, y, rad]]; drawn at half size, so the edges come out soft.
  function cloudPuffs(x, y, w, h, r) {
    const n = 10 + Math.floor(w / Math.max(1, h) * 3);
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = r();
      const edge = 1 - Math.abs(t - 0.5) * 2;
      const rad = h * (0.3 + 0.7 * edge) * between(r, 0.6, 1);
      out.push([x + (t - 0.5) * w, y - rad * 0.5 * between(r, 0.3, 1), rad]);
    }
    return out;
  }
  function cloudLayer(ctx, W, H, puffs, lit, shade, s, a) {
    if (!puffs.length) return;
    let top = Infinity, bot = -Infinity;
    for (const [, py, rad] of puffs) { top = Math.min(top, py - rad); bot = Math.max(bot, py + rad); }
    const c = makeCanvas(W / 2, H / 2);
    const x = c.getContext('2d');
    x.scale(0.5, 0.5);
    const g = x.createLinearGradient(0, top, 0, bot);
    g.addColorStop(0, hex(lit));
    g.addColorStop(0.55, hex(mix(lit, shade, 0.45)));
    g.addColorStop(1, hex(shade));
    x.fillStyle = g;
    for (const [px, py, rad] of puffs) { x.beginPath(); x.arc(px, py, rad, 0, TAU); x.fill(); }
    // a soft shadow under each puff shows its shape
    x.globalCompositeOperation = 'source-atop';
    for (const [px, py, rad] of puffs) {
      const sg = x.createRadialGradient(px, py + rad * 0.9, rad * 0.2, px, py + rad * 0.6, rad * 1.1);
      sg.addColorStop(0, rgba(shade, 0.28));
      sg.addColorStop(1, rgba(shade, 0));
      x.fillStyle = sg;
      x.fillRect(px - rad * 1.2, py - rad * 0.2, rad * 2.4, rad * 1.6);
    }
    for (const [px, py, rad] of puffs) {
      const hg = x.createRadialGradient(px - rad * 0.2, py - rad * 0.55, 0, px, py - rad * 0.4, rad * 0.8);
      hg.addColorStop(0, rgba(mix(lit, 'FFFFFF', 0.5), 0.5));
      hg.addColorStop(1, rgba(lit, 0));
      x.fillStyle = hg;
      x.fillRect(px - rad, py - rad * 1.2, rad * 2, rad * 1.4);
    }
    ctx.save();
    ctx.globalAlpha = a == null ? 1 : a;
    ctx.filter = `blur(${Math.max(0.5, 1.2 * s)}px)`;
    ctx.drawImage(c, 0, 0, W, H);
    ctx.restore();
  }
  // A flock of birds as little "v" marks
  function bird(ctx, x, y, size, flap) {
    const up = size * (0.15 + 0.35 * flap);
    ctx.beginPath();
    ctx.moveTo(x - size, y - up);
    ctx.quadraticCurveTo(x - size * 0.45, y - up * 0.35, x, y);
    ctx.quadraticCurveTo(x + size * 0.45, y - up * 0.35, x + size, y - up);
    ctx.stroke();
  }
  // Light sky, dark sky: the colours most worlds start from
  function sky(k) {
    const light = isLight(k);
    return light ? {
      light,
      top: mix(k.bg, k.accent2, 0.45), mid: mix(k.bg, 'FFFFFF', 0.25), low: mix(k.bg, k.accent, 0.22),
      sun: mix('FFFFFF', k.accent, 0.18), haze: mix(k.bg, 'FFFFFF', 0.35),
      near: mix(k.deep, k.ink, 0.62), far: mix(k.bg, k.accent2, 0.3), star: k.ink,
    } : {
      light,
      top: mix(k.deep, '000000', 0.25), mid: mix(k.bg, k.deep, 0.3), low: mix(k.bg, k.accent, 0.45),
      sun: mix(k.accent, 'FFF4DC', 0.5), haze: mix(k.bg, k.accent, 0.32),
      near: mix(k.deep, '000000', 0.45), far: mix(k.bg, k.accent2, 0.25), star: 'FFFFFF',
    };
  }
  // Moving things helpers
  const wave = (t, period, phase) => Math.sin((t / period) * TAU + (phase || 0));
  const twinkle = (t, speed, phase) => 0.5 + 0.5 * Math.sin(t * speed + phase);

  // ======================================================================
  // Mirror lake: layered mountains in haze, mirrored in a still lake
  // ======================================================================
  S.world('peaks', {
    emblemTop: true,
    layout(W, H, k, r, s) {
      const hy = H * between(r, 0.66, 0.7);
      const sun = { x: W * between(r, 0.3, 0.7), y: hy - H * between(r, 0.12, 0.22), r: H * 0.055 };
      const layers = [];
      const n = 6;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const base = hy - H * lerp(0.1, 0.0, t);
        const amp = H * lerp(0.34, 0.08, Math.pow(t, 0.8)) * between(r, 0.85, 1.1);
        layers.push({ t, base, amp, fy: ridgeFn(W, base, amp, r, { cells: lerp(2.2, 7, t), sharp: lerp(0.9, 0.35, t), octaves: 6 }), trees: i >= n - 2 });
      }
      const mist = [];
      for (let i = 0; i < 4; i++) mist.push({ y: hy - H * between(r, 0.02, 0.16), w: W * between(r, 0.35, 0.7), h: H * between(r, 0.025, 0.05), x: r() * W, v: between(r, 4, 10) * s * (r() < 0.5 ? -1 : 1) });
      return { hy, sun, layers, mist, left: r() < 0.5 };
    },
    paint(ctx, W, H, k, L, r, s) {
      const p = sky(k);
      const { hy, sun } = L;
      vgrad(ctx, W, H, [[0, hex(p.top)], [0.45, hex(p.mid)], [hy / H, hex(p.low)], [1, hex(p.low)]]);
      if (!p.light) starField(ctx, W, 0, hy * 0.6, r, k, 260, s, true);
      // sun and its glow
      glow(ctx, sun.x, sun.y, H * 0.9, k.accent, p.light ? 0.35 : 0.4);
      glow(ctx, sun.x, sun.y, H * 0.25, p.sun, 0.7);
      ctx.fillStyle = hex(mix(p.sun, 'FFFFFF', 0.4));
      ctx.beginPath(); ctx.arc(sun.x, sun.y, sun.r, 0, TAU); ctx.fill();
      // thin clouds across the sun
      ctx.save();
      ctx.filter = `blur(${Math.max(1, Math.round(6 * s))}px)`;
      for (let i = 0; i < 9; i++) {
        const cy = between(r, 0.12, 0.5) * hy, cw = W * between(r, 0.15, 0.4);
        ctx.fillStyle = rgba(p.light ? 'FFFFFF' : mix(k.accent, k.accent2, r()), between(r, 0.08, 0.22));
        ctx.beginPath(); ctx.ellipse(r() * W, cy, cw, H * between(r, 0.004, 0.012), 0, 0, TAU); ctx.fill();
      }
      ctx.restore();
      // mountains, far to near
      const step = Math.max(2, W / 520);
      const nearC = p.near, farC = p.light ? mix(p.haze, p.low, 0.35) : mix(p.low, nearC, 0.22);
      const litC = mix(p.sun, k.accent, 0.3);
      L.layers.forEach((ly, i) => {
        const t = ly.t;
        const base = mix(farC, nearC, Math.pow(t, 0.85));
        ctx.fillStyle = hex(base);
        fillUnder(ctx, W, H, ly.fy, step);
        ctx.fill();
        ctx.save();
        ctx.clip();
        const top = hy - H * 0.36;
        // soft light on the slopes that face the sun, shade on the others
        if (t < 0.8) {
          const lg = ctx.createLinearGradient(0, 0, W, 0);
          const N = 28;
          const lit = p.light ? 0.5 : 0.3;
          for (let j = 0; j <= N; j++) {
            const x = (j / N) * W, w = W / N;
            const dy = ly.fy(x + w * 1.4) - ly.fy(x - w * 1.4);
            const facing = clamp((x < sun.x ? -dy : dy) / (w * 1.4), -1, 1);
            lg.addColorStop(j / N, facing > 0 ? rgba(litC, facing * lit * (1 - t)) : rgba(mix(nearC, k.accent2, 0.2), -facing * 0.3 * (1 - t)));
          }
          ctx.fillStyle = lg;
          ctx.fillRect(0, top, W, H - top);
          // the light fades lower down the mountain
          const fade = ctx.createLinearGradient(0, top, 0, hy);
          fade.addColorStop(0, rgba(base, 0));
          fade.addColorStop(1, rgba(base, 0.85));
          ctx.fillStyle = fade;
          ctx.fillRect(0, top, W, H - top);
        }
        // snow caps on the high, far peaks, with fingers running down the gullies
        if (t < 0.45) {
          const fingers = noise1(r, 4);
          let peak = ly.base;
          for (let x = 0; x <= W; x += step * 4) peak = Math.min(peak, ly.fy(x));
          const span = ly.base - peak;
          const line = x => peak + span * 0.3 + Math.abs(fingers(x / W * 14)) * span * 0.22;
          const sg = ctx.createLinearGradient(sun.x < W / 2 ? 0 : W, 0, sun.x < W / 2 ? W : 0, 0);
          sg.addColorStop(0, rgba(p.light ? mix('FFFFFF', p.sun, 0.3) : mix(p.low, 'FFFFFF', 0.35), (p.light ? 0.95 : 0.42) * (1 - t)));
          sg.addColorStop(1, rgba(p.light ? mix('FFFFFF', p.far, 0.45) : mix(p.mid, 'FFFFFF', 0.2), (p.light ? 0.8 : 0.22) * (1 - t)));
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.moveTo(-2, line(-2));
          for (let x = -2; x <= W + step; x += step) ctx.lineTo(x, Math.min(ly.fy(x), line(x)));
          for (let x = W + step; x >= -2; x -= step) ctx.lineTo(x, line(x));
          ctx.closePath();
          ctx.fill();
        }
        // haze at the foot of every ridge
        const g = ctx.createLinearGradient(0, hy - H * 0.2 * (1 - t), 0, hy);
        g.addColorStop(0, rgba(p.haze, 0));
        g.addColorStop(1, rgba(p.haze, 0.55 * (1 - t * 0.6)));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        // a thin rim of light along the ridge
        if (t < 0.6) {
          ctx.save();
          ctx.strokeStyle = rgba(mix(p.sun, 'FFFFFF', 0.4), 0.35 * (1 - t));
          ctx.lineWidth = Math.max(1, 1.2 * s);
          ctx.beginPath();
          for (let x = -2; x <= W + step; x += step) { const y = ly.fy(x); if (x <= -2) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
          ctx.stroke();
          ctx.restore();
        }
        if (ly.trees) {
          ctx.fillStyle = hex(mix(base, nearC, 0.5));
          for (let x = -10; x < W + 10; x += between(r, 4, 14) * s) {
            const h = between(r, 14, 40) * s * (i === L.layers.length - 1 ? 1.5 : 1);
            pine(ctx, x, ly.fy(x) + h * 0.15, h, h * 0.42, r);
          }
        }
        if (i < L.layers.length - 1) band(ctx, W, hy - H * 0.04 * (1 - t), H * 0.03, p.haze, 0.25);
      });
      // still water below
      ctx.fillStyle = hex(mix(p.low, nearC, 0.35));
      ctx.fillRect(0, hy, W, H - hy);
      reflect(ctx, W, H, hy, s, r, { amp: 3, alpha: 0.82 });
      const wg = ctx.createLinearGradient(0, hy, 0, H);
      wg.addColorStop(0, rgba(p.haze, 0.18));
      wg.addColorStop(1, rgba(nearC, p.light ? 0.45 : 0.6));
      ctx.fillStyle = wg;
      ctx.fillRect(0, hy, W, H - hy);
      // ripple lines and the path of light under the sun
      for (let i = 0; i < 260 * Math.min(2.5, W / 1920); i++) {
        const y = hy + Math.pow(r(), 1.6) * (H - hy);
        const near = (y - hy) / (H - hy);
        const x = sun.x + (r() - 0.5) * W * (0.04 + near * 0.35) * (r() < 0.75 ? 1 : 3);
        const w = between(r, 6, 40) * s * (0.4 + near);
        ctx.fillStyle = rgba(mix(p.sun, 'FFFFFF', 0.3), between(r, 0.15, 0.6) * (1 - near * 0.5));
        ctx.fillRect(x - w / 2, y, w, Math.max(1, 1.4 * s * (0.5 + near)));
      }
      ctx.fillStyle = rgba(mix(p.sun, 'FFFFFF', 0.3), 0.45);
      ctx.fillRect(0, hy, W, Math.max(1, 1.2 * s));
      // a dark shore with tall pines framing one side
      const shoreFy = ridgeFn(W, H * 1.02, H * 0.07, r, { cells: 3, sharp: 0.2 });
      const side = L.left;
      ctx.fillStyle = hex(mix(nearC, '000000', 0.25));
      ctx.beginPath();
      ctx.moveTo(side ? -2 : W + 2, H + 2);
      for (let x = 0; x <= W * 0.42; x += step) ctx.lineTo(side ? x : W - x, shoreFy(x) + Math.pow(x / (W * 0.42), 2) * H * 0.08);
      ctx.lineTo(side ? W * 0.42 : W * 0.58, H + 2);
      ctx.closePath();
      ctx.fill();
      for (let i = 0; i < 9; i++) {
        const x = Math.pow(r(), 1.4) * W * 0.22;
        const h = H * between(r, 0.3, 0.72) * (1 - x / (W * 0.3));
        pine(ctx, side ? x : W - x, shoreFy(x) + 4 * s, h, h * between(r, 0.3, 0.38), r);
      }
      vignette(ctx, W, H, nearC, p.light ? 0.18 : 0.4);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const p = sky(k);
        const glints = [];
        for (let i = 0; i < 70; i++) {
          const near = Math.pow(r(), 1.4);
          glints.push({ x: L.sun.x + (r() - 0.5) * W * (0.03 + near * 0.3), y: L.hy + near * (H - L.hy) * 0.9 + 3 * s, w: between(r, 8, 34) * s * (0.4 + near), sp: between(r, 1.5, 4), ph: r() * TAU });
        }
        return { L, W, H, s, p, k, glints, mist: softSprite(p.haze, 64), glintC: rgba(mix(p.sun, 'FFFFFF', 0.5), 1), birds: { at: between(r, 4, 12), r } };
      },
      frame(ctx, m, t) {
        const { L, W, H, s } = m;
        const sec = t / 1000;
        // drifting mist in front of the mountains
        ctx.save();
        for (const b of L.mist) {
          const x = ((b.x + b.v * sec) % (W + b.w * 2) + (W + b.w * 2)) % (W + b.w * 2) - b.w;
          ctx.globalAlpha = 0.22;
          ctx.drawImage(m.mist, x - b.w, b.y - b.h, b.w * 2, b.h * 2);
        }
        // glints on the water
        ctx.fillStyle = m.glintC;
        for (const g of m.glints) {
          const a = Math.pow(twinkle(sec, g.sp, g.ph), 3);
          if (a < 0.05) continue;
          ctx.globalAlpha = a * 0.8;
          ctx.fillRect(g.x - g.w / 2, g.y, g.w, Math.max(1, 1.5 * s));
        }
        // now and then, a few birds cross the sky
        const cycle = 46, ph = (sec + m.birds.at) % cycle;
        if (ph < 26) {
          const u = ph / 26;
          ctx.globalAlpha = Math.min(1, Math.min(u, 1 - u) * 6) * 0.8;
          ctx.strokeStyle = hex(m.p.near);
          ctx.lineWidth = Math.max(1, 1.6 * s);
          ctx.lineCap = 'round';
          for (let i = 0; i < 5; i++) {
            const bx = lerp(-0.1, 1.1, u) * W - i * 26 * s, by = L.hy * 0.42 + Math.sin(u * 4 + i) * 10 * s + Math.abs(i - 2) * 12 * s;
            bird(ctx, bx, by, 8 * s, twinkle(sec, 9, i * 1.3));
          }
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Black hole: a glowing disk bent around a black hole, with a ring of light
  // ======================================================================
  // Colours of the disk: white-hot inside, the accent in the middle, accent2 at the edge
  function holeColours(k) {
    return {
      space: mix(k.deep, '000000', isLight(k) ? 0.88 : 0.55),
      hot: mix(k.accent, 'FFF7EC', 0.62),
      warm: mix(k.accent, 'FFE2B8', 0.18),
      cool: mix(k.accent2, k.accent, 0.25),
      dust: k.accent2,
    };
  }
  const diskColour = (c, u) => (u < 0.2 ? mix(c.hot, c.warm, u / 0.2) : u < 0.7 ? mix(c.warm, c.cool, (u - 0.2) / 0.5) : mix(c.cool, c.dust, (u - 0.7) / 0.3 * 0.6));
  // Where a point of the disk is on screen. u: 0 inner edge .. 1 outer edge; th: angle round the disk
  function diskPoint(L, rf, th) {
    const x = Math.cos(th) * rf * L.R, y = Math.sin(th) * rf * L.R * L.incl;
    return [L.cx + x * L.cos - y * L.sin, L.cy + x * L.sin + y * L.cos, y];
  }
  // The far side of the disk, bent over the top (and a thin copy under the bottom) of the hole
  function haloPoint(L, rf, th) {
    const rr = L.R * (1.03 + (rf - L.inner) / (L.outer - L.inner) * 0.72);
    const lift = (rr - L.R) * 0.5;
    const x = Math.cos(th) * rr, y = Math.sin(th) * rr - lift;
    return [L.cx + x * L.cos - y * L.sin, L.cy + x * L.sin + y * L.cos];
  }
  const doppler = (L, th) => 1 + 0.6 * -Math.cos(th) * L.side;

  S.world('blackhole', {
    emblemTop: true,
    layout(W, H, k, r) {
      const tilt = between(r, -0.17, -0.07);
      return {
        cx: W * between(r, 0.4, 0.46), cy: H * between(r, 0.45, 0.5), R: H * 0.125,
        tilt, cos: Math.cos(tilt), sin: Math.sin(tilt), incl: between(r, 0.13, 0.17),
        inner: 1.4, outer: between(r, 4.2, 4.8), side: r() < 0.5 ? 1 : -1,
      };
    },
    paint(ctx, W, H, k, L, r, s) {
      const c = holeColours(k);
      const { cx, cy, R } = L;
      // deep space: faint clouds of dust and lots of stars
      ctx.fillStyle = hex(c.space);
      ctx.fillRect(0, 0, W, H);
      const fw = detailW(W, 240), fh = Math.max(2, Math.round(fw * H / W));
      const neb = field(fw, fh, r, 3, 5);
      const nA = rgbOf(mix(c.space, k.accent2, 0.55)), nB = rgbOf(mix(c.space, k.accent, 0.4));
      const cloudPic = fieldCanvas(fw, fh, neb, (v, x, y) => {
        const d = Math.hypot(x / fw - 0.5, (y / fh - 0.5) * 0.7);
        const a = clamp((v - 0.45) * 2.4, 0, 1) * (0.55 + d * 0.6);
        const f2 = smooth(clamp((v - 0.5) * 4, 0, 1));
        return [lerp(nA[0], nB[0], f2), lerp(nA[1], nB[1], f2), lerp(nA[2], nB[2], f2), Math.round(a * 120)];
      });
      ctx.save();
      ctx.imageSmoothingQuality = 'high';
      ctx.filter = `blur(${Math.max(1, Math.round(14 * s))}px)`;
      ctx.drawImage(cloudPic, 0, 0, W, H);
      ctx.restore();
      starField(ctx, W, 0, H, r, k, 900, s, false);
      glow(ctx, cx, cy, R * 9, k.accent, 0.16);
      glow(ctx, cx, cy, R * 4, mix(k.accent, k.accent2, 0.4), 0.18);
      // the glowing parts go on their own layer, so they can bloom
      const glowLayer = makeCanvas(W, H);
      const g = glowLayer.getContext('2d');
      g.lineCap = 'butt';
      const streaks = [];
      const detail = clamp(Math.sqrt(H / 1080), 0.4, 1.2);
      for (let i = 0; i < Math.round(120 * detail); i++) {
        const u = Math.pow(r(), 1.35);
        streaks.push({ u, rf: lerp(L.inner, L.outer, u), a: between(r, 0.25, 1) * (1 - u * 0.85), w: between(r, 0.6, 3.2), ph: r() * TAU, gap: r() < 0.25, off: r() * TAU });
      }
      const SEG = H < 400 ? 24 : 48;
      // Soft glowing gas under the streaks, painted at half size
      const gas = (front) => {
        const hw = Math.ceil(W / 2), hh = Math.ceil(H / 2);
        const lay = makeCanvas(hw, hh);
        const x = lay.getContext('2d');
        x.scale(0.5, 0.5);
        x.save();
        x.translate(L.cx, L.cy);
        x.rotate(L.tilt);
        if (front === 'halo') {
          const top = L.R * 2.1;
          const gr = x.createRadialGradient(0, -L.R * 0.18, L.R * 1.0, 0, -L.R * 0.18, top);
          gr.addColorStop(0, rgba(c.hot, 0.95));
          gr.addColorStop(0.2, rgba(c.warm, 0.6));
          gr.addColorStop(0.55, rgba(c.cool, 0.18));
          gr.addColorStop(1, rgba(c.dust, 0));
          x.fillStyle = gr;
          x.beginPath();
          x.arc(0, -L.R * 0.36, L.R * 1.75, 0, TAU);
          x.arc(0, 0, L.R * 1.02, 0, TAU, true);
          x.fill('evenodd');
          // dimmer underneath
          x.globalCompositeOperation = 'destination-in';
          const vm = x.createLinearGradient(0, -L.R * 2.2, 0, L.R * 1.5);
          vm.addColorStop(0, 'rgba(0,0,0,1)');
          vm.addColorStop(0.45, 'rgba(0,0,0,.9)');
          vm.addColorStop(0.62, 'rgba(0,0,0,.28)');
          vm.addColorStop(1, 'rgba(0,0,0,.18)');
          x.fillStyle = vm;
          x.fillRect(-L.R * 3, -L.R * 3, L.R * 6, L.R * 6);
        } else {
          x.scale(1, L.incl);
          const gr = x.createRadialGradient(0, 0, L.R * L.inner * 0.92, 0, 0, L.R * L.outer);
          gr.addColorStop(0, rgba(c.hot, 1));
          gr.addColorStop(0.12, rgba(c.warm, 0.85));
          gr.addColorStop(0.45, rgba(c.cool, 0.32));
          gr.addColorStop(1, rgba(c.dust, 0));
          x.fillStyle = gr;
          x.beginPath();
          x.rect(-L.R * L.outer, front ? 0 : -L.R * L.outer, L.R * L.outer * 2, L.R * L.outer);
          x.clip();
          x.beginPath();
          x.arc(0, 0, L.R * L.outer, 0, TAU);
          x.arc(0, 0, L.R * L.inner * 0.92, 0, TAU, true);
          x.fill('evenodd');
          // one side comes towards us and shines brighter
          x.globalCompositeOperation = 'destination-in';
          const hm = x.createLinearGradient(-L.R * L.outer * L.side, 0, L.R * L.outer * L.side, 0);
          hm.addColorStop(0, 'rgba(0,0,0,1)');
          hm.addColorStop(1, 'rgba(0,0,0,.35)');
          x.fillStyle = hm;
          x.fillRect(-L.R * L.outer, -L.R * L.outer, L.R * L.outer * 2, L.R * L.outer * 2);
        }
        x.restore();
        g.drawImage(lay, 0, 0, W, H);
      };
      const drawDisk = (front) => {
        gas(front);
        for (const st of streaks) {
          const col = diskColour(c, st.u);
          g.lineWidth = Math.max(0.6, st.w * s * (0.6 + st.u));
          for (let j = 0; j < SEG; j++) {
            const t0 = st.off + (j / SEG) * TAU, t1 = st.off + ((j + 1) / SEG) * TAU;
            const mid = (t0 + t1) / 2;
            if ((Math.sin(mid) > 0) !== front) continue;
            const clump = 0.55 + 0.45 * Math.sin(mid * 3 + st.ph) * Math.sin(mid * 7 + st.ph * 2);
            const a = st.a * clump * doppler(L, mid) * (st.gap && Math.sin(mid * 5 + st.ph) > 0.6 ? 0.15 : 1);
            if (a < 0.02) continue;
            g.strokeStyle = rgba(col, Math.min(1, a * 0.75));
            g.beginPath();
            const p0 = diskPoint(L, st.rf, t0);
            g.moveTo(p0[0], p0[1]);
            for (let q = 1; q <= 4; q++) { const p = diskPoint(L, st.rf, lerp(t0, t1, q / 4)); g.lineTo(p[0], p[1]); }
            g.stroke();
          }
        }
      };
      // behind the hole: the bent image of the far side, and the far half of the disk
      gas('halo');
      for (const st of streaks) {
        const col = diskColour(c, st.u);
        g.lineWidth = Math.max(0.6, st.w * s * 0.8);
        for (let j = 0; j < SEG; j++) {
          const t0 = st.off + (j / SEG) * TAU, t1 = st.off + ((j + 1) / SEG) * TAU, mid = (t0 + t1) / 2;
          const top = Math.sin(mid) < 0;
          const a = st.a * (top ? 0.9 : 0.35) * (0.6 + 0.4 * Math.sin(mid * 4 + st.ph)) * doppler(L, mid) * (1 - st.u * 0.5);
          if (a < 0.02) continue;
          g.strokeStyle = rgba(col, Math.min(1, a * 0.7));
          g.beginPath();
          const p0 = haloPoint(L, st.rf, t0);
          g.moveTo(p0[0], p0[1]);
          for (let q = 1; q <= 4; q++) { const p = haloPoint(L, st.rf, lerp(t0, t1, q / 4)); g.lineTo(p[0], p[1]); }
          g.stroke();
        }
      }
      drawDisk(false);
      const bloom = (layer) => {
        const half = makeCanvas(W / 4, H / 4);
        const hx = half.getContext('2d');
        hx.filter = `blur(${Math.max(1, Math.round(5 * s))}px)`;
        hx.drawImage(layer, 0, 0, W / 4, H / 4);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.9;
        ctx.drawImage(half, 0, 0, W, H);
        ctx.globalAlpha = 1;
        ctx.drawImage(layer, 0, 0);
        ctx.restore();
      };
      bloom(glowLayer);
      // the hole itself, edged by a thin ring of light
      ctx.save();
      const hole = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.12);
      hole.addColorStop(0, '#000');
      hole.addColorStop(0.62, '#000');
      hole.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hole;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = hex(c.hot);
      ctx.shadowBlur = 16 * s;
      ctx.strokeStyle = rgba(c.hot, 0.95);
      ctx.lineWidth = Math.max(1, 2.2 * s);
      ctx.beginPath(); ctx.arc(cx, cy - R * 0.012, R * 1.035, 0, TAU); ctx.stroke();
      ctx.strokeStyle = rgba(mix(c.hot, k.accent2, 0.3), 0.4);
      ctx.lineWidth = Math.max(1, 1 * s);
      ctx.beginPath(); ctx.arc(cx, cy - R * 0.02, R * 1.08, 0, TAU); ctx.stroke();
      ctx.restore();
      // in front: the near half of the disk crosses the hole
      g.clearRect(0, 0, W, H);
      drawDisk(true);
      bloom(glowLayer);
      vignette(ctx, W, H, '000000', 0.55);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const c = holeColours(k);
        const bits = [];
        for (let i = 0; i < 70; i++) {
          const u = Math.pow(r(), 1.5);
          bits.push({ u, rf: lerp(L.inner, L.outer, u), th: r() * TAU, sp: 0.32 * Math.pow(L.inner / lerp(L.inner, L.outer, u), 1.5) * between(r, 0.8, 1.2), sz: between(r, 6, 16) * s, halo: i % 3 === 0, col: diskColour(c, u) });
        }
        const twinkles = [];
        for (let i = 0; i < 60; i++) twinkles.push({ x: r() * W, y: r() * H, rad: between(r, 0.8, 1.8) * s, sp: between(r, 0.6, 2.2), ph: r() * TAU });
        const sprites = {};
        for (const b of bits) if (!sprites[b.col]) sprites[b.col] = softSprite(b.col, 64);
        return { L, W, H, s, c, k, bits, twinkles, sprites, star: softSprite('FFFFFF', 32) };
      },
      frame(ctx, m, t) {
        const { L, s } = m;
        const sec = t / 1000;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const tw of m.twinkles) {
          const a = Math.pow(twinkle(sec, tw.sp, tw.ph), 4);
          if (a < 0.05) continue;
          blob(ctx, m.star, tw.x, tw.y, tw.rad * 4, a * 0.7);
        }
        // hot clumps riding round the disk; inner ones faster
        for (const b of m.bits) {
          const th = b.th + sec * b.sp * L.side * -1;
          const dop = doppler(L, th);
          let x, y, a;
          if (b.halo) {
            const top = Math.sin(th) < 0;
            [x, y] = haloPoint(L, b.rf, th);
            a = (top ? 0.55 : 0.25) * dop;
          } else {
            const p = diskPoint(L, b.rf, th);
            x = p[0]; y = p[1];
            const behind = p[2] < 0 && Math.hypot(x - L.cx, y - L.cy) < L.R * 1.06;
            if (behind) continue;
            a = 0.6 * dop;
          }
          a *= 1 - b.u * 0.6;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(L.tilt + (b.halo ? th + Math.PI / 2 : 0));
          ctx.scale(b.halo ? 1 : 2.6, b.halo ? 1 : 0.55);
          blob(ctx, m.sprites[b.col], 0, 0, b.sz, Math.min(1, a));
          ctx.restore();
        }
        // the ring of light breathes a little
        ctx.globalAlpha = 0.18 + 0.12 * wave(sec, 7);
        ctx.strokeStyle = rgba(m.c.hot, 1);
        ctx.lineWidth = Math.max(1, 2.4 * s);
        ctx.beginPath(); ctx.arc(L.cx, L.cy - L.R * 0.012, L.R * 1.035, 0, TAU); ctx.stroke();
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // City lights: a skyline by night (or by day for light themes), mirrored in the bay
  // ======================================================================
  // The windows of one building, the same every time for the same building
  function windowsOf(b, s, lightTheme) {
    const r = rng(b.seed);
    const out = [];
    const cw = Math.max(2, lerp(5, 11, b.t) * s), ch = Math.max(2.6, lerp(7, 15, b.t) * s);
    const cols = Math.max(1, Math.floor((b.w * 0.86) / cw)), rows = Math.max(1, Math.floor((b.h * 0.9 - ch) / ch));
    const ox = b.x + (b.w - cols * cw) / 2;
    const warm = ['FFD98A', 'FFE7B0', 'FFC56B', b.tint];
    for (let row = 0; row < rows; row++) {
      const lit = r() < 0.12 ? 0 : b.lit * (r() < 0.2 ? 1.8 : 1);
      for (let c = 0; c < cols; c++) {
        const on = r() < lit;
        out.push({ x: ox + c * cw + cw * 0.18, y: b.top + ch * 0.8 + row * ch + ch * 0.2, w: cw * 0.64, h: ch * 0.55, on, col: pickOf(r, warm), lightTheme });
      }
    }
    return out;
  }
  S.world('skyline', {
    emblemTop: true,
    layout(W, H, k, r, s) {
      const hy = H * between(r, 0.7, 0.74);
      const moon = { x: W * between(r, 0.6, 0.85), y: H * between(r, 0.13, 0.24), r: H * between(r, 0.045, 0.06) };
      const centre = W * between(r, 0.32, 0.6);
      const layers = [
        { t: 0, minH: 0.14, maxH: 0.45, minW: 0.016, maxW: 0.04 },
        { t: 0.5, minH: 0.1, maxH: 0.34, minW: 0.026, maxW: 0.06 },
        { t: 1, minH: 0.05, maxH: 0.2, minW: 0.045, maxW: 0.09 },
      ];
      const tints = [mix(k.accent, 'FFFFFF', 0.45), mix(k.accent2, 'FFFFFF', 0.45)];
      const buildings = [];
      const beacons = [];
      for (const ly of layers) {
        let x = -W * 0.03;
        while (x < W * 1.02) {
          const w = W * between(r, ly.minW, ly.maxW);
          const near = Math.exp(-Math.pow((x + w / 2 - centre) / (W * 0.22), 2));
          const h = H * lerp(ly.minH, ly.maxH, Math.min(1, r() * 0.6 + near * 0.7)) * (ly.t === 1 ? 1 : 1);
          const top = hy - h;
          const style = pickOf(r, ['flat', 'flat', 'step', 'spire', 'antenna', 'slope', 'crown']);
          const b = { x, w, h, top, t: ly.t, style, seed: (r() * 4294967296) >>> 0, lit: between(r, 0.15, 0.5), tint: pickOf(r, tints) };
          buildings.push(b);
          if ((style === 'spire' || style === 'antenna') && h > H * 0.2) beacons.push({ x: x + w / 2, y: top - (style === 'spire' ? h * 0.22 : h * 0.12), ph: r() * TAU });
          x += w * between(r, 0.86, 1.06) + (ly.t === 1 ? W * between(r, 0, 0.012) : 0);
        }
      }
      return { hy, moon, buildings, beacons, centre };
    },
    paint(ctx, W, H, k, L, r, s) {
      const p = sky(k);
      const { hy, moon } = L;
      const light = p.light;
      if (light) vgrad(ctx, W, H, [[0, hex(p.top)], [0.6, hex(p.mid)], [hy / H, hex(mix(p.low, 'FFFFFF', 0.2))], [1, hex(p.low)]]);
      else vgrad(ctx, W, H, [[0, hex(p.top)], [0.4, hex(mix(p.top, p.mid, 0.6))], [hy / H, hex(mix(k.bg, k.accent, 0.38))], [1, hex(p.mid)]]);
      if (!light) starField(ctx, W, 0, hy * 0.55, r, k, 200, s, true);
      // moon (or the sun by day)
      glow(ctx, moon.x, moon.y, moon.r * 9, light ? 'FFFFFF' : mix(k.accent2, 'FFFFFF', 0.5), light ? 0.55 : 0.2);
      ctx.fillStyle = hex(light ? 'FFFFFF' : mix('FFF8EC', k.accent2, 0.15));
      ctx.beginPath(); ctx.arc(moon.x, moon.y, moon.r, 0, TAU); ctx.fill();
      if (!light) {
        ctx.fillStyle = rgba(mix(k.bg, k.accent2, 0.2), 0.08);
        for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(moon.x + between(r, -0.5, 0.5) * moon.r, moon.y + between(r, -0.5, 0.5) * moon.r, moon.r * between(r, 0.1, 0.25), 0, TAU); ctx.fill(); }
      }
      // city glow on low clouds
      glow(ctx, L.centre, hy, W * 0.6, k.accent, light ? 0.12 : 0.32);
      ctx.save();
      ctx.filter = `blur(${Math.max(1, Math.round(10 * s))}px)`;
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = rgba(light ? 'FFFFFF' : mix(k.accent, k.accent2, r()), light ? 0.5 : between(r, 0.08, 0.2));
        ctx.beginPath(); ctx.ellipse(r() * W, hy * between(r, 0.25, 0.75), W * between(r, 0.08, 0.25), H * between(r, 0.006, 0.02), 0, 0, TAU); ctx.fill();
      }
      ctx.restore();
      // buildings, far to near
      const nearC = light ? mix(p.near, k.bg, 0.15) : mix(k.deep, '000000', 0.35);
      const farC = light ? mix(p.far, p.near, 0.25) : mix(k.bg, k.accent2, 0.18);
      let lastT = -1;
      for (const b of L.buildings) {
        if (b.t !== lastT) {
          if (lastT >= 0) band(ctx, W, hy - H * 0.01, H * 0.05, light ? 'FFFFFF' : mix(k.bg, k.accent, 0.4), light ? 0.35 : 0.3);
          lastT = b.t;
        }
        const body = mix(farC, nearC, b.t);
        const bg = ctx.createLinearGradient(0, b.top, 0, hy);
        bg.addColorStop(0, hex(mix(body, light ? 'FFFFFF' : k.accent2, light ? 0.12 : 0.1)));
        bg.addColorStop(1, hex(body));
        ctx.fillStyle = bg;
        ctx.beginPath();
        const { x, w, top } = b;
        switch (b.style) {
          case 'step':
            ctx.rect(x, top + b.h * 0.12, w, b.h); ctx.rect(x + w * 0.15, top + b.h * 0.05, w * 0.7, b.h); ctx.rect(x + w * 0.32, top, w * 0.36, b.h); break;
          case 'spire':
            ctx.rect(x, top, w, b.h + 2); ctx.moveTo(x + w * 0.2, top); ctx.lineTo(x + w / 2, top - b.h * 0.22); ctx.lineTo(x + w * 0.8, top); break;
          case 'antenna':
            ctx.rect(x, top, w, b.h + 2); ctx.rect(x + w * 0.47, top - b.h * 0.12, Math.max(1, w * 0.05), b.h * 0.12); break;
          case 'slope':
            ctx.moveTo(x, top + b.h * 0.1); ctx.lineTo(x + w, top); ctx.lineTo(x + w, hy + 2); ctx.lineTo(x, hy + 2); break;
          case 'crown':
            ctx.rect(x, top, w, b.h + 2); ctx.rect(x + w * 0.1, top - b.h * 0.04, w * 0.8, b.h * 0.04); ctx.rect(x + w * 0.25, top - b.h * 0.08, w * 0.5, b.h * 0.04); break;
          default:
            ctx.rect(x, top, w, b.h + 2);
        }
        ctx.fill();
        // the edge facing the moon catches a little light
        ctx.fillStyle = rgba(light ? 'FFFFFF' : mix(k.accent2, 'FFFFFF', 0.4), light ? 0.35 : 0.14 + b.t * 0.06);
        ctx.fillRect(b.x + (moon.x > b.x ? w - Math.max(1, 2 * s) : 0), top, Math.max(1, 2 * s), b.h);
        // windows
        if (b.t > 0 || !light) {
          for (const wi of windowsOf(b, s, light)) {
            if (wi.y > hy - 2) continue;
            if (light) ctx.fillStyle = wi.on ? rgba('FFFFFF', 0.4) : rgba(mix(body, k.accent2, 0.3), 0.5);
            else ctx.fillStyle = wi.on ? rgba(wi.col, lerp(0.55, 0.95, b.t)) : rgba('FFFFFF', 0.035);
            ctx.fillRect(wi.x, wi.y, wi.w, wi.h);
          }
        }
      }
      for (const bc of L.beacons) {
        glow(ctx, bc.x, bc.y, 10 * s, 'FF3B3B', 0.5);
        ctx.fillStyle = '#FF6B6B';
        ctx.beginPath(); ctx.arc(bc.x, bc.y, Math.max(1, 1.6 * s), 0, TAU); ctx.fill();
      }
      // the quay, with a row of lamps
      ctx.fillStyle = hex(mix(nearC, '000000', 0.3));
      ctx.fillRect(0, hy - 3 * s, W, 7 * s);
      for (let x = between(r, 0, 40) * s; x < W; x += 46 * s) {
        glow(ctx, x, hy - 10 * s, 14 * s, light ? 'FFFFFF' : 'FFD98A', light ? 0.2 : 0.5);
        ctx.fillStyle = light ? rgba('FFFFFF', 0.7) : '#FFE7B0';
        ctx.fillRect(x - 1 * s, hy - 11 * s, 2 * s, 2 * s);
      }
      // the bay mirrors it all
      ctx.fillStyle = hex(light ? mix(p.low, p.near, 0.2) : mix(k.deep, k.bg, 0.4));
      ctx.fillRect(0, hy + 4 * s, W, H);
      reflect(ctx, W, H, hy + 4 * s, s, r, { amp: 4, alpha: light ? 0.6 : 0.7, squash: 1 });
      const wg = ctx.createLinearGradient(0, hy, 0, H);
      wg.addColorStop(0, rgba(light ? 'FFFFFF' : k.deep, light ? 0.1 : 0.25));
      wg.addColorStop(1, rgba(light ? p.near : '000000', light ? 0.3 : 0.55));
      ctx.fillStyle = wg;
      ctx.fillRect(0, hy, W, H - hy);
      // broken streaks of light under the brightest buildings
      for (const b of L.buildings) {
        if (b.t === 0 || light) continue;
        const n = Math.round(b.w / (6 * s) * b.lit * 3);
        for (let i = 0; i < n; i++) {
          const y = hy + 6 * s + Math.pow(r(), 1.4) * (H - hy) * 0.9;
          const w = between(r, 3, 22) * s;
          ctx.fillStyle = rgba(pickOf(r, ['FFD98A', 'FFE7B0', b.tint]), between(r, 0.12, 0.5) * (1 - (y - hy) / (H - hy) * 0.6));
          ctx.fillRect(b.x + r() * b.w - w / 2, y, w, Math.max(1, 1.3 * s));
        }
      }
      vignette(ctx, W, H, light ? p.near : '000000', light ? 0.15 : 0.45);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const light = isLight(k);
        const flips = [];
        for (const b of L.buildings) {
          if (b.t === 0) continue;
          const ws = windowsOf(b, s, light).filter(w => w.y < L.hy - 2);
          const n = Math.round(ws.length * 0.02 * b.t);
          for (let i = 0; i < n; i++) {
            const w = ws[Math.floor(r() * ws.length)];
            flips.push({ w, period: between(r, 18, 60), ph: r() * 60, body: mix(light ? mix(sky(k).far, sky(k).near, 0.25) : mix(k.bg, k.accent2, 0.18), light ? sky(k).near : mix(k.deep, '000000', 0.35), b.t) });
          }
        }
        const glints = [];
        if (!light) {
          for (const b of L.buildings) {
            if (b.t === 0) continue;
            for (let i = 0; i < 3; i++) glints.push({ x: b.x + r() * b.w, y: L.hy + 8 * s + Math.pow(r(), 1.3) * (H - L.hy) * 0.8, w: between(r, 4, 20) * s, sp: between(r, 1, 3), ph: r() * TAU, col: rgba(pickOf(r, ['FFD98A', 'FFE7B0', b.tint]), 1) });
          }
        }
        return { L, W, H, s, light, flips, glints, red: softSprite('FF3B3B', 32), white: softSprite('FFFFFF', 32), planeAt: r() * 80 };
      },
      frame(ctx, m, t) {
        const { L, W, s } = m;
        const sec = t / 1000;
        ctx.save();
        // windows switching on and off, now and then
        for (const f of m.flips) {
          const u = ((sec + f.ph) % f.period) / f.period;
          const flipped = u > 0.55 ? clamp((u - 0.55) * 12, 0, 1) * clamp((1 - u) * 12, 0, 1) : 0;
          if (flipped <= 0) continue;
          ctx.globalAlpha = flipped;
          if (f.w.on) ctx.fillStyle = m.light ? rgba(f.body, 0.8) : 'rgba(0,0,0,.75)';
          else ctx.fillStyle = m.light ? 'rgba(255,255,255,.5)' : rgba(f.w.col, 0.9);
          ctx.fillRect(f.w.x, f.w.y, f.w.w, f.w.h);
        }
        // red lights on the tall towers
        for (const bc of L.beacons) {
          const a = Math.pow(Math.max(0, Math.sin(sec * 2.2 + bc.ph)), 6);
          if (a > 0.02) blob(ctx, m.red, bc.x, bc.y, 16 * s, a * 0.9);
        }
        // light dancing on the water
        for (const g of m.glints) {
          const a = Math.pow(twinkle(sec, g.sp, g.ph), 3);
          if (a < 0.05) continue;
          ctx.globalAlpha = a * 0.7;
          ctx.fillStyle = g.col;
          ctx.fillRect(g.x - g.w / 2, g.y, g.w, Math.max(1, 1.3 * s));
        }
        // a plane crossing high up, once in a while
        const cycle = 90, ph = (sec + m.planeAt) % cycle;
        if (ph < 40) {
          const u = ph / 40;
          const x = lerp(-0.05, 1.05, u) * W, y = L.hy * 0.18 + u * L.hy * 0.05;
          blob(ctx, m.white, x, y, 5 * s, 0.9);
          if (Math.sin(sec * 7) > 0.6) blob(ctx, m.red, x - 6 * s, y + 1 * s, 9 * s, 0.9);
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Lantern lake: hundreds of glowing lanterns rising over a still lake
  // ======================================================================
  function lantern(ctx, x, y, size, k, a, flick) {
    const hot = mix(k.accent, 'FFE9B0', 0.55), warm = mix(k.accent, 'FF8A3D', 0.25);
    if (size < 3) {
      ctx.globalAlpha = a;
      ctx.fillStyle = hex(hot);
      ctx.fillRect(x - size / 2, y - size / 2, size, size * 1.2);
      return;
    }
    const w = size * 0.78, h = size * 1.15;
    ctx.globalAlpha = a;
    const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
    g.addColorStop(0, hex(mix(warm, k.deep, 0.25)));
    g.addColorStop(0.55, hex(warm));
    g.addColorStop(1, hex(mix(hot, 'FFFFFF', 0.25 * (flick || 1))));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y - h / 2 + size * 0.06);
    ctx.quadraticCurveTo(x, y - h / 2 - size * 0.08, x + w / 2, y - h / 2 + size * 0.06);
    ctx.lineTo(x + w * 0.38, y + h / 2);
    ctx.quadraticCurveTo(x, y + h / 2 + size * 0.06, x - w * 0.38, y + h / 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = rgba('FFFFFF', 0.5 * (flick || 1));
    ctx.beginPath(); ctx.ellipse(x, y + h / 2 - size * 0.02, w * 0.3, size * 0.06, 0, 0, TAU); ctx.fill();
  }
  S.world('lanterns', {
    emblemTop: true,
    layout(W, H, k, r, s) {
      const hy = H * between(r, 0.62, 0.66);
      const list = [];
      const n = Math.round(300 * clamp(W / H / 1.78, 0.6, 1.6));
      for (let i = 0; i < n; i++) {
        const z = Math.pow(r(), 2.4);
        const size = lerp(2, 52, Math.pow(z, 1.5)) * s;
        const y = hy - size * 1.5 - Math.pow(r(), 1.2) * H * lerp(0.22, 0.6, z);
        list.push({ x: r() * W, y, z, size, ph: r() * TAU });
      }
      list.sort((a, b) => a.z - b.z);
      return { hy, list, pier: r() < 0.5 ? 'left' : 'right', moon: { x: W * between(r, 0.15, 0.85), y: H * between(r, 0.1, 0.2) } };
    },
    paint(ctx, W, H, k, L, r, s) {
      const p = sky(k);
      const { hy } = L;
      const light = p.light;
      const top = light ? mix(k.bg, k.accent2, 0.35) : mix(k.deep, '000000', 0.3);
      const horizon = light ? mix(k.bg, k.accent, 0.35) : mix(k.bg, k.accent, 0.42);
      vgrad(ctx, W, H, [[0, hex(top)], [0.55, hex(mix(top, horizon, 0.55))], [hy / H, hex(horizon)], [1, hex(top)]]);
      if (!light) starField(ctx, W, 0, hy * 0.7, r, k, 300, s, true);
      ctx.fillStyle = rgba('FFFFFF', light ? 0.8 : 0.85);
      ctx.beginPath(); ctx.arc(L.moon.x, L.moon.y, H * 0.022, 0, TAU); ctx.fill();
      ctx.fillStyle = hex(top);
      ctx.beginPath(); ctx.arc(L.moon.x + H * 0.009, L.moon.y - H * 0.005, H * 0.02, 0, TAU); ctx.fill();
      glow(ctx, W / 2, hy, W * 0.55, k.accent, light ? 0.25 : 0.35);
      // far hills
      const hillC = light ? mix(p.near, k.bg, 0.45) : mix(k.deep, k.bg, 0.35);
      for (let i = 0; i < 2; i++) {
        const fy = ridgeFn(W, hy, H * (i ? 0.045 : 0.09), r, { cells: i ? 6 : 3, sharp: 0.4 });
        ctx.fillStyle = hex(mix(hillC, light ? p.near : '000000', i * 0.3));
        fillUnder(ctx, W, H, fy, Math.max(2, W / 400));
        ctx.fill();
        ctx.save();
        ctx.clip();
        band(ctx, W, hy, H * 0.03, mix(k.accent, horizon, 0.4), 0.35);
        ctx.restore();
      }
      // the lanterns, far to near
      const halo = softSprite(mix(k.accent, 'FFD08A', 0.4), 64);
      ctx.save();
      for (const l of L.list) {
        ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
        blob(ctx, halo, l.x, l.y, l.size * (2 + l.z * 1.5), lerp(0.1, 0.3, l.z) * (light ? 0.5 : 1));
        ctx.globalCompositeOperation = 'source-over';
        lantern(ctx, l.x, l.y, l.size, k, lerp(0.75, 1, l.z));
      }
      ctx.restore();
      // the lake
      ctx.fillStyle = hex(mix(top, horizon, 0.25));
      ctx.fillRect(0, hy, W, H - hy);
      reflect(ctx, W, H, hy, s, r, { amp: 4, alpha: 0.75 });
      const wg = ctx.createLinearGradient(0, hy, 0, H);
      wg.addColorStop(0, rgba(horizon, 0.15));
      wg.addColorStop(1, rgba(light ? p.near : '000000', light ? 0.35 : 0.5));
      ctx.fillStyle = wg;
      ctx.fillRect(0, hy, W, H - hy);
      ctx.save();
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
      for (const l of L.list) {
        if (l.z < 0.12) continue;
        const ry = hy + (hy - l.y) * 0.9;
        if (ry > H) continue;
        for (let i = 0; i < 3; i++) {
          const w = l.size * between(r, 0.4, 1.4);
          ctx.fillStyle = rgba(mix(k.accent, 'FFE9B0', 0.5), between(r, 0.15, 0.4));
          ctx.fillRect(l.x - w / 2 + between(r, -1, 1) * l.size * 0.3, ry + between(r, -1, 1) * l.size * 0.8, w, Math.max(1, l.size * 0.06));
        }
      }
      ctx.restore();
      // a wooden pier on one side, with a few lanterns about to go up
      const left = L.pier === 'left';
      const pierC = light ? mix(p.near, '000000', 0.25) : mix(k.deep, '000000', 0.6);
      const py = H * 0.86;
      ctx.fillStyle = hex(pierC);
      const px0 = left ? -10 : W + 10, px1 = left ? W * 0.3 : W * 0.7;
      ctx.beginPath();
      ctx.moveTo(px0, py - H * 0.01); ctx.lineTo(px1, py + H * 0.004); ctx.lineTo(px1, py + H * 0.022); ctx.lineTo(px0, py + H * 0.035); ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgba(mix(k.accent, 'FFD08A', 0.3), light ? 0.25 : 0.35);
      ctx.lineWidth = Math.max(1, 1.2 * s);
      ctx.beginPath(); ctx.moveTo(px0, py - H * 0.01); ctx.lineTo(px1, py + H * 0.004); ctx.stroke();
      for (let i = 0; i <= 6; i++) {
        const x = lerp(px0, px1, i / 6), w = 8 * s;
        ctx.fillRect(x - w / 2, py - H * 0.03, w, H);
        if (i % 2 === 1) {
          const lx = x, ly = py - H * 0.045;
          ctx.save(); ctx.globalCompositeOperation = 'lighter'; blob(ctx, halo, lx, ly, 40 * s, 0.6); ctx.restore();
          lantern(ctx, lx, ly, 18 * s, k, 1);
          ctx.globalAlpha = 1;
          ctx.fillStyle = hex(pierC);
        }
      }
      ctx.globalAlpha = 1;
      vignette(ctx, W, H, light ? p.near : '000000', light ? 0.2 : 0.5);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const rising = [];
        for (let i = 0; i < 24; i++) rising.push({ x: r() * W, z: between(r, 0.3, 1), sp: between(r, 0.6, 1.2), ph: r(), sway: r() * TAU });
        const flick = L.list.filter(l => l.z > 0.25).map(l => ({ l, sp: between(r, 3, 7), ph: r() * TAU }));
        return { L, W, H, s, k, rising, flick, halo: softSprite(mix(k.accent, 'FFD08A', 0.4), 64), period: 70 };
      },
      frame(ctx, m, t) {
        const { L, H, s, k } = m;
        const sec = t / 1000;
        ctx.save();
        // the painted lanterns flicker
        ctx.globalCompositeOperation = 'lighter';
        for (const f of m.flick) {
          const a = 0.18 * (0.5 + 0.5 * Math.sin(sec * f.sp + f.ph) * Math.sin(sec * f.sp * 1.7 + f.ph));
          blob(ctx, m.halo, f.l.x, f.l.y, f.l.size * 2.2, a);
        }
        // new lanterns rise from the lake and drift away
        for (const l of m.rising) {
          const u = ((sec / m.period) * l.sp + l.ph) % 1;
          const size = lerp(14, 40, l.z) * s * (1 - u * 0.65);
          const y = lerp(L.hy - size, -size * 2, Math.pow(u, 0.9));
          const x = l.x + Math.sin(sec * 0.4 + l.sway) * 18 * s * l.z + u * 60 * s;
          const a = Math.min(1, u * 8) * Math.min(1, (1 - u) * 3);
          ctx.globalCompositeOperation = 'lighter';
          blob(ctx, m.halo, x, y, size * 3.5, 0.4 * a);
          ctx.globalCompositeOperation = 'source-over';
          lantern(ctx, x, y, size, k, a, 0.8 + 0.2 * Math.sin(sec * 6 + l.sway));
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Sea gate: a shrine gate standing in the sea as the sun goes down
  // ======================================================================
  // part: 'body' (pillars and beams) or 'top' (the curved beam on top)
  function gatePath(ctx, g, part, drop) {
    const { x, base, h, w } = g;
    const pw = w * 0.065;
    const lx = x - w * 0.36, rx = x + w * 0.36;
    ctx.beginPath();
    if (part === 'top') {
      const ty = base - h * 0.903 + (drop || 0), th = h * 0.06;
      ctx.moveTo(x - w * 0.64, ty - th * 1.6);
      ctx.quadraticCurveTo(x, ty - th * 0.2, x + w * 0.64, ty - th * 1.6);
      ctx.lineTo(x + w * 0.6, ty - th * 0.8);
      ctx.quadraticCurveTo(x, ty + th * 0.75, x - w * 0.6, ty - th * 0.8);
      ctx.closePath();
      return;
    }
    // pillars, a little wider at the foot
    ctx.moveTo(lx - pw * 0.42, base - h * 0.88); ctx.lineTo(lx + pw * 0.42, base - h * 0.88); ctx.lineTo(lx + pw * 0.55, base); ctx.lineTo(lx - pw * 0.55, base); ctx.closePath();
    ctx.moveTo(rx - pw * 0.42, base - h * 0.88); ctx.lineTo(rx + pw * 0.42, base - h * 0.88); ctx.lineTo(rx + pw * 0.55, base); ctx.lineTo(rx - pw * 0.55, base); ctx.closePath();
    // lower beam
    ctx.rect(x - w * 0.47, base - h * 0.7, w * 0.94, h * 0.055);
    // middle post
    ctx.rect(x - pw * 0.3, base - h * 0.88, pw * 0.6, h * 0.18);
    // the beam under the top one
    ctx.rect(x - w * 0.5, base - h * 0.905, w * 1.0, h * 0.04);
  }
  S.world('torii', {
    emblemTop: true,
    layout(W, H, k, r) {
      const hy = H * between(r, 0.55, 0.59);
      const left = r() < 0.6;
      return {
        hy,
        sun: { x: W * (left ? between(r, 0.58, 0.72) : between(r, 0.28, 0.42)), y: hy - H * between(r, 0.05, 0.1), r: H * 0.11 },
        gate: { x: W * (left ? between(r, 0.24, 0.32) : between(r, 0.68, 0.76)), base: H * 0.83, h: H * 0.46, w: H * 0.46 },
        islands: [0, 1, 2].map(() => ({ x: r() * W, w: W * between(r, 0.08, 0.22), h: H * between(r, 0.012, 0.04) })),
        clouds: [0, 1, 2, 3, 4, 5].map(() => ({ x: r() * W, y: hy * between(r, 0.15, 0.8), w: W * between(r, 0.2, 0.5), h: H * between(r, 0.012, 0.03) })),
      };
    },
    paint(ctx, W, H, k, L, r, s) {
      const p = sky(k);
      const { hy, sun, gate } = L;
      const light = p.light;
      const top = light ? mix(k.bg, k.accent2, 0.4) : mix(k.deep, k.accent2, 0.18);
      const low = light ? mix(k.bg, k.accent, 0.3) : mix(k.accent, k.bg, 0.35);
      vgrad(ctx, W, H, [[0, hex(top)], [hy / H * 0.6, hex(mix(top, low, 0.5))], [hy / H, hex(mix(low, 'FFE8C8', light ? 0.4 : 0.25))], [1, hex(top)]]);
      if (!light) starField(ctx, W, 0, hy * 0.35, r, k, 120, s, true);
      // the sun
      glow(ctx, sun.x, sun.y, W * 0.5, k.accent, light ? 0.3 : 0.5);
      glow(ctx, sun.x, sun.y, sun.r * 2.4, mix(k.accent, 'FFF0D0', 0.6), 0.7);
      const sg = ctx.createLinearGradient(0, sun.y - sun.r, 0, sun.y + sun.r);
      sg.addColorStop(0, hex(mix(k.accent, 'FFF6E0', 0.75)));
      sg.addColorStop(1, hex(mix(k.accent, 'FFE2B0', 0.35)));
      ctx.fillStyle = sg;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, hy); ctx.clip();
      ctx.beginPath(); ctx.arc(sun.x, sun.y, sun.r, 0, TAU); ctx.fill();
      ctx.restore();
      // long clouds, lit from below
      for (const c of L.clouds) {
        const near = c.y / hy;
        const litC = mix(k.accent, 'FFE2B8', 0.45), darkC = light ? mix(k.bg, k.accent2, 0.3) : mix(top, k.accent2, 0.3);
        ctx.save();
        ctx.globalAlpha = light ? 0.75 : 0.85;
        for (let i = 0; i < 18; i++) {
          const px = c.x + (r() - 0.5) * c.w, ph = c.h * between(r, 0.6, 1.4), pw = c.w * between(r, 0.08, 0.25);
          const g = ctx.createLinearGradient(0, c.y - ph, 0, c.y + ph);
          g.addColorStop(0, rgba(darkC, 0.9));
          g.addColorStop(0.65, rgba(mix(darkC, litC, 0.55 + near * 0.3), 0.95));
          g.addColorStop(1, rgba(litC, 0.9));
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.ellipse(px, c.y + (r() - 0.5) * c.h, pw, ph, 0, 0, TAU); ctx.fill();
        }
        ctx.restore();
      }
      // islands on the horizon
      const isl = light ? mix(p.near, k.bg, 0.5) : mix(k.deep, k.accent2, 0.25);
      for (const i of L.islands) {
        ctx.fillStyle = hex(isl);
        ctx.beginPath();
        ctx.moveTo(i.x - i.w / 2, hy + 1);
        ctx.bezierCurveTo(i.x - i.w * 0.3, hy - i.h * 1.2, i.x - i.w * 0.05, hy - i.h * 1.6, i.x + i.w * 0.1, hy - i.h);
        ctx.bezierCurveTo(i.x + i.w * 0.25, hy - i.h * 0.7, i.x + i.w * 0.35, hy - i.h * 0.3, i.x + i.w / 2, hy + 1);
        ctx.fill();
      }
      // the sea
      const seaTop = mix(low, k.deep, 0.35), seaBot = light ? mix(p.near, k.deep, 0.3) : mix(k.deep, '000000', 0.4);
      const sea = ctx.createLinearGradient(0, hy, 0, H);
      sea.addColorStop(0, hex(seaTop));
      sea.addColorStop(1, hex(seaBot));
      ctx.fillStyle = sea;
      ctx.fillRect(0, hy, W, H - hy);
      reflect(ctx, W, H, hy, s, r, { amp: 9, alpha: 0.45, squash: 1.6 });
      // waves, closer together far away
      ctx.save();
      for (let i = 0; i < 700 * Math.min(2.2, W / 1920); i++) {
        const u = Math.pow(r(), 1.8);
        const y = hy + 2 + u * (H - hy);
        const w = (8 + u * 120) * s * between(r, 0.4, 1.2);
        const x = r() * W;
        ctx.strokeStyle = r() < 0.5 ? rgba(mix(seaTop, 'FFFFFF', 0.3), 0.12 + u * 0.1) : rgba(seaBot, 0.3);
        ctx.lineWidth = Math.max(1, (0.6 + u * 2.4) * s);
        ctx.beginPath(); ctx.moveTo(x - w / 2, y); ctx.quadraticCurveTo(x, y - (1 + u * 4) * s, x + w / 2, y); ctx.stroke();
      }
      ctx.restore();
      // the path of light on the water
      const glit = mix(k.accent, 'FFF4DC', 0.6);
      for (let i = 0; i < 900 * Math.min(2.2, W / 1920); i++) {
        const u = Math.pow(r(), 1.5);
        const y = hy + 1 + u * (H - hy);
        const spread = sun.r * (0.6 + u * 3.5);
        const x = sun.x + (r() + r() + r() - 1.5) / 1.5 * spread;
        const w = (3 + u * 40) * s * between(r, 0.3, 1);
        ctx.fillStyle = rgba(glit, between(r, 0.25, 0.85) * (1 - u * 0.5));
        ctx.fillRect(x - w / 2, y, w, Math.max(1, (0.8 + u * 2) * s));
      }
      // the gate and its wobbly reflection
      const gc = makeCanvas(W, H);
      const gx = gc.getContext('2d');
      const body = light ? mix(k.accent, 'D8322A', 0.45) : mix(mix(k.accent, 'D8322A', 0.5), k.deep, 0.35);
      const gg = gx.createLinearGradient(gate.x - gate.w / 2, 0, gate.x + gate.w / 2, 0);
      const toSun = sun.x > gate.x;
      gg.addColorStop(toSun ? 0 : 1, hex(mix(body, '000000', 0.3)));
      gg.addColorStop(toSun ? 1 : 0, hex(mix(body, 'FFD0A0', 0.2)));
      gx.fillStyle = gg;
      gatePath(gx, gate, 'body');
      gx.fill();
      // black feet
      gx.save();
      gx.clip();
      gx.fillStyle = hex(mix(k.deep, '000000', 0.5));
      gx.fillRect(0, gate.base - gate.h * 0.07, W, H);
      gx.restore();
      // the top beam: black on top, the gate's colour underneath
      gatePath(gx, gate, 'top');
      gx.fillStyle = hex(mix(k.deep, '000000', 0.5));
      gx.fill();
      gx.save();
      gx.clip();
      gatePath(gx, gate, 'top', gate.h * 0.028);
      gx.fillStyle = gg;
      gx.fill();
      gx.restore();
      ctx.save();
      const band2 = Math.max(1, Math.round(2 * s));
      for (let d = 0; d < H - gate.base; d += band2) {
        const sy = gate.base - d * 1.0 - band2;
        if (sy < 0) break;
        const off = Math.sin(d / (5 * s)) * (2 + d * 0.04) * s;
        ctx.globalAlpha = 0.5 * (1 - d / (H - gate.base) * 0.6);
        ctx.drawImage(gc, 0, sy, W, band2, off, gate.base + d, W, band2 + 0.5);
      }
      ctx.restore();
      ctx.drawImage(gc, 0, 0);
      // little ripples round the pillars
      ctx.strokeStyle = rgba(glit, 0.35);
      ctx.lineWidth = Math.max(1, 1.2 * s);
      for (const px of [gate.x - gate.w * 0.36, gate.x + gate.w * 0.36]) {
        for (let i = 1; i <= 3; i++) { ctx.beginPath(); ctx.ellipse(px, gate.base, gate.w * 0.04 * i, gate.w * 0.008 * i, 0, 0, TAU); ctx.stroke(); }
      }
      // a few birds
      ctx.strokeStyle = hex(light ? p.near : mix(k.deep, '000000', 0.4));
      ctx.lineWidth = Math.max(1, 1.8 * s);
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) bird(ctx, sun.x + between(r, -0.25, 0.2) * W, hy * between(r, 0.3, 0.6), between(r, 6, 12) * s, r());
      vignette(ctx, W, H, light ? p.near : '000000', light ? 0.15 : 0.4);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const glints = [];
        for (let i = 0; i < 160; i++) {
          const u = Math.pow(r(), 1.5);
          glints.push({ x: L.sun.x + (r() + r() + r() - 1.5) / 1.5 * L.sun.r * (0.6 + u * 3.5), y: L.hy + 2 + u * (H - L.hy), w: (4 + u * 36) * s, sp: between(r, 1.2, 3.5), ph: r() * TAU });
        }
        return { L, W, H, s, k, glints, glit: rgba(mix(k.accent, 'FFFFFF', 0.7), 1), dark: hex(isLight(k) ? sky(k).near : mix(k.deep, '000000', 0.4)), birdAt: r() * 50 };
      },
      frame(ctx, m, t) {
        const { L, W, s } = m;
        const sec = t / 1000;
        ctx.save();
        ctx.fillStyle = m.glit;
        for (const g of m.glints) {
          const a = Math.pow(twinkle(sec, g.sp, g.ph), 4);
          if (a < 0.04) continue;
          ctx.globalAlpha = a;
          ctx.fillRect(g.x - g.w / 2 + Math.sin(sec * 0.5 + g.ph) * 3 * s, g.y, g.w, Math.max(1, 1.6 * s));
        }
        // rings spreading round the pillars
        ctx.strokeStyle = m.glit;
        ctx.lineWidth = Math.max(1, 1.2 * s);
        for (const px of [L.gate.x - L.gate.w * 0.36, L.gate.x + L.gate.w * 0.36]) {
          for (let i = 0; i < 2; i++) {
            const u = ((sec / 4) + i * 0.5) % 1;
            ctx.globalAlpha = (1 - u) * 0.4;
            ctx.beginPath(); ctx.ellipse(px, L.gate.base, L.gate.w * (0.04 + u * 0.14), L.gate.w * (0.008 + u * 0.025), 0, 0, TAU); ctx.stroke();
          }
        }
        // birds gliding across now and then
        const cycle = 55, ph = (sec + m.birdAt) % cycle;
        if (ph < 30) {
          const u = ph / 30;
          ctx.globalAlpha = Math.min(1, Math.min(u, 1 - u) * 6);
          ctx.strokeStyle = m.dark;
          ctx.lineWidth = Math.max(1, 1.8 * s);
          ctx.lineCap = 'round';
          for (let i = 0; i < 3; i++) bird(ctx, lerp(1.1, -0.1, u) * W + i * 30 * s, L.hy * 0.35 + i * 14 * s + Math.sin(u * 5 + i) * 8 * s, 10 * s, twinkle(sec, 6, i));
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Ringed planet: a giant world with rings, a small moon and a far sun
  // ======================================================================
  S.world('planet', {
    emblemTop: true,
    layout(W, H, k, r) {
      const pr = H * between(r, 0.33, 0.38);
      const tilt = between(r, -0.36, -0.2);
      return {
        pc: { x: W * between(r, 0.28, 0.36), y: H * between(r, 0.6, 0.68) }, pr, tilt, cos: Math.cos(tilt), sin: Math.sin(tilt),
        ring: { inner: 1.3, outer: 2.25, flat: between(r, 0.2, 0.26) },
        star: { x: W * between(r, 0.76, 0.9), y: H * between(r, 0.1, 0.2) },
        moon: { x: W * between(r, 0.6, 0.7), y: H * between(r, 0.2, 0.3), r: H * 0.03 },
      };
    },
    paint(ctx, W, H, k, L, r, s) {
      const c = holeColours(k);
      const { pc, pr } = L;
      ctx.fillStyle = hex(c.space);
      ctx.fillRect(0, 0, W, H);
      const fw = detailW(W, 260), fh = Math.max(2, Math.round(fw * H / W));
      const neb = field(fw, fh, r, 2.5, 5);
      const nA = rgbOf(mix(c.space, k.accent2, 0.7)), nB = rgbOf(mix(c.space, k.accent, 0.6));
      const pic = fieldCanvas(fw, fh, neb, (v, x, y) => {
        const band = Math.exp(-Math.pow((y / fh - (0.25 + x / fw * 0.25)) / 0.22, 2));
        const a = clamp((v - 0.38) * 2.2, 0, 1) * band;
        const f2 = smooth(clamp((v - 0.48) * 4, 0, 1));
        return [lerp(nA[0], nB[0], f2), lerp(nA[1], nB[1], f2), lerp(nA[2], nB[2], f2), Math.round(a * 150)];
      });
      ctx.save();
      ctx.filter = `blur(${Math.max(1, Math.round(12 * s))}px)`;
      ctx.drawImage(pic, 0, 0, W, H);
      ctx.restore();
      starField(ctx, W, 0, H, r, k, 1100, s, false);
      // the far sun
      const st = L.star;
      glow(ctx, st.x, st.y, H * 0.5, mix(k.accent, 'FFFFFF', 0.4), 0.3);
      glow(ctx, st.x, st.y, H * 0.06, 'FFFFFF', 0.9);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const [ang, len, a] of [[0, 0.32, 0.5], [Math.PI / 2, 0.18, 0.4], [0.6, 0.1, 0.25], [-0.6, 0.1, 0.25]]) {
        const g = ctx.createLinearGradient(st.x - Math.cos(ang) * H * len, st.y - Math.sin(ang) * H * len, st.x + Math.cos(ang) * H * len, st.y + Math.sin(ang) * H * len);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, rgba(mix('FFFFFF', k.accent, 0.2), a)); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = Math.max(1, 1.5 * s);
        ctx.beginPath(); ctx.moveTo(st.x - Math.cos(ang) * H * len, st.y - Math.sin(ang) * H * len); ctx.lineTo(st.x + Math.cos(ang) * H * len, st.y + Math.sin(ang) * H * len); ctx.stroke();
      }
      ctx.restore();
      const lightAng = Math.atan2(st.y - pc.y, st.x - pc.x);
      // rings: the back half first
      const ringBands = [];
      for (let i = 0; i < 90; i++) ringBands.push({ u: r(), a: between(r, 0.1, 0.8), w: between(r, 0.8, 3) });
      const ringCol = u => mix(mix(k.accent, 'FFF1DC', 0.35), mix(k.accent2, k.accent, 0.4), u);
      const drawRings = (front) => {
        ctx.save();
        ctx.translate(pc.x, pc.y);
        ctx.rotate(L.tilt);
        ctx.scale(1, L.ring.flat);
        ctx.beginPath();
        ctx.rect(-pr * 3, front ? 0 : -pr * 3, pr * 6, pr * 3);
        ctx.clip();
        // a see-through band under the fine rings
        const rin = pr * L.ring.inner, rout = pr * L.ring.outer;
        const rg = ctx.createRadialGradient(0, 0, rin, 0, 0, rout);
        rg.addColorStop(0, rgba(ringCol(0), 0.32));
        rg.addColorStop(0.42, rgba(ringCol(0.42), 0.26));
        rg.addColorStop(0.43, rgba(ringCol(0.42), 0.02));
        rg.addColorStop(0.47, rgba(ringCol(0.47), 0.02));
        rg.addColorStop(0.48, rgba(ringCol(0.48), 0.22));
        rg.addColorStop(1, rgba(ringCol(1), 0.05));
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(0, 0, rout, 0, TAU); ctx.arc(0, 0, rin, 0, TAU, true); ctx.fill('evenodd');
        for (const b of ringBands) {
          if (b.u > 0.42 && b.u < 0.48) continue; // a gap in the rings
          const rad = pr * lerp(L.ring.inner, L.ring.outer, b.u);
          ctx.strokeStyle = rgba(ringCol(b.u), b.a * 0.45);
          ctx.lineWidth = b.w * s;
          ctx.beginPath(); ctx.arc(0, 0, rad, 0, TAU); ctx.stroke();
        }
        ctx.restore();
      };
      drawRings(false);
      // the planet: bands of cloud, lit from the sun's side
      ctx.save();
      ctx.beginPath(); ctx.arc(pc.x, pc.y, pr, 0, TAU); ctx.clip();
      ctx.translate(pc.x, pc.y);
      ctx.rotate(L.tilt);
      ctx.fillStyle = hex(mix(k.accent, k.bg, 0.4));
      ctx.fillRect(-pr, -pr, pr * 2, pr * 2);
      const bandN = noise1(r, 3);
      const cols = [mix(k.accent, k.bg, 0.25), mix(k.accent2, k.bg, 0.35), mix(k.accent, 'FFF1DC', 0.35), mix(k.accent2, k.accent, 0.5), mix(k.bg, k.accent, 0.5)];
      let y = -pr;
      while (y < pr) {
        const h = pr * between(r, 0.03, 0.12);
        const col = pickOf(r, cols);
        const wob = noise1(r, 3);
        ctx.fillStyle = hex(col);
        ctx.beginPath();
        ctx.moveTo(-pr - 5, y);
        for (let x = -pr; x <= pr + 5; x += pr / 60) ctx.lineTo(x, y + wob(x / pr * 4) * h * 0.4);
        for (let x = pr + 5; x >= -pr - 5; x -= pr / 60) ctx.lineTo(x, y + h + wob(x / pr * 4 + 9) * h * 0.4 + bandN(x / pr) * h * 0.2);
        ctx.closePath();
        ctx.fill();
        y += h * 0.8;
      }
      // a big storm
      ctx.fillStyle = rgba(mix(k.accent, 'FFFFFF', 0.25), 0.55);
      ctx.beginPath(); ctx.ellipse(pr * 0.25, -pr * 0.45, pr * 0.12, pr * 0.05, 0, 0, TAU); ctx.fill();
      ctx.rotate(-L.tilt);
      // night side
      const dx = Math.cos(lightAng), dy = Math.sin(lightAng);
      const shade = ctx.createLinearGradient(dx * pr, dy * pr, -dx * pr, -dy * pr);
      shade.addColorStop(0, 'rgba(0,0,0,0)');
      shade.addColorStop(0.42, 'rgba(0,0,0,0.15)');
      shade.addColorStop(0.62, rgba(c.space, 0.88));
      shade.addColorStop(1, rgba(c.space, 0.97));
      ctx.fillStyle = shade;
      ctx.fillRect(-pr, -pr, pr * 2, pr * 2);
      // the rings' shadow across the planet
      ctx.rotate(L.tilt);
      ctx.scale(1, L.ring.flat);
      ctx.strokeStyle = 'rgba(0,0,0,.35)';
      ctx.lineWidth = pr * 0.35 / L.ring.flat * L.ring.flat;
      ctx.beginPath(); ctx.arc(0, -pr * 0.35, pr * 1.55, 0, TAU); ctx.stroke();
      ctx.restore();
      // a thin glowing edge of air on the sunlit side
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const rim = ctx.createLinearGradient(pc.x - dx * pr, pc.y - dy * pr, pc.x + dx * pr, pc.y + dy * pr);
      rim.addColorStop(0.45, rgba(k.accent2, 0));
      rim.addColorStop(1, rgba(mix(k.accent2, 'FFFFFF', 0.4), 0.9));
      ctx.strokeStyle = rim;
      ctx.lineWidth = Math.max(2, 5 * s);
      ctx.shadowColor = hex(k.accent2);
      ctx.shadowBlur = 25 * s;
      ctx.beginPath(); ctx.arc(pc.x, pc.y, pr, 0, TAU); ctx.stroke();
      ctx.restore();
      drawRings(true);
      // the little moon
      const mn = L.moon;
      const mg = ctx.createRadialGradient(mn.x + dx * mn.r * 0.5, mn.y + dy * mn.r * 0.5, mn.r * 0.1, mn.x, mn.y, mn.r);
      mg.addColorStop(0, hex(mix('E8E4F0', k.accent, 0.15)));
      mg.addColorStop(0.6, hex(mix('8A8498', k.accent2, 0.2)));
      mg.addColorStop(1, hex(c.space));
      ctx.fillStyle = mg;
      ctx.beginPath(); ctx.arc(mn.x, mn.y, mn.r, 0, TAU); ctx.fill();
      vignette(ctx, W, H, '000000', 0.5);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const tw = [];
        for (let i = 0; i < 80; i++) {
          const x = r() * W, y = r() * H;
          if (Math.hypot(x - L.pc.x, y - L.pc.y) < L.pr * 1.05) continue;
          tw.push({ x, y, rad: between(r, 0.8, 2) * s, sp: between(r, 0.5, 2.5), ph: r() * TAU });
        }
        return { L, W, H, s, tw, star: softSprite('FFFFFF', 32), glowS: softSprite(mix(k.accent, 'FFFFFF', 0.5), 64), shootAt: r() * 40 };
      },
      frame(ctx, m, t) {
        const { L, W, H, s } = m;
        const sec = t / 1000;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const tw of m.tw) {
          const a = Math.pow(twinkle(sec, tw.sp, tw.ph), 4);
          if (a > 0.05) blob(ctx, m.star, tw.x, tw.y, tw.rad * 4, a * 0.8);
        }
        blob(ctx, m.glowS, L.star.x, L.star.y, H * 0.08, 0.25 + 0.1 * wave(sec, 5));
        // a shooting star now and then
        const cycle = 23, ph = (sec + m.shootAt) % cycle;
        if (ph < 1.2) {
          const u = ph / 1.2;
          const sx = W * (0.45 + ((Math.floor((sec + m.shootAt) / cycle) * 0.37) % 0.4)), sy = H * 0.08;
          const x = sx + u * W * 0.18, y = sy + u * H * 0.12;
          const g = ctx.createLinearGradient(x - W * 0.06, y - H * 0.04, x, y);
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(1, `rgba(255,255,255,${(1 - u) * 0.8})`);
          ctx.strokeStyle = g;
          ctx.lineWidth = Math.max(1, 1.6 * s);
          ctx.beginPath(); ctx.moveTo(x - W * 0.06, y - H * 0.04); ctx.lineTo(x, y); ctx.stroke();
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Reef: under the sea, light pouring down through the surface
  // ======================================================================
  function fish(ctx, x, y, len, ang) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.ellipse(0, 0, len * 0.5, len * 0.18, 0, 0, TAU);
    ctx.moveTo(-len * 0.4, 0);
    ctx.lineTo(-len * 0.72, -len * 0.18);
    ctx.lineTo(-len * 0.66, 0);
    ctx.lineTo(-len * 0.72, len * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  function kelp(ctx, x, y, h, w, sway, r) {
    ctx.beginPath();
    const n = 14;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([x + Math.sin(t * 3 + sway) * w * 2.2 * t, y - h * t]);
    }
    ctx.moveTo(pts[0][0] - w / 2, pts[0][1]);
    for (let i = 1; i <= n; i++) ctx.lineTo(pts[i][0] - w / 2 * (1 - i / n * 0.7), pts[i][1]);
    for (let i = n; i >= 0; i--) ctx.lineTo(pts[i][0] + w / 2 * (1 - i / n * 0.7), pts[i][1]);
    ctx.closePath();
    ctx.fill();
    // leaves
    for (let i = 2; i < n; i += 1) {
      const [px, py] = pts[i];
      const side = i % 2 ? 1 : -1;
      const lw = w * between(r, 1.4, 2.6);
      ctx.beginPath();
      ctx.ellipse(px + side * lw * 0.6, py, lw * 0.75, w * 0.42, side * 0.6, 0, TAU);
      ctx.fill();
    }
  }
  function coralFan(ctx, x, y, size, r, depth) {
    const go = (px, py, ang, len, wd, d) => {
      const x2 = px + Math.cos(ang) * len, y2 = py + Math.sin(ang) * len;
      ctx.lineWidth = wd;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x2, y2); ctx.stroke();
      if (d <= 0) return;
      go(x2, y2, ang - between(r, 0.2, 0.5), len * 0.75, wd * 0.7, d - 1);
      go(x2, y2, ang + between(r, 0.2, 0.5), len * 0.75, wd * 0.7, d - 1);
    };
    ctx.lineCap = 'round';
    go(x, y, -Math.PI / 2 + between(r, -0.2, 0.2), size * 0.35, size * 0.06, depth || 5);
  }
  S.world('reef', {
    emblemTop: true,
    layout(W, H, k, r) {
      const rays = [];
      for (let i = 0; i < 11; i++) rays.push({ x: W * between(r, 0.05, 0.95), ang: between(r, 0.08, 0.26), w: W * between(r, 0.015, 0.06), a: between(r, 0.3, 1) });
      const kelpNear = [];
      for (let i = 0; i < 9; i++) kelpNear.push({ x: (r() < 0.5 ? between(r, -0.02, 0.22) : between(r, 0.78, 1.02)) * W, h: H * between(r, 0.4, 0.85), w: H * between(r, 0.012, 0.022), sway: r() * TAU });
      const kelpFar = [];
      for (let i = 0; i < 26; i++) kelpFar.push({ x: r() * W, h: H * between(r, 0.15, 0.45), w: H * between(r, 0.005, 0.01), sway: r() * TAU });
      const school = { x: W * between(r, 0.55, 0.72), y: H * between(r, 0.38, 0.52), rx: W * 0.14, ry: H * 0.1, n: 150, ang: between(r, -0.3, 0.1) };
      return { rays, kelpNear, kelpFar, school, manta: { x: W * between(r, 0.18, 0.38), y: H * between(r, 0.25, 0.35), w: H * 0.2 } };
    },
    paint(ctx, W, H, k, L, r, s) {
      const light = isLight(k);
      const surf = light ? mix(k.accent2, 'FFFFFF', 0.6) : mix(k.accent2, 'FFFFFF', 0.25);
      const mid = light ? mix(k.bg, k.accent2, 0.35) : mix(k.bg, k.accent2, 0.25);
      const deep = light ? mix(k.deep, k.ink, 0.4) : mix(k.deep, '000000', 0.4);
      vgrad(ctx, W, H, [[0, hex(surf)], [0.18, hex(mix(surf, mid, 0.6))], [0.55, hex(mid)], [1, hex(deep)]]);
      // the rippling surface seen from below
      const fw = detailW(W, 320), fh = Math.max(2, Math.round(fw * H / W * 0.4));
      const cf = field(fw, fh, r, 6, 3, { ridged: true });
      const sc = rgbOf(mix(surf, 'FFFFFF', 0.6));
      const caust = fieldCanvas(fw, fh, cf, v => [sc[0], sc[1], sc[2], Math.round(Math.pow(clamp((v - 0.55) / 0.45, 0, 1), 1.6) * 255)]);
      ctx.save();
      const cg = makeCanvas(W, H * 0.22);
      const cx2 = cg.getContext('2d');
      cx2.drawImage(caust, 0, 0, W, H * 0.22);
      cx2.globalCompositeOperation = 'destination-in';
      const fade = cx2.createLinearGradient(0, 0, 0, H * 0.22);
      fade.addColorStop(0, 'rgba(0,0,0,.9)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      cx2.fillStyle = fade;
      cx2.fillRect(0, 0, W, H * 0.22);
      ctx.globalAlpha = light ? 0.5 : 0.6;
      ctx.drawImage(cg, 0, 0);
      ctx.restore();
      // rays of light
      ctx.save();
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
      for (const ray of L.rays) {
        const len = H * 1.1;
        const x2 = ray.x + Math.tan(ray.ang) * len;
        const g = ctx.createLinearGradient(ray.x, 0, x2, len);
        g.addColorStop(0, rgba(surf, 0.3 * ray.a));
        g.addColorStop(0.6, rgba(surf, 0.08 * ray.a));
        g.addColorStop(1, rgba(surf, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(ray.x - ray.w * 0.3, 0); ctx.lineTo(ray.x + ray.w * 0.3, 0);
        ctx.lineTo(x2 + ray.w, len); ctx.lineTo(x2 - ray.w, len); ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      // far kelp and rocks in the haze
      const hazeC = mix(mid, deep, 0.35);
      ctx.fillStyle = hex(hazeC);
      for (const kp of L.kelpFar) kelp(ctx, kp.x, H * 1.02, kp.h, kp.w, kp.sway, r);
      const far = ridgeFn(W, H * 0.92, H * 0.1, r, { cells: 5, sharp: 0.3 });
      ctx.fillStyle = hex(mix(hazeC, deep, 0.3));
      fillUnder(ctx, W, H, far, Math.max(2, W / 300));
      ctx.fill();
      band(ctx, W, H * 0.86, H * 0.08, mid, 0.5);
      // a ray gliding far away
      const mt = L.manta;
      ctx.fillStyle = rgba(mix(mid, deep, 0.25), 0.8);
      ctx.beginPath();
      ctx.moveTo(mt.x - mt.w * 0.5, mt.y + mt.w * 0.02);
      ctx.quadraticCurveTo(mt.x - mt.w * 0.2, mt.y - mt.w * 0.12, mt.x, mt.y - mt.w * 0.08);
      ctx.quadraticCurveTo(mt.x + mt.w * 0.2, mt.y - mt.w * 0.12, mt.x + mt.w * 0.5, mt.y + mt.w * 0.02);
      ctx.quadraticCurveTo(mt.x + mt.w * 0.15, mt.y + mt.w * 0.02, mt.x + mt.w * 0.04, mt.y + mt.w * 0.14);
      ctx.lineTo(mt.x, mt.y + mt.w * 0.42);
      ctx.lineTo(mt.x - mt.w * 0.04, mt.y + mt.w * 0.14);
      ctx.quadraticCurveTo(mt.x - mt.w * 0.15, mt.y + mt.w * 0.02, mt.x - mt.w * 0.5, mt.y + mt.w * 0.02);
      ctx.fill();
      // a school of fish turning together
      const sch = L.school;
      ctx.fillStyle = rgba(mix(mid, deep, 0.5), 0.85);
      for (let i = 0; i < sch.n; i++) {
        const a = r() * TAU, d = Math.sqrt(r());
        const x = sch.x + Math.cos(a) * sch.rx * d, y = sch.y + Math.sin(a) * sch.ry * d + Math.sin(a * 2) * sch.ry * 0.3;
        fish(ctx, x, y, between(r, 10, 18) * s, sch.ang + between(r, -0.15, 0.15));
      }
      // drifting specks
      for (let i = 0; i < 260 * Math.min(2, W / 1920); i++) {
        ctx.fillStyle = rgba(surf, between(r, 0.1, 0.5));
        ctx.beginPath(); ctx.arc(r() * W, r() * H, between(r, 0.5, 2) * s, 0, TAU); ctx.fill();
      }
      // close by: rocks, coral fans and kelp
      const nearC = mix(deep, '000000', light ? 0.2 : 0.35);
      const rock = ridgeFn(W, H * 1.0, H * 0.14, r, { cells: 4, sharp: 0.5 });
      ctx.fillStyle = hex(nearC);
      fillUnder(ctx, W, H, rock, Math.max(2, W / 300));
      ctx.fill();
      const fanCols = [mix(k.accent, deep, 0.45), mix(k.accent2, deep, 0.5), mix(k.accent, k.accent2, 0.5)];
      for (let i = 0; i < 7; i++) {
        const x = r() * W;
        ctx.strokeStyle = hex(mix(pickOf(r, fanCols), deep, 0.25));
        coralFan(ctx, x, rock(x) + 4 * s, H * between(r, 0.12, 0.24), r, 5);
      }
      ctx.fillStyle = hex(nearC);
      for (const kp of L.kelpNear) kelp(ctx, kp.x, H * 1.02, kp.h, kp.w, kp.sway, r);
      vignette(ctx, W, H, deep, 0.55);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const light = isLight(k);
        const surf = light ? mix(k.accent2, 'FFFFFF', 0.6) : mix(k.accent2, 'FFFFFF', 0.25);
        const bubbles = [];
        for (let i = 0; i < 40; i++) bubbles.push({ x: (i < 20 ? L.kelpNear[0].x : L.kelpNear[L.kelpNear.length - 1].x) + between(r, -30, 30) * s, sp: between(r, 0.04, 0.09), ph: r(), rad: between(r, 1.5, 5) * s, wob: r() * TAU });
        const school = [];
        for (let i = 0; i < 26; i++) school.push({ dx: between(r, -1, 1), dy: between(r, -1, 1), len: between(r, 8, 14) * s, ph: r() * TAU });
        const glints = [];
        for (let i = 0; i < 30; i++) glints.push({ x: r() * W, y: r() * H * 0.15, rad: between(r, 20, 60) * s, sp: between(r, 0.3, 0.8), ph: r() * TAU });
        return { L, W, H, s, light, surf, bubbles, school, glints, spr: softSprite(surf, 64), fishC: rgba(mix(mix(k.bg, k.accent2, 0.25), k.deep, 0.5), 0.8), schoolAt: r() * 60 };
      },
      frame(ctx, m, t) {
        const { L, W, H, s } = m;
        const sec = t / 1000;
        ctx.save();
        // the light on the surface and in the rays shifts gently
        ctx.globalCompositeOperation = m.light ? 'source-over' : 'lighter';
        for (const g of m.glints) {
          blob(ctx, m.spr, g.x + Math.sin(sec * g.sp + g.ph) * 40 * s, g.y, g.rad, 0.12 + 0.1 * Math.sin(sec * g.sp * 1.3 + g.ph));
        }
        ctx.fillStyle = rgba(m.surf, 1);
        for (let i = 0; i < L.rays.length; i++) {
          const ray = L.rays[i];
          const a = 0.06 * ray.a * (0.5 + 0.5 * Math.sin(sec * 0.35 + i * 1.7));
          if (a < 0.005) continue;
          const len = H * 0.9, x2 = ray.x + Math.tan(ray.ang) * len;
          ctx.globalAlpha = a;
          ctx.beginPath();
          ctx.moveTo(ray.x - ray.w * 0.3, 0); ctx.lineTo(ray.x + ray.w * 0.3, 0); ctx.lineTo(x2 + ray.w, len); ctx.lineTo(x2 - ray.w, len); ctx.closePath();
          ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
        // bubbles rising from the kelp
        ctx.strokeStyle = rgba(m.surf, 1);
        ctx.lineWidth = Math.max(1, 1.1 * s);
        for (const b of m.bubbles) {
          const u = (sec * b.sp + b.ph) % 1;
          const y = H * (1 - u * 1.05), x = b.x + Math.sin(u * 14 + b.wob) * 8 * s;
          ctx.globalAlpha = 0.6 * Math.min(1, (1 - u) * 4);
          ctx.beginPath(); ctx.arc(x, y, b.rad * (0.6 + u * 0.6), 0, TAU); ctx.stroke();
        }
        // a small group of fish passing by
        const cycle = 50, ph = (sec + m.schoolAt) % cycle;
        if (ph < 34) {
          const u = ph / 34;
          const cx = lerp(-0.1, 1.1, u) * W, cy = H * 0.62 + Math.sin(u * 6) * H * 0.03;
          ctx.fillStyle = m.fishC;
          ctx.globalAlpha = 1;
          for (const f of m.school) fish(ctx, cx + f.dx * 70 * s + Math.sin(sec * 2 + f.ph) * 4 * s, cy + f.dy * 30 * s, f.len, Math.cos(u * 6) * 0.15);
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Rainy window: city lights blurred behind a window covered in raindrops
  // ======================================================================
  function rainBackground(L, W, H, k) {
    const light = isLight(k);
    const c = makeCanvas(W, H);
    const x = c.getContext('2d');
    const top = light ? mix(k.bg, k.accent2, 0.3) : mix(k.deep, '000000', 0.2), low = light ? mix(k.bg, k.accent, 0.25) : mix(k.bg, k.accent, 0.3);
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, hex(top)); g.addColorStop(0.7, hex(low)); g.addColorStop(1, hex(mix(low, k.deep, 0.5)));
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    for (const b of L.blocks) {
      x.fillStyle = hex(light ? mix(k.deep, k.ink, 0.25) : mix(k.deep, '000000', 0.3));
      x.fillRect(b.x, b.y, b.w, H - b.y);
    }
    x.globalCompositeOperation = light ? 'source-over' : 'lighter';
    for (const b of L.bokeh) {
      const gr = x.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      gr.addColorStop(0, rgba(b.col, b.a * 0.9));
      gr.addColorStop(0.75, rgba(b.col, b.a * 0.65));
      gr.addColorStop(1, rgba(b.col, 0));
      x.fillStyle = gr;
      x.beginPath(); x.arc(b.x, b.y, b.r, 0, TAU); x.fill();
    }
    return c;
  }
  function raindrop(ctx, bgc, x, y, rad, s, light) {
    if (rad < 0.5) return;
    const w = rad, h = rad * 1.1;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, TAU);
    ctx.save();
    ctx.clip();
    // a tiny upside-down picture of what is behind, a little brighter
    ctx.translate(x, y);
    ctx.scale(1, -1);
    const span = rad * 9;
    ctx.drawImage(bgc, x - span / 2, y - span / 2, span, span, -w * 1.1, -h * 1.1, w * 2.2, h * 2.2);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = light ? 0.1 : 0.18;
    ctx.drawImage(bgc, x - span / 2, y - span / 2, span, span, -w * 1.1, -h * 1.1, w * 2.2, h * 2.2);
    ctx.restore();
    // dark edge at the top, bright edge at the bottom: how light bends through a drop
    ctx.lineWidth = Math.max(0.6, rad * 0.16);
    const eg = ctx.createLinearGradient(0, y - h, 0, y + h);
    eg.addColorStop(0, `rgba(0,0,0,${light ? 0.3 : 0.55})`);
    eg.addColorStop(0.55, 'rgba(0,0,0,0.05)');
    eg.addColorStop(1, `rgba(255,255,255,${light ? 0.6 : 0.4})`);
    ctx.strokeStyle = eg;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.beginPath(); ctx.ellipse(x - w * 0.32, y - h * 0.4, w * 0.18, h * 0.11, -0.6, 0, TAU); ctx.fill();
    ctx.restore();
  }
  S.world('rainglass', {
    emblemTop: true,
    layout(W, H, k, r, s) {
      const light = isLight(k);
      const blocks = [];
      let x = 0;
      while (x < W) { const w = W * between(r, 0.04, 0.12); blocks.push({ x, w, y: H * between(r, 0.3, 0.75) }); x += w * between(r, 0.7, 1.2); }
      const cols = light ? [mix(k.accent, 'FFFFFF', 0.5), 'FFFFFF', mix(k.accent2, 'FFFFFF', 0.5)] : [k.accent, k.accent2, 'FFC56B', 'FFE7B0', mix(k.accent, 'FFFFFF', 0.4), 'FF5A4E', '6EC8FF'];
      const bokeh = [];
      for (let i = 0; i < 120; i++) {
        const big = r() < 0.3;
        bokeh.push({ x: r() * W, y: H * (0.25 + Math.pow(r(), 0.8) * 0.75), r: (big ? between(r, 40, 110) : between(r, 10, 40)) * s, col: pickOf(r, cols), a: between(r, 0.25, 0.85) * (big ? 0.6 : 1) });
      }
      const trails = [];
      for (let i = 0; i < 9; i++) trails.push({ x: r() * W, y0: H * between(r, -0.1, 0.4), y1: H * between(r, 0.6, 1.1), w: between(r, 10, 18) * s, seed: r() * 100 });
      return { blocks, bokeh, trails };
    },
    paint(ctx, W, H, k, L, r, s) {
      const light = isLight(k);
      const bgc = rainBackground(L, W, H, k);
      // the misty glass
      ctx.save();
      ctx.filter = `blur(${Math.max(2, Math.round(22 * s))}px)`;
      ctx.drawImage(bgc, 0, 0);
      ctx.restore();
      ctx.fillStyle = rgba(light ? 'FFFFFF' : mix(k.bg, 'FFFFFF', 0.2), light ? 0.18 : 0.07);
      ctx.fillRect(0, 0, W, H);
      // where drops ran down, the glass is clear
      const sharp = makeCanvas(W, H);
      const sx = sharp.getContext('2d');
      sx.filter = `blur(${Math.max(1, Math.round(5 * s))}px)`;
      sx.drawImage(bgc, 0, 0);
      for (const tr of L.trails) {
        const n = noise1(rng(Math.round(tr.seed * 1000)), 3);
        ctx.save();
        ctx.beginPath();
        const pts = [];
        for (let y = tr.y0; y <= tr.y1; y += 6 * s) pts.push([tr.x + n(y / H * 6) * 30 * s, y]);
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(px - tr.w * 0.4, py) : ctx.moveTo(px - tr.w * 0.4, py)));
        for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0] + tr.w * 0.4, pts[i][1]);
        ctx.closePath();
        ctx.save();
        ctx.clip();
        ctx.drawImage(sharp, 0, 0);
        ctx.restore();
        ctx.strokeStyle = `rgba(255,255,255,${light ? 0.35 : 0.12})`;
        ctx.lineWidth = Math.max(0.6, 0.8 * s);
        ctx.stroke();
        ctx.restore();
        for (let i = 0; i < pts.length; i += 3) if (r() < 0.5) raindrop(ctx, bgc, pts[i][0] + between(r, -1, 1) * tr.w * 0.3, pts[i][1], between(r, 1.5, 3.5) * s, s, light);
        const end = pts[pts.length - 1];
        if (end) raindrop(ctx, bgc, end[0], end[1], tr.w * 0.85, s, light);
      }
      // lots of tiny droplets
      const tiny = Math.round(2200 * (W * H) / (1920 * 1080));
      for (let i = 0; i < tiny; i++) {
        const x = r() * W, y = r() * H, rad = between(r, 0.6, 2.2) * s;
        ctx.fillStyle = `rgba(0,0,0,${light ? 0.12 : 0.25})`;
        ctx.beginPath(); ctx.arc(x, y + rad * 0.3, rad, 0, TAU); ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${light ? 0.5 : 0.28})`;
        ctx.beginPath(); ctx.arc(x - rad * 0.2, y - rad * 0.2, rad * 0.55, 0, TAU); ctx.fill();
      }
      // and bigger drops
      const big = Math.round(320 * (W * H) / (1920 * 1080));
      for (let i = 0; i < big; i++) raindrop(ctx, bgc, r() * W, r() * H, (r() < 0.18 ? between(r, 10, 20) : between(r, 3.5, 9)) * s, s, light);
      vignette(ctx, W, H, light ? k.deep : '000000', light ? 0.15 : 0.45);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const bgc = rainBackground(L, W, H, k);
        const sharp = makeCanvas(W, H);
        const sx = sharp.getContext('2d');
        sx.filter = `blur(${Math.max(1, Math.round(5 * s))}px)`;
        sx.drawImage(bgc, 0, 0);
        const drops = [];
        for (let i = 0; i < 26; i++) drops.push({ life: between(r, 8, 20), ph: r() * 20, seedX: r(), seedY: r(), rad: between(r, 3, 9) * s });
        const runs = [];
        for (let i = 0; i < 4; i++) runs.push({ period: between(r, 14, 26), ph: r() * 26, x0: r(), w: between(r, 6, 10) * s, seed: r() * 1000 });
        return { W, H, s, light: isLight(k), bgc, sharp, drops, runs };
      },
      frame(ctx, m, t) {
        const { W, H, s } = m;
        const sec = t / 1000;
        // drops landing and slowly fading away
        for (const d of m.drops) {
          const cyc = Math.floor((sec + d.ph) / d.life);
          const u = ((sec + d.ph) % d.life) / d.life;
          const rr = rng((cyc * 7919 + Math.round(d.seedX * 1e6)) >>> 0);
          const x = rr() * W, y = rr() * H;
          const grow = Math.min(1, u * 30);
          ctx.globalAlpha = Math.min(1, (1 - u) * 5);
          raindrop(ctx, m.bgc, x, y, d.rad * grow, s, m.light);
        }
        ctx.globalAlpha = 1;
        // a few drops running down the glass, leaving a clear trail
        for (const run of m.runs) {
          const cyc = Math.floor((sec + run.ph) / run.period);
          const u = ((sec + run.ph) % run.period) / run.period;
          const rr = rng((cyc * 104729 + Math.round(run.seed)) >>> 0);
          const x0 = rr() * W, y0 = rr() * H * 0.4;
          const n = noise1(rr, 3);
          const y = y0 + Math.pow(u, 1.4) * H * 0.9;
          const fadeOut = Math.min(1, (1 - u) * 6);
          ctx.save();
          ctx.globalAlpha = fadeOut;
          ctx.beginPath();
          const pts = [];
          for (let yy = y0; yy <= y; yy += 6 * s) pts.push([x0 + n(yy / H * 6) * 30 * s, yy]);
          if (pts.length > 1) {
            pts.forEach(([px, py], i) => (i ? ctx.lineTo(px - run.w * 0.4, py) : ctx.moveTo(px - run.w * 0.4, py)));
            for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0] + run.w * 0.4, pts[i][1]);
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(m.sharp, 0, 0);
          }
          ctx.restore();
          ctx.globalAlpha = fadeOut;
          raindrop(ctx, m.bgc, x0 + n(y / H * 6) * 30 * s, y, run.w * 0.9, s, m.light);
          ctx.globalAlpha = 1;
        }
      },
    },
  });

  // ======================================================================
  // Desert stars: dunes under the Milky Way (or a bright desert sun)
  // ======================================================================
  // One row of dunes: summits with a gentle slope up to them and a steep face down the other side
  function duneRow(W, H, t, dir, r) {
    const base = H * lerp(0.66, 1.0, t);
    const summits = [];
    let x = -W * between(r, 0.05, 0.3);
    while (x < W * 1.3) {
      const gap = W * lerp(0.2, 0.55, t) * between(r, 0.75, 1.3);
      summits.push({ x, y: base - H * lerp(0.05, 0.19, t) * between(r, 0.6, 1.2), gap, ty: base + H * between(r, -0.01, 0.02) });
      x += gap;
    }
    return { t, base, summits };
  }
  // Dunes are laid out lit from the left; light from the right is the same picture flipped.
  function duneTrough(sm, dir) { return { x: sm.x + dir * sm.gap * 0.3, y: sm.ty }; }
  function traceDunes(ctx, row, dir, H, open) {
    const sm = row.summits;
    if (open) ctx.moveTo(sm[0].x - dir * sm[0].gap, sm[0].ty);
    else { ctx.moveTo(sm[0].x - dir * sm[0].gap, H + 10); ctx.lineTo(sm[0].x - dir * sm[0].gap, sm[0].ty); }
    ctx.bezierCurveTo(sm[0].x - dir * sm[0].gap * 0.5, sm[0].ty, sm[0].x - dir * sm[0].gap * 0.2, sm[0].y + (sm[0].ty - sm[0].y) * 0.1, sm[0].x, sm[0].y);
    for (let i = 0; i < sm.length; i++) {
      const a = sm[i], T = duneTrough(a, dir), b = sm[i + 1];
      ctx.bezierCurveTo(a.x + dir * a.gap * 0.04, a.y + (T.y - a.y) * 0.12, T.x - dir * a.gap * 0.1, T.y, T.x, T.y);
      if (b) ctx.bezierCurveTo(T.x + dir * a.gap * 0.2, T.y, b.x - dir * a.gap * 0.25, b.y + (T.y - b.y) * 0.12, b.x, b.y);
      else ctx.lineTo(T.x + dir * a.gap, T.y);
    }
    if (open) return;
    const last = sm[sm.length - 1];
    ctx.lineTo(duneTrough(last, dir).x + dir * last.gap, H + 10);
    ctx.closePath();
  }
  S.world('dunes', {
    emblemTop: true,
    layout(W, H, k, r) {
      const dir = r() < 0.5 ? 1 : -1;
      const rows = [];
      for (let i = 0; i < 5; i++) rows.push(duneRow(W, H, i / 4, dir, r));
      return {
        rows, dir,
        band: { ang: between(r, -0.75, -0.45), off: between(r, -0.1, 0.1) },
        moon: { x: W * between(r, 0.65, 0.85), y: H * between(r, 0.12, 0.24) },
      };
    },
    paint(ctx, W, H, k, L, r, s) {
      const light = isLight(k);
      const p = sky(k);
      const top = light ? mix(k.bg, k.accent2, 0.5) : mix(k.deep, '000000', 0.35);
      const low = light ? mix(k.bg, k.accent, 0.35) : mix(k.bg, k.accent, 0.3);
      vgrad(ctx, W, H, [[0, hex(top)], [0.45, hex(mix(top, low, 0.5))], [0.68, hex(low)], [1, hex(low)]]);
      if (!light) {
        // the Milky Way: a band of glowing dust and dense stars across the sky
        const fw = detailW(W, 320), fh = Math.max(2, Math.round(fw * H / W));
        const f = field(fw, fh, r, 4, 5);
        const dust = field(fw, fh, r, 7, 3, { ridged: true });
        const cA = rgbOf(mix(k.accent2, 'FFFFFF', 0.55)), cB = rgbOf(mix(k.accent, 'FFE7C8', 0.6));
        const ca = Math.cos(L.band.ang), sa = Math.sin(L.band.ang);
        const pic = fieldCanvas(fw, fh, f, (v, x, y) => {
          const u = x / fw - 0.5, w = (y / fh - 0.42) * (fh / fw);
          const d = (-sa * u + ca * w) - L.band.off * 0.3;
          const along = ca * u + sa * w;
          const core = Math.exp(-Math.pow(d / 0.055, 2)) * (0.55 + 0.45 * Math.exp(-Math.pow(along / 0.22, 2)));
          const lane = smooth(clamp((dust[y * fw + x] - 0.6) * 2.5, 0, 1)) * Math.exp(-Math.pow(d / 0.025, 2));
          const a = clamp(core * Math.pow(v, 1.4) * 1.6 - lane * 0.45, 0, 1);
          const f2 = smooth(clamp(1 - Math.abs(along) / 0.2, 0, 1));
          return [lerp(cA[0], cB[0], f2), lerp(cA[1], cB[1], f2), lerp(cA[2], cB[2], f2), Math.round(a * 170)];
        });
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.filter = `blur(${Math.max(1, Math.round(4 * s))}px)`;
        ctx.drawImage(pic, 0, 0, W, H);
        ctx.restore();
        starField(ctx, W, 0, H * 0.7, r, k, 700, s, true);
        // more stars along the band
        const ca2 = Math.cos(L.band.ang), sa2 = Math.sin(L.band.ang);
        for (let i = 0; i < 900 * (W * H) / (1920 * 1080); i++) {
          const along = (r() - 0.5) * W * 1.4, across = (r() + r() + r() - 1.5) * H * 0.07;
          const x = W / 2 + ca2 * along - sa2 * across, y = H * 0.42 + sa2 * along + ca2 * across;
          if (y > H * 0.75) continue;
          ctx.fillStyle = rgba('FFFFFF', between(r, 0.2, 0.8));
          ctx.fillRect(x, y, Math.max(1, between(r, 0.5, 1.4) * s), Math.max(1, between(r, 0.5, 1.4) * s));
        }
      } else {
        glow(ctx, L.moon.x, L.moon.y, H * 0.7, mix(k.accent, 'FFFFFF', 0.4), 0.45);
        glow(ctx, L.moon.x, L.moon.y, H * 0.08, 'FFFFFF', 0.95);
      }
      glow(ctx, W / 2, H * 0.66, W * 0.6, k.accent, light ? 0.2 : 0.22);
      // the dunes: a lit slope up to each summit, and a shaded face falling away from the light
      const sandLit = light ? mix(k.accent, 'FFE7C8', 0.55) : mix(mix(k.bg, k.accent, 0.35), k.accent2, 0.15);
      const sandShade = light ? mix(k.accent, k.accent2, 0.45) : mix(k.deep, k.accent2, 0.18);
      const dir = 1;
      ctx.save();
      if (L.dir < 0) { ctx.translate(W, 0); ctx.scale(-1, 1); }
      for (const row of L.rows) {
        const t = row.t;
        const haze = (1 - t) * 0.55;
        const lit = mix(sandLit, low, haze), shade = mix(sandShade, low, haze * 0.8);
        const dark = mix(shade, light ? p.near : '000000', t * (light ? 0.15 : 0.35));
        const litD = mix(lit, dark, t * 0.3);
        const top = Math.min(...row.summits.map(m => m.y));
        const lg = ctx.createLinearGradient(0, top, 0, row.base + H * 0.1);
        lg.addColorStop(0, hex(mix(litD, light ? 'FFFFFF' : lit, 0.25)));
        lg.addColorStop(1, hex(mix(litD, dark, 0.35)));
        ctx.fillStyle = lg;
        ctx.beginPath();
        traceDunes(ctx, row, dir, H);
        ctx.fill();
        ctx.save();
        ctx.clip();
        // wind ripples on the lit slopes
        ctx.strokeStyle = rgba(light ? mix(dark, k.ink, 0.2) : mix(lit, 'FFFFFF', 0.2), 0.12 + t * 0.1);
        ctx.lineWidth = Math.max(1, (0.6 + t) * s);
        for (let i = 0; i < 50 * (0.3 + t); i++) {
          const x = r() * W, y = top + r() * (H - top), w = between(r, 20, 90) * s * (0.4 + t);
          ctx.beginPath(); ctx.moveTo(x - w / 2, y); ctx.quadraticCurveTo(x, y - 3 * s, x + w / 2, y + 2 * s); ctx.stroke();
        }
        // the shaded faces, widening as they fall away from each summit
        for (const sm of row.summits) {
          const T = duneTrough(sm, dir);
          const sg = ctx.createLinearGradient(0, sm.y, 0, sm.y + H * 0.3);
          sg.addColorStop(0, hex(mix(dark, shade, 0.1)));
          sg.addColorStop(1, hex(mix(dark, shade, 0.5)));
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.moveTo(sm.x, sm.y);
          ctx.bezierCurveTo(sm.x + dir * sm.gap * 0.04, sm.y + (T.y - sm.y) * 0.12, T.x - dir * sm.gap * 0.1, T.y, T.x, T.y);
          ctx.bezierCurveTo(T.x + dir * sm.gap * 0.06, T.y + H * 0.05, T.x + dir * sm.gap * 0.1, H * 0.95, T.x + dir * sm.gap * 0.14, H + 10);
          ctx.lineTo(sm.x - dir * sm.gap * 0.32, H + 10);
          ctx.bezierCurveTo(sm.x - dir * sm.gap * 0.24, H * 0.9, sm.x - dir * sm.gap * 0.03, sm.y + (row.base - sm.y) * 0.4, sm.x, sm.y);
          ctx.closePath();
          ctx.fill();
        }
        // haze in the hollows
        const hz = ctx.createLinearGradient(0, top, 0, row.base + H * 0.05);
        hz.addColorStop(0, rgba(low, 0));
        hz.addColorStop(1, rgba(low, (1 - t) * 0.5));
        ctx.fillStyle = hz;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        // a bright line along the top
        ctx.strokeStyle = rgba(mix(lit, 'FFFFFF', 0.35), 0.3 * (0.4 + t));
        ctx.lineWidth = Math.max(1, 1.2 * s);
        ctx.beginPath();
        traceDunes(ctx, row, dir, H, true);
        ctx.stroke();
      }
      ctx.restore();
      vignette(ctx, W, H, light ? p.near : '000000', light ? 0.15 : 0.5);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const light = isLight(k);
        const tw = [];
        if (!light) for (let i = 0; i < 90; i++) tw.push({ x: r() * W, y: r() * H * 0.6, rad: between(r, 0.8, 1.8) * s, sp: between(r, 0.6, 2.5), ph: r() * TAU });
        // sand blowing off the summits of the near dunes
        const sprays = [];
        for (const row of L.rows.slice(2)) for (const sm of row.summits) if (sm.x > 0 && sm.x < W) sprays.push({ x: L.dir < 0 ? W - sm.x : sm.x, y: sm.y, ph: r() * 10 });
        const grains = [];
        for (let i = 0; i < 18; i++) grains.push({ dx: between(r, 0, 1), dy: between(r, -1, 1), ph: r() });
        return { L, W, H, s, light, tw, sprays, grains, star: softSprite('FFFFFF', 32), sand: rgba(light ? mix(k.accent, 'FFFFFF', 0.6) : mix(mix(k.bg, k.accent, 0.5), 'FFFFFF', 0.3), 1), shootAt: r() * 30 };
      },
      frame(ctx, m, t) {
        const { L, W, H, s } = m;
        const sec = t / 1000;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const tw of m.tw) {
          const a = Math.pow(twinkle(sec, tw.sp, tw.ph), 4);
          if (a > 0.05) blob(ctx, m.star, tw.x, tw.y, tw.rad * 4, a * 0.8);
        }
        if (!m.light) {
          const cycle = 19, ph = (sec + m.shootAt) % cycle;
          if (ph < 1) {
            const u = ph, n = Math.floor((sec + m.shootAt) / cycle);
            const sx = W * (0.2 + ((n * 0.31) % 0.6)), sy = H * (0.06 + ((n * 0.17) % 0.2));
            const x = sx + u * W * 0.15, y = sy + u * H * 0.08;
            const g = ctx.createLinearGradient(x - W * 0.05, y - H * 0.027, x, y);
            g.addColorStop(0, 'rgba(255,255,255,0)');
            g.addColorStop(1, `rgba(255,255,255,${(1 - u) * 0.85})`);
            ctx.strokeStyle = g;
            ctx.lineWidth = Math.max(1, 1.5 * s);
            ctx.beginPath(); ctx.moveTo(x - W * 0.05, y - H * 0.027); ctx.lineTo(x, y); ctx.stroke();
          }
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = m.sand;
        const dir = L.dir;
        for (const sp of m.sprays) {
          const gust = Math.max(0, Math.sin(sec * 0.3 + sp.ph));
          if (gust < 0.1) continue;
          for (const g of m.grains) {
            const u = (sec * 0.5 + g.ph + sp.ph) % 1;
            ctx.globalAlpha = gust * (1 - u) * 0.5;
            ctx.fillRect(sp.x + dir * (u * 80 * s + g.dx * 10 * s), sp.y - 2 * s + g.dy * 5 * s + u * 14 * s, Math.max(1, 1.3 * s), Math.max(1, 1.3 * s));
          }
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Sky islands: floating islands with waterfalls above a sea of clouds
  // ======================================================================
  function island(ctx, I, k, colors, r, s) {
    const { x, y, w } = I;
    const depth = w * 0.75;
    // rock underneath, hanging down to a point
    const under = noise1(r, 4);
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y);
    const n = 40;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const bulge = Math.sin(Math.PI * u);
      const yy = y + depth * Math.pow(bulge, 1.6) * (0.65 + 0.35 * under(u * 5)) + (Math.abs(u - 0.5) < 0.12 ? depth * 0.25 * (1 - Math.abs(u - 0.5) / 0.12) : 0);
      ctx.lineTo(x - w / 2 + u * w, yy);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(0, y, 0, y + depth * 1.2);
    g.addColorStop(0, hex(colors.rockTop));
    g.addColorStop(1, hex(colors.rockBot));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = rgba(colors.rockBot, 0.45);
    ctx.lineWidth = Math.max(1, w * 0.008);
    for (let i = 1; i < 6; i++) { const yy = y + depth * i * 0.13; ctx.beginPath(); ctx.moveTo(x - w / 2, yy + under(i) * 6 * s); ctx.lineTo(x + w / 2, yy - under(i + 3) * 6 * s); ctx.stroke(); }
    ctx.restore();
    // hanging roots
    ctx.strokeStyle = rgba(colors.grassDark, 0.7);
    ctx.lineWidth = Math.max(1, w * 0.004);
    for (let i = 0; i < 8; i++) {
      const rx = x - w * 0.4 + r() * w * 0.8;
      ctx.beginPath(); ctx.moveTo(rx, y + depth * 0.1); ctx.quadraticCurveTo(rx + 6 * s, y + depth * 0.3, rx - 3 * s, y + depth * between(r, 0.3, 0.6)); ctx.stroke();
    }
    // grassy top
    ctx.fillStyle = hex(colors.grass);
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.52, w * 0.07, 0, Math.PI, TAU);
    ctx.lineTo(x + w * 0.52, y + w * 0.02);
    ctx.quadraticCurveTo(x, y + w * 0.06, x - w * 0.52, y + w * 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = hex(colors.grassDark);
    ctx.fillRect(x - w * 0.5, y, w, w * 0.025);
    // round trees
    const trees = 3 + Math.floor(r() * 4);
    for (let i = 0; i < trees; i++) {
      const tx = x - w * 0.35 + r() * w * 0.7, th = w * between(r, 0.1, 0.22);
      ctx.fillStyle = hex(colors.trunk);
      ctx.fillRect(tx - th * 0.04, y - th * 0.5, th * 0.08, th * 0.5);
      for (let j = 0; j < 4; j++) {
        ctx.fillStyle = hex(j < 2 ? colors.leafDark : colors.leaf);
        ctx.beginPath(); ctx.arc(tx + between(r, -0.18, 0.18) * th, y - th * (0.55 + j * 0.1) + between(r, -0.08, 0.08) * th, th * between(r, 0.18, 0.3), 0, TAU); ctx.fill();
      }
    }
  }
  S.world('islands', {
    emblemTop: true,
    layout(W, H, k, r) {
      const isl = [];
      const spots = [[0.18, 0.4, 0.2], [0.72, 0.3, 0.26], [0.45, 0.52, 0.12], [0.9, 0.56, 0.1], [0.32, 0.2, 0.08], [0.6, 0.6, 0.07]];
      for (const [fx, fy, fw] of spots) isl.push({ x: W * (fx + between(r, -0.04, 0.04)), y: H * (fy + between(r, -0.04, 0.04)), w: H * fw * 1.8 * between(r, 0.85, 1.15), fall: r() < 0.7 ? between(r, -0.35, 0.35) : null });
      isl.sort((a, b) => a.w - b.w);
      return { isl, sea: H * between(r, 0.7, 0.76), sun: { x: W * between(r, 0.35, 0.65), y: H * between(r, 0.2, 0.32) } };
    },
    paint(ctx, W, H, k, L, r, s) {
      const p = sky(k);
      const light = p.light;
      const top = light ? mix(k.accent2, k.bg, 0.25) : mix(k.deep, k.accent2, 0.15);
      const low = light ? mix(k.bg, 'FFF1DC', 0.4) : mix(k.bg, k.accent, 0.45);
      vgrad(ctx, W, H, [[0, hex(top)], [0.6, hex(mix(top, low, 0.65))], [L.sea / H, hex(low)], [1, hex(low)]]);
      if (!light) starField(ctx, W, 0, H * 0.45, r, k, 200, s, true);
      const sun = L.sun;
      glow(ctx, sun.x, sun.y, H * 0.9, light ? 'FFF4D6' : k.accent, light ? 0.5 : 0.35);
      glow(ctx, sun.x, sun.y, H * 0.07, 'FFFFFF', light ? 0.95 : 0.7);
      rays(ctx, sun.x, sun.y, H * 1.2, 0, TAU, 18, light ? 'FFF4D6' : mix(k.accent, 'FFFFFF', 0.4), light ? 0.06 : 0.06, r, 0.02);
      const lit = light ? 'FFFFFF' : mix(k.accent, 'FFE7C8', 0.5), shade = light ? mix(k.bg, k.accent2, 0.35) : mix(k.bg, k.accent2, 0.3);
      // far cloud banks
      for (let i = 0; i < 3; i++) {
        const y = L.sea - H * 0.1 + i * H * 0.06;
        const puffs = [];
        for (let x = -W * 0.1; x < W * 1.1; x += W * between(r, 0.12, 0.22)) puffs.push(...cloudPuffs(x, y, W * between(r, 0.2, 0.35), H * between(r, 0.05, 0.09), r));
        cloudLayer(ctx, W, H, puffs, mix(lit, low, 0.5 - i * 0.15), mix(shade, low, 0.35 - i * 0.1), s, 0.9);
      }
      const colours = (t) => {
        const h = (1 - t) * 0.6;
        return {
          rockTop: mix(mix(k.deep, k.accent2, 0.25), low, h), rockBot: mix(mix(k.deep, '000000', 0.3), low, h * 0.8),
          grass: mix(mix(k.accent, '7BD389', 0.55), low, h), grassDark: mix(mix(k.accent, '2F7A4A', 0.6), low, h),
          leaf: mix(mix(k.accent, '9BE07A', 0.5), low, h), leafDark: mix(mix(k.accent, '3E8F55', 0.55), low, h), trunk: mix('5A3A2A', low, h),
        };
      };
      const maxW = Math.max(...L.isl.map(i => i.w));
      for (const I of L.isl) {
        const t = I.w / maxW;
        const c = colours(t);
        if (I.fall !== null) {
          // a waterfall pouring off the edge into the clouds
          const fx = I.x + I.fall * I.w;
          const wg = ctx.createLinearGradient(0, I.y, 0, L.sea);
          wg.addColorStop(0, rgba('FFFFFF', 0.85));
          wg.addColorStop(0.7, rgba(mix('FFFFFF', shade, 0.3), 0.5));
          wg.addColorStop(1, rgba('FFFFFF', 0));
          ctx.fillStyle = wg;
          const fw = I.w * 0.045;
          ctx.fillRect(fx - fw / 2, I.y, fw, L.sea - I.y);
          ctx.fillStyle = rgba(mix('FFFFFF', k.accent2, 0.2), 0.5);
          for (let i = 0; i < 6; i++) ctx.fillRect(fx - fw / 2 + r() * fw, I.y, Math.max(1, fw * 0.1), (L.sea - I.y) * between(r, 0.4, 0.9));
          cloudLayer(ctx, W, H, cloudPuffs(fx, L.sea - H * 0.01, I.w * 0.3, I.w * 0.06, r), 'FFFFFF', mix(shade, 'FFFFFF', 0.4), s, 0.8);
        }
        island(ctx, I, k, c, r, s);
        if (t < 0.6) band(ctx, W, I.y + I.w * 0.2, I.w * 0.2, low, 0.15);
      }
      // the sea of clouds in front
      for (let i = 0; i < 3; i++) {
        const y = L.sea + H * 0.07 + i * H * 0.1;
        const puffs = [];
        for (let x = -W * 0.1; x < W * 1.1; x += W * between(r, 0.08, 0.16)) puffs.push(...cloudPuffs(x, y, W * between(r, 0.18, 0.3), H * between(r, 0.08, 0.13), r));
        cloudLayer(ctx, W, H, puffs, mix(lit, shade, i * 0.1), mix(shade, low, 0.2 - i * 0.2), s, 1);
      }
      ctx.strokeStyle = hex(light ? p.near : mix(k.deep, '000000', 0.3));
      ctx.lineWidth = Math.max(1, 1.6 * s);
      ctx.lineCap = 'round';
      for (let i = 0; i < 5; i++) bird(ctx, W * between(r, 0.3, 0.9), H * between(r, 0.12, 0.35), between(r, 5, 10) * s, r());
    },
    motion: {
      start(L, W, H, k, s, r) {
        const light = isLight(k);
        const falls = L.isl.filter(I => I.fall !== null).map(I => ({ x: I.x + I.fall * I.w, y: I.y, w: I.w * 0.045, len: L.sea - I.y }));
        const wisps = [];
        for (let i = 0; i < 7; i++) wisps.push({ y: H * between(r, 0.25, 0.7), w: W * between(r, 0.12, 0.3), h: H * between(r, 0.015, 0.04), v: between(r, 6, 16) * s, x: r() * W });
        return { L, W, H, s, falls, wisps, mist: softSprite('FFFFFF', 64), drop: rgba('FFFFFF', 1), dark: hex(light ? sky(k).near : mix(k.deep, '000000', 0.3)), birdAt: r() * 40 };
      },
      frame(ctx, m, t) {
        const { W, H, s } = m;
        const sec = t / 1000;
        ctx.save();
        // water rushing down the falls
        ctx.fillStyle = m.drop;
        for (const f of m.falls) {
          for (let i = 0; i < 7; i++) {
            const u = ((sec * 0.35) + i / 7) % 1;
            ctx.globalAlpha = 0.5 * (1 - u);
            ctx.fillRect(f.x - f.w / 2 + ((i * 0.37) % 1) * f.w, f.y + u * f.len * 0.85, Math.max(1, f.w * 0.12), f.len * 0.08);
          }
        }
        // wisps of cloud drifting past
        for (const wp of m.wisps) {
          const span = W + wp.w * 2;
          const x = ((wp.x + wp.v * sec) % span + span) % span - wp.w;
          ctx.globalAlpha = 0.28;
          ctx.drawImage(m.mist, x - wp.w, wp.y - wp.h, wp.w * 2, wp.h * 2);
        }
        const cycle = 40, ph = (sec + m.birdAt) % cycle;
        if (ph < 24) {
          const u = ph / 24;
          ctx.globalAlpha = Math.min(1, Math.min(u, 1 - u) * 6) * 0.85;
          ctx.strokeStyle = m.dark;
          ctx.lineWidth = Math.max(1, 1.6 * s);
          ctx.lineCap = 'round';
          for (let i = 0; i < 4; i++) bird(ctx, lerp(-0.1, 1.1, u) * W - i * 24 * s, H * 0.22 + Math.abs(i - 1.5) * 10 * s + Math.sin(u * 5) * 10 * s, 7 * s, twinkle(sec, 8, i));
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Neon alley: a narrow street at night, signs glowing on wet ground
  // ======================================================================
  function alleyProj(L, X, Y, Z) {
    const f = L.focal / Z;
    return [L.vx + X * f, L.vy + (1.7 - Y) * f];
  }
  const SIGN_GLYPHS = ['star', 'heart', 'bolt', 'note', 'cup', 'cat', 'moon', 'sakura', 'planet', 'crown', 'sun', 'drop'];
  function signRect(L, sg) {
    const [x0, y0] = alleyProj(L, sg.side * L.half, sg.y1, sg.z);
    const [x1, y1] = alleyProj(L, sg.side * (L.half - sg.out), sg.y0, sg.z);
    return { x: Math.min(x0, x1), y: y0, w: Math.abs(x1 - x0), h: y1 - y0 };
  }
  function drawSign(ctx, L, sg, k, s, light, alpha, mirror) {
    const rc = signRect(L, sg);
    const [, gy] = alleyProj(L, 0, 0, sg.z);
    const y = mirror ? gy + (gy - rc.y - rc.h) : rc.y;
    const col = sg.col;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = hex(light ? mix(k.deep, k.bg, 0.3) : mix(k.deep, '000000', 0.5));
    ctx.fillRect(rc.x, y, rc.w, rc.h);
    ctx.shadowColor = hex(col);
    ctx.shadowBlur = light ? 6 * s : 18 * s * Math.min(2, rc.w / (40 * s));
    ctx.strokeStyle = hex(mix(col, 'FFFFFF', light ? 0 : 0.35));
    ctx.lineWidth = Math.max(1, rc.w * 0.05);
    const pad = rc.w * 0.1;
    ctx.strokeRect(rc.x + pad, y + pad, rc.w - pad * 2, rc.h - pad * 2);
    const gs = Math.min(rc.w * 0.62, rc.h * 0.3);
    const fill = hex(mix(col, 'FFFFFF', light ? 0.1 : 0.45));
    drawGlyph(ctx, sg.glyph, rc.x + rc.w / 2 - gs / 2, y + rc.h * 0.12, gs, fill, 1);
    // little blocks of light standing in for letters
    ctx.fillStyle = fill;
    const rows = Math.max(1, Math.floor((rc.h * 0.5) / (gs * 0.5)));
    for (let i = 0; i < rows; i++) ctx.fillRect(rc.x + rc.w * 0.3, y + rc.h * 0.12 + gs * 1.25 + i * gs * 0.5, rc.w * 0.4, gs * 0.28);
    ctx.restore();
    return rc;
  }
  S.world('alley', {
    emblemTop: true,
    layout(W, H, k, r) {
      const L = { vx: W * between(r, 0.44, 0.56), vy: H * 0.44, focal: H * 0.55, half: 3.2 };
      const segs = [];
      for (const side of [-1, 1]) {
        let z = 1;
        while (z < 90) { const len = between(r, 4, 12); segs.push({ side, z0: z, z1: z + len, h: between(r, 9, 26) }); z += len; }
      }
      const cols = [k.accent, k.accent2, mix(k.accent, k.accent2, 0.5), mix(k.accent, 'FFFFFF', 0.25), 'FF5A6E', '5AE0FF'];
      const signs = [];
      for (let i = 0; i < 20; i++) {
        const z = 3 + Math.pow(r(), 1.3) * 34;
        const tall = between(r, 1.6, 3.6);
        const y0 = between(r, 2.8, 6.5);
        signs.push({ side: r() < 0.5 ? -1 : 1, z, y0, y1: y0 + tall, out: between(r, 0.6, 1.1), col: pickOf(r, cols), glyph: pickOf(r, SIGN_GLYPHS), ph: r() * 100 });
      }
      signs.sort((a, b) => b.z - a.z);
      const cables = [];
      for (let i = 0; i < 9; i++) cables.push({ z: between(r, 2.5, 45), y: between(r, 6, 11), dy: between(r, -1, 1), sag: between(r, 0.4, 1.4), lanterns: r() < 0.35 });
      const shops = [];
      for (let i = 0; i < 12; i++) shops.push({ side: r() < 0.5 ? -1 : 1, z: between(r, 5, 40), len: between(r, 1.5, 4), col: pickOf(r, ['FFD98A', 'FFE7B0', mix(k.accent, 'FFFFFF', 0.4), mix(k.accent2, 'FFFFFF', 0.4)]) });
      const vents = [{ side: r() < 0.5 ? -1 : 1, z: between(r, 3, 7) }, { side: r() < 0.5 ? -1 : 1, z: between(r, 9, 18) }];
      return Object.assign(L, { segs, signs, cables, shops, vents });
    },
    paint(ctx, W, H, k, L, r, s) {
      const light = isLight(k);
      const P = (X, Y, Z) => alleyProj(L, X, Y, Z);
      // sky between the rooftops, and the glow at the end of the street
      const skyTop = light ? mix(k.bg, k.accent2, 0.4) : mix(k.deep, '000000', 0.3);
      const skyLow = light ? mix(k.bg, 'FFFFFF', 0.4) : mix(k.bg, k.accent, 0.35);
      vgrad(ctx, W, H, [[0, hex(skyTop)], [L.vy / H, hex(skyLow)], [1, hex(skyTop)]]);
      glow(ctx, L.vx, L.vy, H * 0.6, light ? 'FFFFFF' : k.accent, light ? 0.5 : 0.45);
      glow(ctx, L.vx, L.vy, H * 0.15, 'FFFFFF', light ? 0.6 : 0.35);
      const wallC = light ? mix(k.deep, k.bg, 0.25) : mix(k.deep, '000000', 0.25);
      const fogC = skyLow;
      // the ground: wet, dark and shiny
      const [, gy0] = P(0, 0, 1.2);
      const gg = ctx.createLinearGradient(0, L.vy, 0, H);
      gg.addColorStop(0, hex(mix(fogC, wallC, 0.3)));
      gg.addColorStop(0.25, hex(mix(wallC, fogC, 0.3)));
      gg.addColorStop(1, hex(mix(wallC, '000000', light ? 0.1 : 0.4)));
      ctx.fillStyle = gg;
      ctx.fillRect(0, L.vy, W, H - L.vy);
      // walls, far to near
      const segs = L.segs.slice().sort((a, b) => b.z0 - a.z0);
      for (const sg of segs) {
        const X = sg.side * L.half;
        const fog = clamp((sg.z0 - 1) / 50, 0, 1);
        const c = mix(wallC, fogC, Math.pow(fog, 0.7) * 0.85);
        const a = P(X, 0, sg.z0), b = P(X, sg.h, sg.z0), c2 = P(X, sg.h, sg.z1), d = P(X, 0, sg.z1);
        const wg = ctx.createLinearGradient(a[0], 0, d[0], 0);
        wg.addColorStop(0, hex(mix(c, '000000', 0.15 * (1 - fog))));
        wg.addColorStop(1, hex(c));
        ctx.fillStyle = wg;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c2[0], c2[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.fill();
        // the front of a taller building catches the street's glow
        const fa = P(X, sg.h, sg.z0), fb = P(X + sg.side * 1.2, sg.h, sg.z0);
        ctx.fillStyle = hex(mix(c, fogC, 0.25));
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(fa[0], fa[1]); ctx.lineTo(fb[0], fb[1]); ctx.lineTo(fb[0], a[1]); ctx.closePath(); ctx.fill();
        // windows up the wall
        for (let fl = 1; fl < sg.h / 3; fl++) {
          for (let z = Math.max(sg.z0 + 0.8, 5); z < sg.z1 - 0.6; z += 1.8) {
            if (r() < 0.45) continue;
            const y0 = fl * 3 + 0.6, y1 = fl * 3 + 2;
            const q0 = P(X, y0, z), q1 = P(X, y1, z), q2 = P(X, y1, z + 0.9), q3 = P(X, y0, z + 0.9);
            const lit = r() < 0.35;
            ctx.fillStyle = lit ? rgba(pickOf(r, ['FFD98A', 'FFE7B0', k.accent2]), light ? 0.35 : 0.55 * (1 - fog * 0.7)) : rgba('000000', light ? 0.1 : 0.22);
            ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.lineTo(q2[0], q2[1]); ctx.lineTo(q3[0], q3[1]); ctx.closePath(); ctx.fill();
          }
        }
        // a drainpipe now and then
        if (r() < 0.5) {
          const zp = (sg.z0 + sg.z1) / 2, q0 = P(X, 0, zp), q1 = P(X, sg.h, zp);
          ctx.strokeStyle = rgba('000000', light ? 0.2 : 0.4);
          ctx.lineWidth = Math.max(1, (L.focal / zp) * 0.08);
          ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.stroke();
        }
      }
      // shop fronts at street level
      for (const sh of L.shops) {
        const X = sh.side * L.half;
        const a = P(X, 0.2, sh.z), b = P(X, 2.6, sh.z), c = P(X, 2.6, sh.z + sh.len), d = P(X, 0.2, sh.z + sh.len);
        ctx.fillStyle = rgba(sh.col, light ? 0.35 : 0.6);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.fill();
        // window frames
        ctx.strokeStyle = rgba('000000', 0.45);
        ctx.lineWidth = Math.max(1, Math.abs(a[1] - b[1]) * 0.04);
        for (let q = 1; q < 3; q++) { const p0 = P(X, 0.2, sh.z + sh.len * q / 3), p1 = P(X, 2.6, sh.z + sh.len * q / 3); ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke(); }
        const mid0 = P(X, 1.9, sh.z), mid1 = P(X, 1.9, sh.z + sh.len);
        ctx.beginPath(); ctx.moveTo(mid0[0], mid0[1]); ctx.lineTo(mid1[0], mid1[1]); ctx.stroke();
        const m = P(X * 0.8, 0, sh.z + sh.len / 2);
        if (!light) glow(ctx, m[0], m[1], Math.abs(a[1] - b[1]) * 1.5, sh.col, 0.35);
      }
      // cables (and a few paper lanterns) across the street
      const cables = L.cables.slice().sort((a, b) => b.z - a.z);
      for (const cb of cables) {
        const a = P(-L.half, cb.y, cb.z), b = P(L.half, cb.y + cb.dy, cb.z + 0.5), m = P(0, cb.y - cb.sag, cb.z + 0.25);
        ctx.strokeStyle = rgba('000000', light ? 0.45 : 0.7);
        ctx.lineWidth = Math.max(1, (L.focal / cb.z) * 0.02);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(m[0], m[1] * 2 - (a[1] + b[1]) / 2, b[0], b[1]); ctx.stroke();
        if (cb.lanterns) {
          for (let i = 1; i < 6; i++) {
            const u = i / 6;
            const x = (1 - u) * (1 - u) * a[0] + 2 * u * (1 - u) * m[0] + u * u * b[0];
            const y = (1 - u) * (1 - u) * a[1] + 2 * u * (1 - u) * (m[1] * 2 - (a[1] + b[1]) / 2) + u * u * b[1];
            const rad = (L.focal / cb.z) * 0.22;
            if (!light) glow(ctx, x, y + rad, rad * 4, k.accent, 0.45);
            ctx.fillStyle = hex(mix(k.accent, 'FFD08A', 0.35));
            ctx.beginPath(); ctx.ellipse(x, y + rad * 1.2, rad * 0.8, rad, 0, 0, TAU); ctx.fill();
          }
        }
      }
      // neon signs, with their reflections in the puddles
      for (const sg of L.signs) {
        ctx.save();
        const [, gyr] = alleyProj(L, 0, 0, sg.z);
        ctx.translate(0, gyr);
        ctx.scale(1, 1.7);
        ctx.translate(0, -gyr);
        ctx.filter = `blur(${Math.max(2, Math.round(7 * s))}px)`;
        drawSign(ctx, L, sg, k, s, light, light ? 0.15 : 0.3, true);
        ctx.restore();
        const rc = drawSign(ctx, L, sg, k, s, light, 1, false);
        if (!light) glow(ctx, rc.x + rc.w / 2, rc.y + rc.h / 2, Math.max(rc.w, rc.h) * 1.3, sg.col, 0.22);
        // the bracket holding it to the wall
        ctx.fillStyle = rgba('000000', 0.6);
        const wx = alleyProj(L, sg.side * L.half, sg.y1, sg.z)[0];
        ctx.fillRect(Math.min(wx, rc.x + (sg.side < 0 ? 0 : rc.w)), rc.y - 2 * s, Math.abs(wx - (rc.x + (sg.side < 0 ? 0 : rc.w))) + 1, Math.max(1, 3 * s));
      }
      // streaks of light on the wet ground
      for (const sg of L.signs) {
        const rc = signRect(L, sg);
        const [, gy] = P(0, 0, sg.z);
        for (let i = 0; i < 5; i++) {
          const w = rc.w * between(r, 0.3, 1.1);
          ctx.fillStyle = rgba(mix(sg.col, 'FFFFFF', 0.3), between(r, 0.08, light ? 0.15 : 0.3));
          ctx.fillRect(rc.x + rc.w / 2 - w / 2, gy + between(r, 0.05, 1) * (rc.h * 1.6), w, Math.max(1, 1.5 * s));
        }
      }
      // steam from the vents
      for (const v of L.vents) {
        const p0 = P(v.side * (L.half - 0.4), 0, v.z);
        const sz = L.focal / v.z;
        ctx.save();
        ctx.filter = `blur(${Math.max(2, Math.round(sz * 0.15))}px)`;
        ctx.fillStyle = rgba(light ? 'FFFFFF' : mix(fogC, 'FFFFFF', 0.4), light ? 0.4 : 0.18);
        for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(p0[0] + between(r, -0.3, 0.3) * sz, p0[1] - i * sz * 0.35, sz * (0.25 + i * 0.08), 0, TAU); ctx.fill(); }
        ctx.restore();
      }
      // fine rain
      ctx.strokeStyle = rgba(light ? k.ink : 'FFFFFF', light ? 0.08 : 0.12);
      ctx.lineWidth = Math.max(1, 0.8 * s);
      for (let i = 0; i < 500 * (W * H) / (1920 * 1080); i++) {
        const x = r() * W, y = r() * H, len = between(r, 10, 26) * s;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - len * 0.12, y + len); ctx.stroke();
      }
      vignette(ctx, W, H, '000000', light ? 0.2 : 0.55);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const light = isLight(k);
        const flick = L.signs.filter((x, i) => i % 4 === 1).map(sg => ({ sg, period: between(r, 9, 22), ph: r() * 22 }));
        const puffs = [];
        for (const v of L.vents) for (let i = 0; i < 6; i++) puffs.push({ v, ph: i / 6 + r() * 0.1, dx: between(r, -0.4, 0.4) });
        const drips = [];
        for (let i = 0; i < 10; i++) {
          const z = between(r, 1.6, 10), X = between(r, -2.6, 2.6);
          drips.push({ p: alleyProj(L, X, 0, z), sz: L.focal / z, ph: r() * 3, period: between(r, 1.6, 3.2) });
        }
        return { L, W, H, s, k, light, flick, puffs, drips, steam: softSprite(light ? 'FFFFFF' : mix(mix(k.bg, k.accent, 0.35), 'FFFFFF', 0.4), 64), dark: hex(light ? mix(k.deep, k.bg, 0.3) : mix(k.deep, '000000', 0.5)), ripple: rgba(light ? k.ink : 'FFFFFF', 1) };
      },
      frame(ctx, m, t) {
        const { L } = m;
        const sec = t / 1000;
        ctx.save();
        // a sign or two stutters off and on
        for (const f of m.flick) {
          const u = ((sec + f.ph) % f.period);
          if (u > 0.9) continue;
          const off = (u < 0.08) || (u > 0.2 && u < 0.26) || (u > 0.5 && u < 0.9 && Math.sin(sec * 40) > 0.3 && u < 0.6);
          if (!off) continue;
          const rc = signRect(L, f.sg);
          ctx.globalAlpha = 0.82;
          ctx.fillStyle = m.dark;
          ctx.fillRect(rc.x, rc.y, rc.w, rc.h);
        }
        // steam curling up
        for (const p of m.puffs) {
          const u = (sec * 0.12 + p.ph) % 1;
          const base = alleyProj(L, p.v.side * (L.half - 0.4), 0, p.v.z), sz = L.focal / p.v.z;
          blob(ctx, m.steam, base[0] + p.dx * sz + Math.sin(u * 5 + p.ph * 9) * sz * 0.2, base[1] - u * sz * 2.4, sz * (0.3 + u * 0.7), (m.light ? 0.35 : 0.22) * Math.sin(u * Math.PI));
        }
        // rain landing in the puddles
        ctx.strokeStyle = m.ripple;
        ctx.lineWidth = Math.max(1, m.s);
        for (const d of m.drips) {
          const u = ((sec + d.ph) % d.period) / d.period;
          ctx.globalAlpha = (1 - u) * (m.light ? 0.25 : 0.35);
          ctx.beginPath(); ctx.ellipse(d.p[0], d.p[1], d.sz * 0.25 * u + 1, d.sz * 0.05 * u + 0.5, 0, 0, TAU); ctx.stroke();
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Golden meadow: tall grass and flowers under big summer clouds
  // ======================================================================
  function meadowColours(k) {
    const light = isLight(k);
    const green = mix(k.accent2, '7CB342', 0.55);
    return light ? {
      light, top: mix(k.accent2, k.bg, 0.35), low: mix(k.bg, 'FFF1DC', 0.5), sun: 'FFF6E0',
      hill: [mix(green, k.bg, 0.55), mix(green, k.bg, 0.3), mix(green, k.deep, 0.15)], grass: mix(green, k.ink, 0.25), tip: mix(k.accent, 'FFE7A8', 0.5),
    } : {
      light, top: mix(k.deep, '000000', 0.3), low: mix(k.bg, k.accent, 0.45), sun: mix(k.accent, 'FFE7C8', 0.55),
      hill: [mix(mix(green, k.bg, 0.55), k.accent, 0.15), mix(green, k.deep, 0.55), mix(green, '000000', 0.7)], grass: mix(green, '000000', 0.72), tip: mix(k.accent, 'FFE7A8', 0.35),
    };
  }
  function blade(ctx, x, y, h, lean, w) {
    ctx.beginPath();
    ctx.moveTo(x - w, y);
    ctx.quadraticCurveTo(x + lean * 0.4, y - h * 0.6, x + lean, y - h);
    ctx.quadraticCurveTo(x + lean * 0.4 + w * 0.3, y - h * 0.6, x + w, y);
    ctx.closePath();
    ctx.fill();
  }
  S.world('meadow', {
    emblemTop: true,
    layout(W, H, k, r) {
      const front = [];
      for (let i = 0; i < 170; i++) front.push({ x: r() * W, y: H * between(r, 0.98, 1.04), h: H * between(r, 0.12, 0.3), w: between(r, 2, 4.5), lean: between(r, -0.25, 0.25), ph: r() * TAU, flower: r() < 0.12 });
      return {
        sun: { x: W * between(r, 0.58, 0.8), y: H * between(r, 0.42, 0.55) },
        clouds: [0, 1, 2, 3].map(i => ({ x: W * (0.12 + i * 0.27 + between(r, -0.06, 0.06)), y: H * between(r, 0.18, 0.34), w: W * between(r, 0.16, 0.3), h: H * between(r, 0.08, 0.14) })),
        front,
      };
    },
    paint(ctx, W, H, k, L, r, s) {
      const c = meadowColours(k);
      const sun = L.sun;
      vgrad(ctx, W, H, [[0, hex(c.top)], [0.55, hex(mix(c.top, c.low, 0.7))], [0.72, hex(c.low)], [1, hex(c.low)]]);
      if (!c.light) starField(ctx, W, 0, H * 0.45, r, k, 220, s, true);
      glow(ctx, sun.x, sun.y, H * 1.1, c.light ? 'FFF1D0' : k.accent, c.light ? 0.5 : 0.45);
      glow(ctx, sun.x, sun.y, H * 0.08, 'FFFFFF', 0.9);
      // big clouds, lit on the side facing the sun
      for (const cl of L.clouds) {
        const puffs = [];
        for (let i = 0; i < 3; i++) puffs.push(...cloudPuffs(cl.x + between(r, -0.2, 0.2) * cl.w, cl.y - i * cl.h * 0.35, cl.w * (1 - i * 0.25), cl.h * (1 - i * 0.15), r));
        const lit = c.light ? 'FFFFFF' : mix(k.accent, 'FFE7C8', 0.55), shade = c.light ? mix(c.top, c.low, 0.4) : mix(mix(c.low, c.top, 0.35), k.accent2, 0.2);
        cloudLayer(ctx, W, H, puffs, lit, shade, s, c.light ? 0.95 : 0.85);
      }
      rays(ctx, sun.x, sun.y, H * 1.3, Math.PI * 0.55, Math.PI * 1.5, 14, c.sun, c.light ? 0.045 : 0.06, r, 0.03);
      // rolling hills with a few trees
      const bases = [0.66, 0.74, 0.84];
      bases.forEach((b, i) => {
        const fy = ridgeFn(W, H * b, H * (0.06 + i * 0.03), r, { cells: 2 + i, sharp: 0.1, octaves: 3 });
        ctx.fillStyle = hex(c.hill[i]);
        fillUnder(ctx, W, H, fy, Math.max(2, W / 400));
        ctx.fill();
        ctx.save(); ctx.clip();
        band(ctx, W, H * b, H * 0.05, c.low, 0.35 - i * 0.1);
        ctx.restore();
        const trees = i === 0 ? 10 : i === 1 ? 5 : 1;
        for (let j = 0; j < trees; j++) {
          const x = r() * W, y = fy(x), th = H * (0.03 + i * 0.05) * between(r, 0.7, 1.3);
          ctx.fillStyle = hex(mix(c.hill[i], c.light ? k.ink : '000000', 0.35));
          ctx.fillRect(x - th * 0.04, y - th * 0.5, th * 0.08, th * 0.55);
          for (let q = 0; q < 6; q++) { ctx.beginPath(); ctx.arc(x + between(r, -0.3, 0.3) * th, y - th * (0.55 + between(r, 0, 0.35)), th * between(r, 0.2, 0.32), 0, TAU); ctx.fill(); }
          ctx.fillStyle = rgba(c.sun, 0.1);
          ctx.beginPath(); ctx.arc(x + (sun.x > x ? 0.15 : -0.15) * th, y - th * 0.8, th * 0.2, 0, TAU); ctx.fill();
        }
      });
      // a field of tall grass, lit from behind
      const n = Math.round(2600 * (W / 1920) * Math.max(0.4, H / 1080));
      for (let i = 0; i < n; i++) {
        const u = Math.pow(r(), 0.7);
        const y = H * (0.8 + u * 0.24);
        const h = H * (0.03 + u * 0.16) * between(r, 0.6, 1.2);
        const x = r() * W;
        const back = Math.max(0, 1 - Math.abs(x - sun.x) / (W * 0.5));
        ctx.fillStyle = hex(mix(c.grass, c.hill[2], 0.5 - u * 0.5));
        blade(ctx, x, y, h, between(r, -0.3, 0.3) * h, between(r, 1, 2.6) * s * (0.5 + u));
        if (r() < 0.6) {
          ctx.fillStyle = rgba(c.tip, (0.25 + back * 0.6) * (c.light ? 0.6 : 0.8));
          blade(ctx, x + between(r, -0.3, 0.3) * h * 0.85, y - h * 0.82, h * 0.2, 0, between(r, 0.6, 1.4) * s);
        }
        if (r() < 0.05) {
          ctx.fillStyle = hex(pickOf(r, [k.accent, k.accent2, 'FFFFFF', mix(k.accent, 'FFFFFF', 0.5)]));
          ctx.beginPath(); ctx.arc(x, y - h, between(r, 2, 4.5) * s * (0.5 + u), 0, TAU); ctx.fill();
        }
      }
      vignette(ctx, W, H, c.light ? c.hill[2] : '000000', c.light ? 0.15 : 0.45);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const c = meadowColours(k);
        const motes = [];
        for (let i = 0; i < 40; i++) motes.push({ x: r() * W, y: H * between(r, 0.35, 0.9), sp: between(r, 0.02, 0.06), ph: r() * TAU, rad: between(r, 1.5, 3.5) * s });
        return { L, W, H, s, c, k, motes, mote: softSprite(c.light ? 'FFFFFF' : mix(k.accent, 'FFF1C8', 0.5), 32), bladeC: hex(mix(c.grass, '000000', c.light ? 0.15 : 0.3)), tipC: rgba(c.tip, 0.8) };
      },
      frame(ctx, m, t) {
        const { L, W, H, s } = m;
        const sec = t / 1000;
        ctx.save();
        // light specks drifting through the air
        ctx.globalCompositeOperation = m.c.light ? 'source-over' : 'lighter';
        for (const mt of m.motes) {
          const x = (mt.x + sec * mt.sp * W * 0.2) % W, y = mt.y + Math.sin(sec * 0.6 + mt.ph) * 20 * s;
          blob(ctx, m.mote, x, y, mt.rad * 4, 0.35 + 0.3 * Math.sin(sec * 1.3 + mt.ph));
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        // the closest grass sways in the wind, with gusts rolling across
        for (const b of L.front) {
          const gust = Math.max(0, Math.sin(sec * 0.45 - b.x / W * 3)) * 0.6;
          const sway = (Math.sin(sec * 1.6 + b.ph) * 0.06 + gust * 0.35 + b.lean) * b.h;
          ctx.fillStyle = m.bladeC;
          blade(ctx, b.x, b.y, b.h, sway, b.w * s);
          if (b.flower) {
            ctx.fillStyle = m.tipC;
            ctx.beginPath(); ctx.arc(b.x + sway, b.y - b.h, 4 * s, 0, TAU); ctx.fill();
          }
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Misty forest: tall trees in fog, with light slanting through
  // ======================================================================
  S.world('grove', {
    emblemTop: true,
    layout(W, H, k, r) {
      const trunks = [];
      for (let i = 0; i < 46; i++) {
        const z = Math.pow(r(), 0.8);
        trunks.push({ x: r() * W * 1.1 - W * 0.05, z, w: H * lerp(0.008, 0.07, Math.pow(z, 2)) * between(r, 0.7, 1.3) });
      }
      trunks.sort((a, b) => a.z - b.z);
      return { trunks, sun: { x: W * between(r, 0.6, 0.9), y: -H * 0.15 } };
    },
    paint(ctx, W, H, k, L, r, s) {
      const light = isLight(k);
      const fogC = light ? mix(k.bg, 'FFFFFF', 0.3) : mix(k.bg, k.accent2, 0.3);
      const top = light ? mix(k.bg, k.accent2, 0.3) : mix(k.deep, '000000', 0.2);
      const nearC = light ? mix(k.deep, k.ink, 0.6) : mix(k.deep, '000000', 0.6);
      const sunC = light ? 'FFF4D6' : mix(k.accent, 'FFF1D0', 0.5);
      vgrad(ctx, W, H, [[0, hex(top)], [0.5, hex(fogC)], [0.8, hex(mix(fogC, nearC, 0.3))], [1, hex(nearC)]]);
      glow(ctx, L.sun.x, 0, H * 1.0, sunC, light ? 0.5 : 0.35);
      for (const tr of L.trunks) {
        const c = mix(fogC, nearC, Math.pow(tr.z, 1.2));
        const base = H * lerp(0.78, 1.02, tr.z);
        ctx.fillStyle = hex(c);
        ctx.beginPath();
        ctx.moveTo(tr.x - tr.w * 0.5, -5);
        ctx.lineTo(tr.x + tr.w * 0.5, -5);
        ctx.lineTo(tr.x + tr.w * 0.62, base);
        ctx.quadraticCurveTo(tr.x + tr.w * 0.95, base + tr.w * 0.2, tr.x + tr.w * 1.2, base + tr.w * 0.3);
        ctx.lineTo(tr.x - tr.w * 1.2, base + tr.w * 0.3);
        ctx.quadraticCurveTo(tr.x - tr.w * 0.95, base + tr.w * 0.2, tr.x - tr.w * 0.62, base);
        ctx.closePath();
        ctx.fill();
        // light along the sunny edge
        if (tr.z > 0.3) {
          const side = L.sun.x > tr.x ? 1 : -1;
          ctx.fillStyle = rgba(sunC, 0.25 * tr.z);
          ctx.fillRect(tr.x + side * tr.w * 0.32 - tr.w * 0.09, 0, tr.w * 0.18, base);
          ctx.strokeStyle = rgba(mix(c, '000000', 0.3), 0.4);
          ctx.lineWidth = Math.max(1, tr.w * 0.04);
          for (let i = 0; i < 4; i++) { const bx = tr.x + between(r, -0.35, 0.35) * tr.w; ctx.beginPath(); ctx.moveTo(bx, between(r, 0, 0.5) * base); ctx.lineTo(bx + between(r, -2, 2) * s, base * between(r, 0.6, 1)); ctx.stroke(); }
        }
        // fog between the rows
        if (r() < 0.25) band(ctx, W, H * lerp(0.6, 0.95, tr.z), H * 0.08, fogC, 0.12);
      }
      // rays of light slanting through
      const ang = Math.atan2(H, L.sun.x - W * 0.35);
      rays(ctx, L.sun.x, L.sun.y, H * 1.6, Math.PI - ang - 0.35, Math.PI - ang + 0.35, 16, sunC, light ? 0.14 : 0.12, r, 0.018);
      // the canopy's shade overhead
      const cg = ctx.createLinearGradient(0, 0, 0, H * 0.35);
      cg.addColorStop(0, rgba(nearC, light ? 0.55 : 0.8));
      cg.addColorStop(1, rgba(nearC, 0));
      ctx.fillStyle = cg;
      ctx.fillRect(0, 0, W, H * 0.35);
      // the forest floor: ferns and a few glowing mushrooms
      const floor = ridgeFn(W, H * 1.0, H * 0.06, r, { cells: 4, sharp: 0.2 });
      ctx.fillStyle = hex(nearC);
      fillUnder(ctx, W, H, floor, Math.max(2, W / 300));
      ctx.fill();
      for (let i = 0; i < 26; i++) {
        const x = r() * W, y = floor(x) + 4 * s, sz = H * between(r, 0.04, 0.1);
        ctx.strokeStyle = hex(mix(nearC, light ? k.accent2 : k.accent2, 0.15));
        ctx.lineWidth = Math.max(1, sz * 0.03);
        for (let j = 0; j < 7; j++) {
          const a = -Math.PI / 2 + (j - 3) * 0.32;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + Math.cos(a) * sz * 0.6, y + Math.sin(a) * sz * 0.9, x + Math.cos(a) * sz * 1.1, y + Math.sin(a) * sz * 0.6 + sz * 0.15); ctx.stroke();
        }
      }
      if (!light) {
        for (let i = 0; i < 9; i++) {
          const x = r() * W, y = floor(x) - 2 * s, sz = between(r, 5, 11) * s;
          glow(ctx, x, y - sz, sz * 5, k.accent, 0.35);
          ctx.fillStyle = hex(mix(k.accent, 'FFFFFF', 0.3));
          ctx.beginPath(); ctx.ellipse(x, y - sz, sz, sz * 0.6, 0, Math.PI, TAU); ctx.fill();
          ctx.fillRect(x - sz * 0.15, y - sz, sz * 0.3, sz);
        }
      }
      // dust floating in the light
      for (let i = 0; i < 180 * Math.min(2, W / 1920); i++) {
        ctx.fillStyle = rgba(sunC, between(r, 0.15, 0.6));
        ctx.beginPath(); ctx.arc(r() * W, r() * H * 0.9, between(r, 0.6, 2) * s, 0, TAU); ctx.fill();
      }
      vignette(ctx, W, H, nearC, light ? 0.25 : 0.55);
    },
    motion: {
      start(L, W, H, k, s, r) {
        const light = isLight(k);
        const sunC = light ? 'FFF4D6' : mix(k.accent, 'FFF1D0', 0.5);
        const motes = [];
        for (let i = 0; i < 60; i++) motes.push({ x: r() * W, y: r() * H * 0.85, sp: between(r, 0.2, 0.6), ph: r() * TAU, rad: between(r, 1, 2.6) * s });
        const flies = [];
        if (!light) for (let i = 0; i < 16; i++) flies.push({ x: r() * W, y: H * between(r, 0.6, 0.95), ph: r() * TAU, sp: between(r, 0.2, 0.5) });
        const ang = Math.atan2(H, L.sun.x - W * 0.35);
        return { L, W, H, s, light, motes, flies, ang, sunC, mote: softSprite(sunC, 32), fly: softSprite(mix(k.accent, 'FFFFE0', 0.4), 32) };
      },
      frame(ctx, m, t) {
        const { L, W, H, s } = m;
        const sec = t / 1000;
        ctx.save();
        ctx.globalCompositeOperation = m.light ? 'source-over' : 'lighter';
        // the light breathes as leaves move overhead
        const a = 0.035 + 0.03 * Math.sin(sec * 0.3);
        ctx.globalAlpha = 1;
        const g = ctx.createRadialGradient(L.sun.x, L.sun.y, 0, L.sun.x, L.sun.y, H * 1.5);
        g.addColorStop(0, rgba(m.sunC, a * 2)); g.addColorStop(1, rgba(m.sunC, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(L.sun.x, L.sun.y);
        ctx.arc(L.sun.x, L.sun.y, H * 1.5, Math.PI - m.ang - 0.1 + Math.sin(sec * 0.2) * 0.05, Math.PI - m.ang + 0.02 + Math.sin(sec * 0.2) * 0.05);
        ctx.closePath();
        ctx.fill();
        for (const mt of m.motes) {
          const x = mt.x + Math.sin(sec * mt.sp + mt.ph) * 30 * s, y = (mt.y - sec * mt.sp * 6 * s + H) % H;
          blob(ctx, m.mote, x, y, mt.rad * 3, 0.25 + 0.25 * Math.sin(sec * 1.7 + mt.ph));
        }
        for (const f of m.flies) {
          const x = f.x + Math.sin(sec * f.sp + f.ph) * 60 * s, y = f.y + Math.sin(sec * f.sp * 1.3 + f.ph * 2) * 30 * s;
          blob(ctx, m.fly, x, y, 10 * s, Math.pow(twinkle(sec, 1.2, f.ph), 2) * 0.9);
        }
        ctx.restore();
      },
    },
  });

  // ======================================================================
  // Bent glass: big smooth tubes catching the light. Still pictures, made for the glass desktop
  // ======================================================================
  // One tube bent round an ellipse. across(t, side) is its colour from the inside edge (0) to the
  // outside (1); side 0 is the left of the picture and 1 the right, so the light changes along it.
  function bend(ctx, W, x, y, rIn, rOut, flat, across) {
    const step = Math.max(1, (rOut - rIn) / 260);
    ctx.lineWidth = step + 1.2;
    for (let q = rIn; q <= rOut; q += step) {
      const t = clamp((q - rIn) / (rOut - rIn), 0, 1), g = ctx.createLinearGradient(0, 0, W, 0);
      for (const o of [0, 0.25, 0.5, 0.75, 1]) g.addColorStop(o, across(t, o));
      ctx.strokeStyle = g;
      ctx.beginPath(); ctx.ellipse(x, y, q, q * flat, 0, 0, TAU); ctx.stroke();
    }
  }
  // Colours at places along 0..1, blended smoothly between
  function ramp(stops) {
    return t => {
      for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { const [a, c] = stops[i - 1], [b, d] = stops[i]; return mix(c, d, smooth(clamp((t - a) / Math.max(1e-6, b - a), 0, 1))); }
      return stops[stops.length - 1][1];
    };
  }
  const blendRamps = (a, b) => (t, o) => { const m = 0.5 - 0.5 * Math.cos(o * Math.PI * 2); return hex(mix(a(t), b(t), m)); };

  S.world('ring', {
    emblemTop: true,
    paint(ctx, W, H, k, _L, r, s) {
      const light = isLight(k), white = light ? 'FFFFFF' : mix(k.accent2, 'FFFFFF', 0.55), sky = k.bg, low = mix(k.bg, k.accent2, light ? 0.35 : 0.2);
      const dark = light ? mix(k.accent, k.ink, 0.45) : mix(k.deep, '000000', 0.3), mid = light ? mix(k.accent, k.deep, 0.35) : mix(k.accent, k.deep, 0.45), pale = light ? mix(k.deep, 'FFFFFF', 0.45) : mix(k.deep, k.accent, 0.25);
      vgrad(ctx, W, H, [[0, hex(sky)], [0.6, hex(mix(sky, white, light ? 0.3 : 0.04))], [1, hex(low)]]);
      glow(ctx, W * 0.2, H * 0.1, H * 0.9, white, light ? 0.45 : 0.08);
      const x = W * 0.5, y = H * 1.24, R = Math.max(H * 0.94, W * 0.42);
      // its shadow on the wall behind
      glow(ctx, x, H * 0.72, R * 1.15, mid, 0.22);
      const a = ramp([[0, dark], [0.03, white], [0.06, mid], [0.2, dark], [0.34, mid], [0.46, pale], [0.53, white], [0.62, white], [0.7, pale], [0.8, mid], [0.88, pale], [0.93, white], [0.97, white], [0.985, dark], [1, mid]]);
      const b = ramp([[0, mid], [0.03, white], [0.08, pale], [0.18, mid], [0.3, dark], [0.42, mid], [0.5, white], [0.6, pale], [0.68, mid], [0.78, pale], [0.87, white], [0.93, pale], [0.96, white], [0.985, mid], [1, pale]]);
      bend(ctx, W, x, y, R * 0.6, R, 1, blendRamps(a, b));
      const c = ramp([[0, white], [0.08, mid], [0.3, dark], [0.5, mid], [0.66, white], [0.8, pale], [0.94, mid], [1, white]]);
      bend(ctx, W, x, y, R * 0.36, R * 0.5, 1, blendRamps(c, a));
      vignette(ctx, W, H, dark, light ? 0.1 : 0.4);
      void r; void s;
    },
  });

  S.world('ribbon', {
    emblemTop: true,
    paint(ctx, W, H, k) {
      const light = isLight(k), white = light ? 'FFFFFF' : mix(k.accent, 'FFFFFF', 0.7), red = k.accent, dark = mix(k.accent, '000000', 0.55), pink = mix(k.accent, white, 0.55);
      vgrad(ctx, W, H, [[0, hex(k.bg)], [1, hex(mix(k.bg, light ? 'FFFFFF' : k.accent2, light ? 0.35 : 0.1))]]);
      glow(ctx, W * 0.85, H * 0.05, H * 1.1, k.accent2, light ? 0.22 : 0.16);
      const x = W * 0.05, y = -H * 1.5, R = Math.hypot(W * 0.5, H * 2.5);
      glow(ctx, W * 0.75, H * 0.95, H * 0.8, red, 0.2);
      const one = ramp([[0, dark], [0.06, red], [0.2, pink], [0.27, white], [0.33, red], [0.55, dark], [0.74, red], [0.86, pink], [0.93, white], [1, red]]);
      const two = ramp([[0, red], [0.1, dark], [0.3, red], [0.42, pink], [0.5, white], [0.56, red], [0.76, dark], [0.9, red], [0.96, white], [1, dark]]);
      const w = H * 0.62;
      bend(ctx, W, x, y, R - w * 0.52, R, 1, blendRamps(one, two));
      bend(ctx, W, x, y, R - w * 0.68, R - w * 0.55, 1, blendRamps(two, one));
      bend(ctx, W, x, y, R - w * 0.72, R - w * 0.705, 1, blendRamps(one, one));
      vignette(ctx, W, H, dark, light ? 0.08 : 0.35);
    },
  });

  S.world('tubes', {
    emblemTop: true,
    paint(ctx, W, H, k, _L, _r, s) {
      const light = isLight(k), shine = light ? 'FFFFFF' : mix(k.accent, 'FFFFFF', 0.35);
      ctx.fillStyle = hex(light ? k.bg : mix(k.deep, '000000', 0.4)); ctx.fillRect(0, 0, W, H);
      const pill = (x, y, w, h, rad) => {
        const path = () => { ctx.beginPath(); ctx.moveTo(x + rad, y); ctx.arcTo(x + w, y, x + w, y + h, rad); ctx.arcTo(x + w, y + h, x, y + h, rad); ctx.arcTo(x, y + h, x, y, rad); ctx.arcTo(x, y, x + w, y, rad); ctx.closePath(); };
        ctx.save(); path(); ctx.clip();
        const g = ctx.createLinearGradient(x, y, x + w * 0.2, y + h);
        g.addColorStop(0, hex(light ? mix(k.bg, k.deep, 0.35) : mix(k.deep, k.bg, 0.6))); g.addColorStop(1, hex(light ? k.bg : mix(k.deep, '000000', 0.6)));
        ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
        // Light along the inside of the edge: many thin strokes, wider and fainter
        for (let i = 34; i >= 1; i--) { ctx.lineWidth = Math.pow(i / 34, 1.7) * 190 * s; ctx.strokeStyle = rgba(shine, light ? 0.05 : 0.032); path(); ctx.stroke(); }
        ctx.restore();
        ctx.lineWidth = 1.5 * s; ctx.strokeStyle = rgba(shine, light ? 0.8 : 0.35); path(); ctx.stroke();
      };
      const u = H * 0.36, gap = H * 0.05;
      pill(-W * 0.3, -u * 0.55, W * 0.92, u, u * 0.5);
      pill(-W * 0.3, u * 0.45 + gap, W * 0.68, u, u * 0.5);
      pill(-W * 0.3, u * 1.45 + gap * 2, W * 0.92, u * 1.4, u * 0.55);
      pill(W * 0.38 + gap * 1.4, u * 0.45 + gap, W * 0.9, u, u * 0.5);
      pill(W * 0.62 + gap * 1.4, -u * 0.55, W * 0.7, u, u * 0.5);
      pill(W * 0.62 + gap * 1.4, u * 1.45 + gap * 2, W * 0.7, u * 1.4, u * 0.55);
      vignette(ctx, W, H, light ? k.deep : '000000', light ? 0.12 : 0.5);
    },
  });

  root.Gel.worlds = { noise1, field, fieldCanvas };
})(typeof window !== 'undefined' ? window : globalThis);
