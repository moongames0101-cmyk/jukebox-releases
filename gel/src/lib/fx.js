/* Animated backgrounds: petals, leaves, snow, rain, bubbles, hearts, sparkles, stars, embers, fireflies.
   The same engine runs in Gel's preview and, as theme.js, inside Spotify. */
(function (root) {
  const C = (typeof module !== 'undefined' && module.exports) ? require('./color.js') : root.Gel.color;

  const EFFECTS = [
    { id: 'none', name: 'None' },
    { id: 'petals', name: 'Falling petals' },
    { id: 'leaves', name: 'Autumn leaves' },
    { id: 'snow', name: 'Snow' },
    { id: 'rain', name: 'Rain' },
    { id: 'bubbles', name: 'Bubbles' },
    { id: 'hearts', name: 'Floating hearts' },
    { id: 'sparkles', name: 'Sparkles' },
    { id: 'stars', name: 'Twinkling stars' },
    { id: 'embers', name: 'Rising embers' },
    { id: 'fireflies', name: 'Fireflies' },
  ];

  function defaultFx() { return { effect: 'none', amount: 0.5, speed: 1, layer: 'over', color: null }; }

  function sanitizeFx(fx) {
    const d = defaultFx();
    const f = Object.assign({}, d, fx || {});
    if (!EFFECTS.some(e => e.id === f.effect)) f.effect = 'none';
    f.amount = C.clamp(Number(f.amount) || d.amount, 0.1, 1);
    f.speed = C.clamp(Number(f.speed) || d.speed, 0.4, 2.5);
    f.layer = f.layer === 'behind' ? 'behind' : 'over';
    f.color = C.normHex(f.color);
    return f;
  }

  // The colour the particles start from when the person hasn't picked one
  function autoColor(effect, colors) {
    const dark = C.isDark(colors.main);
    const accent = colors['button-active'];
    if (effect === 'snow') return dark ? 'FFFFFF' : C.mix(accent, colors.text, 0.35);
    if (effect === 'stars') return dark ? 'FFFFFF' : C.mix(accent, colors.text, 0.4);
    if (effect === 'rain') return dark ? C.mix(accent, 'FFFFFF', 0.3) : C.mix(accent, colors.text, 0.3);
    return accent;
  }

  // Everything the engine needs, as plain data
  function engineConfig(colors, fxIn) {
    const fx = sanitizeFx(fxIn);
    const base = fx.color || autoColor(fx.effect, colors);
    const m = C.mix;
    const palettes = {
      petals: [m(base, 'FFFFFF', 0.25), m(base, 'FFFFFF', 0.5), m(base, 'FFFFFF', 0.72)],
      leaves: [base, m(base, 'FFB347', 0.45), m(base, '7A2E12', 0.35)],
      snow: [base, m(base, colors.main, 0.25)],
      rain: [base, m(base, colors.main, 0.3)],
      bubbles: [base, m(base, 'FFFFFF', 0.45)],
      hearts: [base, m(base, 'FFFFFF', 0.35), m(base, 'FFFFFF', 0.6)],
      sparkles: [base, m(base, 'FFFFFF', 0.55)],
      stars: [base, m(base, colors.main, 0.3), m(colors['button-active'], 'FFFFFF', 0.5)],
      embers: [base, m(base, 'FFE08A', 0.5)],
      fireflies: [base, m(base, 'FFFFFF', 0.4)],
    };
    const palette = palettes[fx.effect] || [base];
    return { effect: fx.effect, amount: fx.amount, speed: fx.speed, colors: palette.map(h => '#' + h) };
  }

  /* eslint-disable no-var */
  // The next two are kept in plain old JavaScript so they can be copied into Spotify as they are.

  // The particles themselves: where each one is at a given time, drawn on whatever canvas you like.
  // All of an effect's particles are painted once, side by side on one small picture, and only
  // copied from there, which costs a graphics card next to nothing. (They used to be a piece of the
  // page each, moved by the browser: 160 stars had it blend the whole screen anew as often as the
  // monitor can show it.) W, H: the size in CSS pixels; D: how many real pixels one of those is.
  function gelFxParticles(cfg, W, H, D, makeCanvas, random) {
    var BASE = { petals: 40, leaves: 22, snow: 70, rain: 90, bubbles: 26, hearts: 22, sparkles: 30, stars: 90, embers: 40, fireflies: 30 };
    // Pictures a second each effect needs to look right; more only costs more
    var FPS = { petals: 24, leaves: 24, snow: 24, rain: 30, bubbles: 20, hearts: 20, sparkles: 20, stars: 12, embers: 24, fireflies: 15 };
    if (!cfg || !BASE[cfg.effect]) return null;
    var rnd = random || Math.random, sp = cfg.speed || 1, TAU = Math.PI * 2;
    var HEART = 'M12 21 3.6 12.9a5.3 5.3 0 0 1 0-7.6 5.2 5.2 0 0 1 7.4 0l1 1 1-1a5.2 5.2 0 0 1 7.4 0 5.3 5.3 0 0 1 0 7.6z';
    var SPARK = 'M12 0c.6 6.6 5.4 11.4 12 12-6.6.6-11.4 5.4-12 12-.6-6.6-5.4-11.4-12-12C6.6 11.4 11.4 6.6 12 0z';
    function rand(a, b) { return a + rnd() * (b - a); }
    function pick(list) { return list[Math.floor(rnd() * list.length)]; }
    function see(hex, a) {
      var h = String(hex).replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var n = parseInt(h, 16) || 0;
      return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
    }
    function ease(u) { return 0.5 - 0.5 * Math.cos(Math.PI * u); }
    // 0 to 1 over and over, and 0 to 1 and back
    function turn(t, dur, at) { var u = (t / dur + at) % 1; return u < 0 ? u + 1 : u; }
    function swing(t, dur, at) { var u = turn(t, dur * 2, at) * 2; return u < 1 ? u : 2 - u; }
    function mix(a, b, u) { return a + (b - a) * u; }
    function shape(g, d, s, color) { g.save(); g.translate(-s / 2, -s / 2); g.scale(s / 24, s / 24); g.fillStyle = color; g.fill(new Path2D(d)); g.restore(); }
    // A round light: its glow is the soft shadow of a dot that is itself far off the picture
    function dot(g, r, color, blur, spread, shadow) {
      if (blur) { g.save(); g.fillStyle = '#000'; g.shadowColor = shadow || color; g.shadowBlur = blur * D; g.shadowOffsetX = 4096; g.beginPath(); g.arc(-4096 / D, 0, r + spread, 0, TAU); g.fill(); g.restore(); }
      g.fillStyle = color; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
    }
    // A petal or a leaf: two curves that meet in two points
    function lens(g, w, h, flip) {
      g.save(); if (flip) g.scale(-1, 1); g.translate(-w / 2, -h / 2);
      g.beginPath(); g.ellipse(w, h, w, h, 0, Math.PI, Math.PI * 1.5); g.ellipse(0, 0, w, h, 0, 0, Math.PI / 2); g.closePath(); g.restore();
    }
    // One of each: how big its picture is, how it's painted, and where it is at time t (o: x, y, r
    // turned, sx and sy stretched, a how solid)
    var make = {
      petals: function () {
        var s = rand(10, 20), h = s * 0.72, c = pick(cfg.colors), c2 = pick(cfg.colors), x = rand(-0.1, 1) * W, dx = rand(80, 260), d = rand(9000, 17000) / sp, p = rnd();
        var amp = rand(14, 40), d2 = rand(1800, 3800) / sp, p2 = rnd(), r0 = rand(0, TAU), rot = rand(60, 160) * TAU / 360, a = rand(0.55, 0.95);
        return { w: s, h: h, paint: function (g) { var f = g.createLinearGradient(-s / 2, -h / 2, s / 2, h / 2); f.addColorStop(0, c); f.addColorStop(1, c2); g.fillStyle = f; lens(g, s, h); g.fill(); },
          at: function (t, o) { var u = turn(t, d, p), v = ease(swing(t, d2, p2)); o.x = x + s / 2 + dx * u + mix(-amp, amp, v); o.y = -30 + s / 2 + (H + 80) * u; o.r = r0 + rot * v; o.sx = Math.cos(v * 160 * TAU / 360); o.a = a; } };
      },
      leaves: function () {
        var s = rand(14, 26), h = s * 0.6, c = pick(cfg.colors), x = rand(-0.1, 1) * W, dx = rand(-60, 200), d = rand(11000, 19000) / sp, p = rnd();
        var amp = rand(25, 60), d2 = rand(2200, 4200) / sp, p2 = rnd(), r0 = rand(0, TAU), rot = rand(120, 300) * TAU / 360, a = rand(0.6, 0.95);
        return { w: s, h: h, paint: function (g) { g.fillStyle = c; lens(g, s, h, true); g.fill(); g.save(); lens(g, s, h, true); g.clip(); g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 4; g.translate(-0.5, -0.5); lens(g, s, h, true); g.stroke(); g.restore(); },
          at: function (t, o) { var u = turn(t, d, p), v = ease(swing(t, d2, p2)); o.x = x + s / 2 + dx * u + mix(-amp, amp, v); o.y = -40 + s / 2 + (H + 80) * u; o.r = r0 + rot * v; o.sx = Math.cos(v * 160 * TAU / 360); o.a = a; } };
      },
      snow: function () {
        var z = rnd(), s = 2 + z * 5, c = pick(cfg.colors), x = rand(-0.05, 1) * W, dx = rand(-40, 60), bend = dx / 2 + rand(-20, 20), d = (16000 - z * 7000) / sp, p = rnd(), a = 0.35 + z * 0.6, soft = z < 0.35;
        return { w: s + 6, h: s + 6, paint: function (g) { if (soft) { g.shadowColor = c; g.shadowBlur = 2 * D; g.shadowOffsetX = 4096; g.fillStyle = c; g.beginPath(); g.arc(-4096 / D, 0, s / 2, 0, TAU); g.fill(); } else dot(g, s / 2, c); },
          at: function (t, o) { var u = turn(t, d, p); o.x = x + s / 2 + (u < 0.5 ? bend * u * 2 : mix(bend, dx, u * 2 - 1)); o.y = -12 + s / 2 + (H + 24) * u; o.a = a; } };
      },
      rain: function () {
        var len = rand(40, 90), c = pick(cfg.colors), x = rand(-0.05, 1.05) * W, d = rand(650, 1200) / sp, p = rnd(), a = rand(0.25, 0.6);
        return { w: 1.5, h: len, paint: function (g) { var f = g.createLinearGradient(0, -len / 2, 0, len / 2); f.addColorStop(0, see(c, 0)); f.addColorStop(1, c); g.fillStyle = f; g.fillRect(-0.75, -len / 2, 1.5, len); },
          at: function (t, o) { var u = turn(t, d, p); o.x = x - (H + len) * 0.18 * u; o.y = -len / 2 - 10 + (H + len + 20) * u; o.r = 10 * TAU / 360; o.a = a; } };
      },
      bubbles: function () {
        var s = rand(6, 26), c = pick(cfg.colors), x = rnd() * W, dx = rand(-30, 30), d = rand(8000, 16000) / sp, p = rnd(), amp = rand(6, 18), d2 = rand(1600, 3000) / sp, p2 = rnd(), a = rand(0.35, 0.8);
        return { w: s, h: s, paint: function (g) { g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(-0.18 * s, -0.2 * s, 0.15 * s, 0, TAU); g.fill(); g.strokeStyle = c; g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, s / 2 - 0.75, 0, TAU); g.stroke(); },
          at: function (t, o) { var u = turn(t, d, p); o.x = x + s / 2 + dx * u + mix(-amp, amp, ease(swing(t, d2, p2))); o.y = H + s / 2 - (H + 80) * u; o.a = a; } };
      },
      hearts: function () {
        var s = rand(10, 22), c = pick(cfg.colors), x = rnd() * W, dx = rand(-60, 60), d = rand(10000, 18000) / sp, p = rnd(), d2 = rand(1800, 3200) / sp, p2 = rnd(), a = rand(0.5, 0.9);
        return { w: s, h: s, paint: function (g) { shape(g, HEART, s, c); },
          at: function (t, o) { var u = turn(t, d, p), v = ease(swing(t, d2, p2)); o.x = x + s / 2 + dx * u + mix(-12, 12, v); o.y = H + s / 2 - (H + 80) * u; o.r = mix(-14, 14, v) * TAU / 360; o.a = a; } };
      },
      sparkles: function () {
        var s = rand(8, 20), c = pick(cfg.colors), x = rnd() * W, y = rnd() * H, dx = rand(-30, 30), dy = rand(-40, 10), d = rand(1400, 3400) / sp, p = rnd(), d2 = rand(6000, 12000) / sp, p2 = rnd();
        return { w: s + 20, h: s + 20, paint: function (g) { g.shadowColor = c; g.shadowBlur = 8 * D; shape(g, SPARK, s, c); },
          at: function (t, o) { var u = ease(turn(t, d, p)), k = 1 - Math.abs(u * 2 - 1), v = ease(swing(t, d2, p2)); o.x = x + s / 2 + dx * v; o.y = y + s / 2 + dy * v; o.r = u * Math.PI / 2; o.sx = o.sy = Math.max(0.01, k); o.a = k; } };
      },
      stars: function (i) {
        if (i < 2) {
          // two shooting stars that cross now and then
          var x0 = rand(0.1, 0.7) * W, y0 = rand(0, 0.35) * H, d0 = rand(7000, 13000) / sp, p0 = rnd();
          return { w: 110, h: 1.5, shoots: function (t) { return turn(t, d0, p0) > 0.855; }, paint: function (g) { var f = g.createLinearGradient(-55, 0, 55, 0); f.addColorStop(0, see(cfg.colors[0], 0)); f.addColorStop(1, cfg.colors[0]); g.fillStyle = f; g.fillRect(-55, -0.75, 110, 1.5); },
            at: function (t, o) { var u = turn(t, d0, p0), go = u < 0.9 ? Math.max(0, (u - 0.86) / 0.04) * 0.2 : mix(0.2, 1, (u - 0.9) / 0.1); o.x = x0 + 55 + 300 * go; o.y = y0 + 160 * go; o.r = 28 * TAU / 360; o.a = u < 0.86 ? 0 : u < 0.9 ? (u - 0.86) / 0.04 : (1 - u) / 0.1; } };
        }
        var s = rand(1, 3.2), c = pick(cfg.colors), x = rnd() * W, y = rnd() * H, d = rand(1200, 4200) / sp, p = rnd();
        return { w: s + 14, h: s + 14, paint: function (g) { if (s > 2.4) dot(g, s / 2, c, 6, 1, cfg.colors[0]); else dot(g, s / 2, c); },
          at: function (t, o) { o.x = x + s / 2; o.y = y + s / 2; o.a = mix(0.15, 1, ease(swing(t, d, p))); } };
      },
      embers: function () {
        var s = rand(2, 4.5), c = pick(cfg.colors), x = rnd() * W, xs = [0, rand(-30, 30), rand(-60, 60), rand(-80, 80)], ys = [0, -H * 0.3, -H * 0.75, -H - 20], as = [0, 1, 0.6, 0], at = [0, 0.25, 0.7, 1], d = rand(6000, 12000) / sp, p = rnd(), d2 = rand(300, 900) / sp, p2 = rnd();
        return { w: s * 9, h: s * 9, paint: function (g) { dot(g, s / 2, c, s * 3, s); },
          at: function (t, o) { var u = turn(t, d, p), i = u < 0.25 ? 0 : u < 0.7 ? 1 : 2, v = (u - at[i]) / (at[i + 1] - at[i]); o.x = x + s / 2 + mix(xs[i], xs[i + 1], v); o.y = H + s / 2 + mix(ys[i], ys[i + 1], v); o.a = mix(as[i], as[i + 1], v) * mix(0.4, 1, swing(t, d2, p2)); } };
      },
      fireflies: function () {
        var s = rand(3, 6), c = pick(cfg.colors), x = rnd() * W, y = rand(0.05, 0.95) * H, pts = [], d = rand(14000, 26000) / sp, p = rnd(), d2 = rand(1600, 4200) / sp, p2 = rnd(), k;
        for (k = 0; k < 4; k++) pts.push([rand(-90, 90), rand(-70, 70)]);
        pts.push(pts[0]);
        return { w: s * 6, h: s * 6, paint: function (g) { dot(g, s / 2, c, s * 2, s / 2); },
          at: function (t, o) { var u = ease(turn(t, d, p)) * 4, i = Math.min(3, Math.floor(u)), v = u - i, w = ease(swing(t, d2, p2)); o.x = x + s / 2 + mix(pts[i][0], pts[i + 1][0], v); o.y = y + s / 2 + mix(pts[i][1], pts[i + 1][1], v); o.a = w < 0.5 ? mix(0.08, 1, w * 2) : mix(1, 0.25, w * 2 - 1); } };
      },
    };
    var area = Math.max(0.3, Math.min(1.8, (W * H) / (1280 * 800)));
    var count = Math.max(3, Math.round(BASE[cfg.effect] * (cfg.amount || 0.5) * area)), items = [], i, mw = 0, mh = 0;
    for (i = 0; i < count; i++) { items.push(make[cfg.effect](i)); mw = Math.max(mw, items[i].w); mh = Math.max(mh, items[i].h); }
    // The one small picture with all of them on it, each in its own box
    var cw = Math.ceil(mw * D) + 4, ch = Math.ceil(mh * D) + 4, cols = Math.max(1, Math.min(count, Math.floor(2048 / cw), Math.ceil(Math.sqrt(count * ch / cw))));
    var sheet = makeCanvas(); sheet.width = cols * cw; sheet.height = Math.ceil(count / cols) * ch;
    function paintSheet() {
      var g = sheet.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, sheet.width, sheet.height);
      for (var j = 0; j < count; j++) { g.save(); g.setTransform(D, 0, 0, D, (j % cols + 0.5) * cw, (Math.floor(j / cols) + 0.5) * ch); items[j].paint(g); g.restore(); }
    }
    paintSheet();
    var o = { x: 0, y: 0, r: 0, sx: 1, sy: 1, a: 1 }, w = cw / D, h = ch / D;
    return {
      count: count,
      repaint: paintSheet,
      fps: function (t) {
        if (cfg.smooth) return 60;
        if (cfg.effect === 'stars') for (var j = 0; j < 2; j++) if (items[j] && items[j].shoots(t)) return 30;
        return FPS[cfg.effect];
      },
      draw: function (ctx, t) {
        for (var j = 0; j < count; j++) {
          o.r = 0; o.sx = o.sy = 1;
          items[j].at(t, o);
          if (o.a < 0.01) continue;
          var c = Math.cos(o.r) * D, s = Math.sin(o.r) * D;
          ctx.globalAlpha = Math.min(1, o.a);
          ctx.setTransform(c * o.sx, s * o.sx, -s * o.sy, c * o.sy, o.x * D, o.y * D);
          ctx.drawImage(sheet, (j % cols) * cw, Math.floor(j / cols) * ch, cw, ch, -w / 2, -h / 2, w, h);
        }
        ctx.globalAlpha = 1;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      },
    };
  }

  // The particles on a canvas of their own over "layer", by their own clock: Gel's preview, the
  // island, and Spotify. (The animated wallpaper draws them itself, see desktop/live.js.) Nothing
  // runs while the page or the layer can't be seen.
  function gelFxEngine(layer, cfg) {
    var canvas = null, ctx = null, parts = null, timer = null, held = false, over = false, W = 0, H = 0;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function clear() { parts = null; if (canvas && canvas.parentNode !== null) { try { layer.removeChild(canvas); } catch (e) { /* gone */ } } canvas = null; }
    function build() {
      clear();
      W = layer.clientWidth || window.innerWidth; H = layer.clientHeight || window.innerHeight;
      if (reduce || !(W > 0 && H > 0)) return;
      var D = Math.min(2, window.devicePixelRatio || 1);
      parts = gelFxParticles(cfg, W, H, D, function () { return document.createElement('canvas'); });
      if (!parts) return;
      canvas = document.createElement('canvas');
      canvas.width = Math.round(W * D); canvas.height = Math.round(H * D);
      canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
      ctx = canvas.getContext('2d');
      canvas.addEventListener('contextrestored', function () { if (parts) parts.repaint(); });
      layer.appendChild(canvas);
    }
    function frame() {
      timer = null;
      if (over || held || document.hidden) return;
      // Not on show (another of Gel's sections is open): look again in a moment
      if (layer.clientWidth === 0) { timer = setTimeout(frame, 500); return; }
      if (layer.clientWidth && (Math.abs(layer.clientWidth - W) > 1 || Math.abs(layer.clientHeight - H) > 1)) build();
      if (!parts) return;
      var t = performance.now();
      timer = setTimeout(frame, 1000 / Math.min(cfg.most || 60, parts.fps(t)));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      parts.draw(ctx, t);
    }
    function go() { if (!timer && !over && !held && !document.hidden && !reduce) timer = setTimeout(frame, 33); }
    function halt() { clearTimeout(timer); timer = null; }
    function onVisibility() { if (document.hidden) halt(); else go(); }
    document.addEventListener('visibilitychange', onVisibility);
    build();
    if (parts || layer.clientWidth === 0) go();
    return {
      rebuild: function () { build(); go(); },
      pause: function () { held = true; halt(); },
      resume: function () { held = false; go(); },
      destroy: function () { over = true; halt(); document.removeEventListener('visibilitychange', onVisibility); clear(); },
    };
  }
  /* eslint-enable no-var */

  const api = { EFFECTS, defaultFx, sanitizeFx, autoColor, engineConfig, gelFxParticles, gelFxEngine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.Gel = root.Gel || {}).fx = api;
})(typeof window !== 'undefined' ? window : globalThis);
