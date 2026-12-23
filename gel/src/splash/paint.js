/* Gel's loading screen: the brush from Gel's icon paints the icon.
   One long stroke sweeps over the whole picture. The paint goes on wet and bright, then dries into
   the artwork, and the brush comes to rest exactly where it is in the icon.
   Used by worker.js (so it stays smooth while Gel gets ready) and by splash.js if there's no worker. */
(function (root) {
  'use strict';
  // Everything is measured in the artwork's own units: art.webp is 900 by 900
  const ART = 900;
  const TIP = { x: 576, y: 761 };      // the bristles' end, when the brush is where the icon has it
  const BRUSH = { x: 558, y: 279 };    // brush.webp's top left corner there
  const HALF = 122;                    // half the stroke's width
  const POINTS = [
    [-30, 70], [270, 92], [640, 62], [890, 78], [948, 176], [820, 250], [430, 268], [40, 268], [-42, 360],
    [70, 440], [430, 452], [830, 424], [945, 510], [850, 604], [440, 628], [60, 628], [-38, 724],
    [80, 818], [400, 838], [730, 846], [862, 800], [770, 742], [TIP.x, TIP.y],
  ];
  const TIME = { enter: 240, paint: 1750, settle: 460, hold: 160 };

  // The stroke as points along a smooth curve, slower round the turns
  let made = null;
  function path() {
    if (made) return made;
    const P = POINTS, out = [];
    const at = i => P[Math.max(0, Math.min(P.length - 1, i))];
    for (let i = 0; i < P.length - 1; i++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const n = Math.max(6, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 4));
      for (let k = 0; k < n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        const f = j => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3);
        out.push({ x: f(0), y: f(1) });
      }
    }
    out.push({ x: TIP.x, y: TIP.y });
    let s = 0, w = 0;
    for (let i = 0; i < out.length; i++) {
      const p = out[i], q = out[Math.max(0, i - 1)], r = out[Math.min(out.length - 1, i + 1)];
      p.a = Math.atan2(r.y - q.y, r.x - q.x);
      s += Math.hypot(p.x - q.x, p.y - q.y);
      p.s = s;
    }
    for (let i = 0; i < out.length; i++) {
      const p = out[i], q = out[Math.max(0, i - 12)], r = out[Math.min(out.length - 1, i + 12)];
      let turn = Math.abs(r.a - q.a); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      const slow = 1 + turn * 0.55 + 1.6 * Math.max(0, 1 - (s - p.s) / 260) + 0.7 * Math.max(0, 1 - p.s / 160);
      w += (i ? p.s - out[i - 1].s : 0) * slow;
      p.w = w;
    }
    made = { points: out, length: s, weight: w };
    return made;
  }
  // Which point of the stroke the brush has reached, 0..1 of its time
  function reach(u) {
    const { points, weight } = path();
    const want = Math.max(0, Math.min(1, u)) * weight;
    let lo = 0, hi = points.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (points[m].w <= want) lo = m; else hi = m; }
    const a = points[lo], b = points[hi], k = b.w > a.w ? Math.min(1, (want - a.w) / (b.w - a.w)) : 1;
    return { i: lo, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, a: a.a, s: a.s + (b.s - a.s) * k };
  }

  function random(seed) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
  const PAINT = [[255, 74, 232], [196, 58, 255], [122, 60, 255], [64, 88, 255]];
  const paintAt = k => { const v = Math.max(0, Math.min(2.999, k * 3)), i = Math.floor(v); return mix(PAINT[i], PAINT[i + 1], v - i); };
  const ease = k => 1 - Math.pow(1 - Math.max(0, Math.min(1, k)), 3);
  const smooth = k => { const v = Math.max(0, Math.min(1, k)); return v * v * (3 - 2 * v); };

  // canvas: what to draw on. art, brush: the two pictures. surface(w, h): a spare canvas.
  function painter({ canvas, art, brush, surface, width, height, ratio = 1, calm = false }) {
    const ctx = canvas.getContext('2d');
    const rnd = random(7);
    let k = 1, ox = 0, oy = 0, wet = null, mask = null, layer = null, drops = null;
    const PAD = 170; // paint may go this far past the picture
    const bristles = [];
    const N = 104;
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N * 2 - 1 + (rnd() - 0.5) * 0.012;
      const shine = i % 13 === 6;
      // Neighbouring bristles pick up nearly the same colour, with a little of their own
      const tone = (t + 1) / 2 * 0.84 + 0.07 * Math.sin(i * 0.9) + rnd() * 0.09;
      const c = shine ? [255, 205, 255] : mix(paintAt(tone), [255, 255, 255], rnd() < 0.16 ? 0.16 : 0);
      bristles.push({
        t, w: (HALF * 2 / N) * (shine ? 0.8 : 1.7 + rnd() * 0.9), color: `rgba(${c},${shine ? 0.55 : 1})`,
        dry: Math.max(0, (Math.abs(t) - 0.6) / 0.4), seed: rnd() * 1000, long: 1 + 0.05 * Math.sin(i * 1.7),
        // The bristles at the sides trail behind the ones in the middle (in points of the stroke), and start a little later
        lag: Math.round(t * t * 24 + 2 * Math.sin(i * 0.55) + 2), start: Math.round(t * t * 16 + 5 * Math.sin(i * 0.8) + 5),
      });
    }
    // Shine goes on after the paint round it
    bristles.sort((a, b) => (a.color.endsWith('0.55)') ? 1 : 0) - (b.color.endsWith('0.55)') ? 1 : 0));
    // How much paint a bristle still has at a point of the stroke: 1, or thinning out to nothing near the sides
    const load = (b, s) => {
      if (!b.dry) return 1;
      const n = 0.5 + 0.28 * Math.sin(s * 0.0093 + b.seed) + 0.22 * Math.sin(s * 0.0231 + b.seed * 1.7);
      return Math.max(0, Math.min(1, (n - b.dry * 0.92 + 0.12) * 4));
    };
    function size(w, h, r) {
      const first = !wet;
      width = w; height = h; ratio = r;
      canvas.width = Math.max(1, Math.round(w * r)); canvas.height = Math.max(1, Math.round(h * r));
      const shown = Math.min(470, Math.min(w, h) * 0.52);
      k = shown / ART * r;
      ox = Math.round((w * r - ART * k) / 2); oy = Math.round((h * r - ART * k) / 2);
      // The paint keeps its first size: a window being resized only changes how big it's shown
      if (first) {
        const q = Math.min(1, k);
        const side = Math.round((ART + PAD * 2) * q);
        wet = surface(side, side); mask = surface(side, side); layer = surface(side, side);
        // Finer steps for the wet paint, so it fades away completely instead of leaving a grey ghost
        for (const s of [wet, mask, layer]) { s.c = s.getContext('2d', s === wet ? { colorType: 'float16' } : undefined); s.q = q; }
        drops = PAINT.slice(0, 3).map(c => {
          const d = surface(48, 48), g = d.getContext('2d');
          const body = g.createRadialGradient(18, 16, 2, 24, 24, 21);
          body.addColorStop(0, '#fff'); body.addColorStop(0.18, `rgb(${mix(c, [255, 255, 255], 0.45)})`); body.addColorStop(0.55, `rgb(${c})`); body.addColorStop(1, `rgb(${mix(c, [40, 0, 90], 0.5)})`);
          g.fillStyle = body; g.beginPath(); g.arc(24, 24, 21, 0, Math.PI * 2); g.fill();
          return d;
        });
      }
    }

    let clock = 0;
    let done = calm; // the painting itself is finished
    let last = 0;    // the last point of the stroke that's been painted
    let lean = -0.1, leanV = 0, wetness = 1, landed = 0;
    const flying = [];
    const spray = (x, y, vx, vy, n, wide) => {
      for (let i = 0; i < n; i++) flying.push({ x: x + (rnd() - 0.5) * 60, y: y + (rnd() - 0.5) * 60, vx: vx * (0.4 + rnd()) + (rnd() - 0.5) * wide, vy: vy * (0.4 + rnd()) - 180 - rnd() * 260, r: 4 + rnd() * rnd() * 15, life: 0, max: 420 + rnd() * 320, d: Math.floor(rnd() * 3) });
    };

    function stroke(from, to) {
      const { points } = path();
      for (const target of [mask, wet]) {
        const g = target.c, q = target.q;
        g.setTransform(q, 0, 0, q, PAD * q, PAD * q);
        g.globalCompositeOperation = 'source-over';
        // The wet paint has no round ends: they'd show as a line across it at every frame
        g.lineCap = target === mask ? 'round' : 'butt'; g.lineJoin = 'round';
        for (const b of bristles) {
          const i0 = Math.max(b.start, from - b.lag), i1 = to - b.lag;
          if (i1 <= i0) continue;
          g.strokeStyle = target === mask ? '#fff' : b.color;
          const wide = b.w * (target === mask ? 1.3 : 1);
          const spot = i => {
            const p = points[i], off = b.t * HALF * b.long * (1 + 0.03 * Math.sin(p.s * 0.011 + b.seed));
            return [p.x - Math.sin(p.a) * off, p.y + Math.cos(p.a) * off];
          };
          if (!b.dry) {
            g.lineWidth = wide;
            g.beginPath();
            g.moveTo(...spot(i0));
            for (let i = i0 + 1; i <= i1; i++) g.lineTo(...spot(i));
            g.stroke();
          } else {
            // Bit by bit, as thick as the paint that's left
            for (let i = i0; i < i1; i += 2) {
              const l = load(b, points[i].s);
              if (l < 0.04) continue;
              g.lineWidth = wide * l;
              g.beginPath(); g.moveTo(...spot(i)); g.lineTo(...spot(Math.min(i1, i + 2))); g.stroke();
            }
          }
        }
      }
    }
    function dry(dt) {
      const g = wet.c;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = `rgba(0,0,0,${1 - Math.exp(-dt / 210)})`;
      g.fillRect(0, 0, wet.width, wet.height);
    }

    const brushAt = (x, y, angle, scale, alpha) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(ox + x * k, oy + y * k);
      ctx.rotate(angle);
      ctx.scale(k * scale, k * scale);
      ctx.drawImage(brush, BRUSH.x - TIP.x, BRUSH.y - TIP.y);
      ctx.restore();
    };

    // Moves things on by dt milliseconds and draws. Returns true once the painting is finished.
    function step(dt) {
      clock += dt;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (calm) {
        ctx.globalAlpha = smooth(clock / 260);
        ctx.drawImage(art, ox, oy, ART * k, ART * k);
        brushAt(TIP.x, TIP.y, 0, 1, ctx.globalAlpha);
        return true;
      }
      const t = clock - TIME.enter;
      const u = t / TIME.paint;
      const pos = reach(u);
      const { points } = path();
      if (t > 0 && last < points.length - 1) {
        dry(dt);
        const to = u >= 1 ? points.length - 1 : pos.i;
        // Flicks of paint as the brush swings round
        for (let i = last + 1; i <= to; i++) {
          const p = points[i];
          if ((p.x > 925 || p.x < -25) && !p.flicked) {
            for (let j = i; j < Math.min(points.length, i + 60); j++) points[j].flicked = true;
            spray(p.x, p.y, Math.cos(p.a) * 320 + (p.x > 450 ? 260 : -260), Math.sin(p.a) * 200, 5, 260);
          }
        }
        stroke(last, to);
        last = to;
        if (u >= 1) { landed = clock; spray(TIP.x - 40, TIP.y, -260, -260, 9, 620); }
      } else if (landed) { dry(dt); wetness = Math.max(0, 1 - (clock - landed) / 420); }

      // The artwork, wherever it's been painted; what the bristles missed comes in as it all dries
      const g = layer.c, q = layer.q;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'copy';
      g.drawImage(mask, 0, 0);
      if (landed) { g.globalCompositeOperation = 'source-over'; g.globalAlpha = smooth((clock - landed) / 380); g.fillStyle = '#fff'; g.fillRect(0, 0, layer.width, layer.height); g.globalAlpha = 1; }
      g.globalCompositeOperation = 'source-in';
      g.drawImage(art, PAD * q, PAD * q, ART * q, ART * q);
      const side = (ART + PAD * 2) * k;
      ctx.drawImage(layer, ox - PAD * k, oy - PAD * k, side, side);
      if (wetness > 0) {
        ctx.globalAlpha = wetness;
        // Twice: thick where it has just gone on, thin where it's nearly dry
        ctx.drawImage(wet, ox - PAD * k, oy - PAD * k, side, side);
        ctx.drawImage(wet, ox - PAD * k, oy - PAD * k, side, side);
        ctx.globalAlpha = 1;
      }
      // A glow under the bristles, and a burst of it when the brush lands
      const burst = landed ? Math.exp(-(clock - landed) / 170) : 0;
      const gx = ox + pos.x * k, gy = oy + pos.y * k, gr = (150 + 190 * (landed ? 1 - burst : 0)) * k;
      const ga = landed ? 0.75 * burst : t > 0 ? 0.42 : 0;
      if (ga > 0.01) {
        const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        glow.addColorStop(0, `rgba(255,120,250,${ga})`); glow.addColorStop(0.4, `rgba(170,60,255,${ga * 0.5})`); glow.addColorStop(1, 'rgba(120,40,255,0)');
        ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = glow; ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2); ctx.globalCompositeOperation = 'source-over';
      }

      // Droplets
      const s = dt / 1000;
      for (let i = flying.length - 1; i >= 0; i--) {
        const d = flying[i];
        d.life += dt;
        if (d.life >= d.max) { flying.splice(i, 1); continue; }
        d.vy += 1500 * s; d.x += d.vx * s; d.y += d.vy * s;
        const v = Math.hypot(d.vx, d.vy), long = 1 + Math.min(0.9, v / 1100), r = d.r * k * (1 - Math.pow(d.life / d.max, 4));
        ctx.save();
        ctx.translate(ox + d.x * k, oy + d.y * k); ctx.rotate(Math.atan2(d.vy, d.vx)); ctx.scale(long, 1 / Math.sqrt(long));
        ctx.drawImage(drops[d.d], -r, -r, r * 2, r * 2);
        ctx.restore();
      }

      // The brush: its handle leads the way it's going, and swings a little behind
      const going = landed || t <= 0 ? 0 : Math.cos(pos.a);
      const want = landed ? 0 : -0.32 + 0.5 * going;
      for (let left = Math.min(dt, 64); left > 0; left -= 8) { const h = Math.min(8, left) / 1000; leanV += ((want - lean) * 210 - leanV * 21) * h; lean += leanV * h; }
      if (t <= 0) {
        const e = ease(clock / TIME.enter);
        brushAt(pos.x + 520 * (1 - e), pos.y - 430 * (1 - e), lean, 1.12, smooth(clock / 140));
      } else if (!landed) {
        brushAt(pos.x, pos.y, lean, 1.12 - 0.12 * smooth((u - 0.86) / 0.14), 1);
      } else {
        const since = clock - landed;
        // A small press as it lands; if Gel needs longer, it dabs gently while you wait
        const press = 13 * Math.exp(-since / 110) * Math.sin(since / 42);
        const wait = Math.max(0, since - TIME.settle - TIME.hold), dab = smooth(wait / 500) * Math.sin(wait / 260);
        brushAt(TIP.x + dab * 9, TIP.y + press - Math.abs(dab) * 5, lean + dab * 0.03, 1, 1);
        done = since >= TIME.settle + TIME.hold;
      }
      return done;
    }
    for (const p of path().points) p.flicked = false;
    size(width, height, ratio);
    return { step, size };
  }

  const api = { painter, path, reach, ART, TIP, HALF, TIME };
  (root.Gel = root.Gel || {}).splash = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
