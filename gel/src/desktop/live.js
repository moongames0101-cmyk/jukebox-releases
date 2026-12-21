// Gel's animated wallpaper page. Gel's main process opens it with its settings after the "#".
(function () {
  let cfg = {};
  try { cfg = JSON.parse(decodeURIComponent(location.hash.slice(1))) || {}; } catch (_) { cfg = {}; }
  const C = window.Gel.color;
  const hex = h => '#' + String(h || '000000').replace(/^#/, '');
  const light = cfg.bg ? C.luminance(cfg.bg) > 0.45 : false;
  document.body.style.background = hex(cfg.bg);
  document.documentElement.style.setProperty('--bg', hex(cfg.bg));
  document.body.classList.toggle('light', light);
  document.documentElement.style.setProperty('--ink', hex(cfg.clockInk || 'FFFFFF'));
  document.documentElement.style.setProperty('--glow', hex(cfg.clockGlow || 'FF5FA2'));
  const glowList = Array.isArray(cfg.glow) ? cfg.glow : [];
  document.documentElement.style.setProperty('--a1', hex(glowList[0] || cfg.clockGlow || 'FF5FA2'));
  document.documentElement.style.setProperty('--a2', hex(glowList[1] || glowList[0] || '9B6BFF'));

  // OLED care (from Gel's settings): see live.css
  if (cfg.oled) {
    document.body.classList.add('oled');
    const side = document.getElementById('side');
    const move = () => {
      side.style.setProperty('--ox', `${(Math.random() * 1.6 - 0.8).toFixed(2)}vmin`);
      side.style.setProperty('--oy', `${(Math.random() * 1.6 - 0.8).toFixed(2)}vmin`);
    };
    move();
    setInterval(move, 180000);
  }

  const pic = document.getElementById('pic');
  pic.addEventListener('load', () => { pic.classList.add('ready'); startScene(); });
  if (cfg.img) pic.src = cfg.img;

  // ---------- The scene's own motion (some scenes have moving parts: water, lights, rain...) ----------
  // Drawn over the picture with the same fit as the picture, so everything lines up.
  const sceneCanvas = document.getElementById('scene');
  let sceneMotion = null;
  const sceneStart = performance.now();
  let sceneFrames = 0;
  function startScene() {
    try {
      const S = window.Gel && window.Gel.scenes;
      const pal = Array.isArray(cfg.palette) ? cfg.palette : null;
      if (!S || !cfg.scene || !pal || pal.length !== 5) return;
      const theme = { scene: cfg.scene, emblem: cfg.emblem || null, colors: { bg: pal[0], deep: pal[1], accent: pal[2], accent2: pal[3], ink: pal[4] } };
      sceneMotion = S.motion(theme, pic.naturalWidth, pic.naturalHeight);
      if (!sceneMotion) return;
      sizeScene();
      window.addEventListener('resize', sizeScene);
      sceneCanvas.classList.add('ready');
      wake();
    } catch (e) {
      sceneMotion = null;
      console.warn('scene motion could not start', e);
    }
  }
  function sizeScene() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let w = Math.max(1, Math.round(window.innerWidth * dpr)), h = Math.max(1, Math.round(window.innerHeight * dpr));
    const k = Math.min(1, Math.sqrt((2560 * 1440) / (w * h)));
    w = Math.round(w * k); h = Math.round(h * k);
    if (sceneCanvas.width !== w || sceneCanvas.height !== h) { sceneCanvas.width = w; sceneCanvas.height = h; }
  }
  function drawScene(now) {
    sceneFrames++;
    const ctx = sceneCanvas.getContext('2d');
    const nw = pic.naturalWidth, nh = pic.naturalHeight;
    const cw = sceneCanvas.width, ch = sceneCanvas.height;
    const fit = Math.max(cw / nw, ch / nh);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.setTransform(fit, 0, 0, fit, (cw - nw * fit) / 2, (ch - nh * fit) / 2);
    ctx.save();
    try { sceneMotion.frame(ctx, (now - sceneStart) * (cfg.speed || 1)); } catch (e) {
      // a scene that can't draw stops moving; the picture stays
      sceneMotion = null;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      console.warn('scene motion stopped', e);
    }
    ctx.restore();
  }
  window.addEventListener('resize', () => { sizeGlow(); });

  // ---------- The slow glow behind everything ----------
  // How the page draws what moves. Gel's own way: everything that moves goes on one clock (30
  // frames a second at most, whatever the screen's refresh rate), the glow is one small picture
  // scaled up instead of three big layers the browser blends, and the card's frost is drawn by
  // Gel about once a second instead of the browser blurring behind it on every frame. The
  // browser's way ('css' / 'backdrop', and progress 'css') is kept for measuring the difference.
  const perf = Object.assign({ glow: 'canvas', eq: 'js', card: 'still', oled: 'js' }, cfg.perf || {});
  const glow = document.getElementById('glow');
  const glows = Array.isArray(cfg.glow) ? cfg.glow : [];
  const glowOn = !(cfg.drift === false || !glows.length);
  if (!glowOn) glow.hidden = true;
  const blobEls = Array.from(glow.querySelectorAll('i'));
  blobEls.forEach((el, i) => {
    el.style.background = `radial-gradient(closest-side, ${hex(glows[i % Math.max(1, glows.length)])}, transparent)`;
  });
  // The three lights drift back and forth (see live.css for the same thing done by the browser):
  // size and place in vw/vh, how far they move, how much they grow, seconds each way
  const BLOBS = [
    { size: 60, x: v => -12 * v.w, y: v => -22 * v.w, dx: 10, dy: 8, s: 1.15, p: 38 },
    { size: 46, x: v => 100 * v.w + 12 * v.w - 46 * v.w, y: v => 20 * v.h, dx: -8, dy: 12, s: 0.88, p: 44 },
    { size: 40, x: v => 30 * v.w, y: v => 100 * v.h + 24 * v.w - 40 * v.w, dx: -12, dy: -8, s: 1.18, p: 33 },
  ];
  const ease = u => 0.5 - 0.5 * Math.cos(Math.PI * u);
  const swing = (t, p) => { const k = (t / 1000 / p) % 2; return ease(k < 1 ? k : 2 - k); };
  let glowCanvas = null;
  let glowFrames = 0;
  let glowAt = -Infinity;
  if (glowOn && perf.glow !== 'css') {
    blobEls.forEach(el => { el.style.animation = 'none'; });
    if (perf.glow === 'canvas') {
      blobEls.forEach(el => { el.style.display = 'none'; });
      glowCanvas = document.createElement('canvas');
      glowCanvas.className = 'glow-canvas';
      glow.appendChild(glowCanvas);
    }
  }
  function sizeGlow() {
    if (!glowCanvas) return;
    // The lights are soft all over, so a sixth of the screen's size looks the same scaled up
    const w = Math.max(16, Math.ceil(window.innerWidth / 6)), h = Math.max(16, Math.ceil(window.innerHeight / 6));
    if (glowCanvas.width !== w || glowCanvas.height !== h) { glowCanvas.width = w; glowCanvas.height = h; }
  }
  sizeGlow();
  window.addEventListener('resize', sizeGlow);
  const glowRgb = i => { const c = C.hexToRgb(glows[i % Math.max(1, glows.length)] || 'FF5FA2'); return `${c.r},${c.g},${c.b}`; };
  function drawGlow(t) {
    glowFrames++;
    if (perf.glow === 'js') {
      BLOBS.forEach((b, i) => {
        const e = swing(t, b.p);
        if (blobEls[i]) blobEls[i].style.transform = `translate(${(b.dx * e).toFixed(3)}vw, ${(b.dy * e).toFixed(3)}vh) scale(${(1 + (b.s - 1) * e).toFixed(4)})`;
      });
      return;
    }
    const ctx = glowCanvas.getContext('2d');
    const cw = glowCanvas.width, ch = glowCanvas.height;
    const v = { w: cw / 100, h: ch / 100 };
    ctx.clearRect(0, 0, cw, ch);
    // Each light is laid over the others the way the page lays them over the picture
    ctx.globalCompositeOperation = light ? 'source-over' : 'screen';
    BLOBS.forEach((b, i) => {
      const e = swing(t, b.p);
      const size = b.size * v.w;
      const r = (size / 2) * (1 + (b.s - 1) * e);
      const cx = b.x(v) + size / 2 + b.dx * e * v.w, cy = b.y(v) + size / 2 + b.dy * e * v.h;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(${glowRgb(i)},1)`);
      g.addColorStop(1, `rgba(${glowRgb(i)},0)`);
      ctx.globalAlpha = light ? 0.22 : 0.32;
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    });
    ctx.globalAlpha = 1;
  }
  const glowMoves = () => glowOn && perf.glow !== 'css';

  // ---------- One clock for everything that moves ----------
  // The scene at 30 frames a second, the glow and the music bars at 15 when nothing else moves.
  // Nothing runs while the wallpaper is paused, and the browser has nothing to redraw in between.
  let clockTimer2 = null;
  const eqBars = Array.from(document.querySelectorAll('.np-eq b'));
  const EQ = [[1, 0], [0.8, -0.35], [1.15, -0.6], [0.9, -0.15]];
  // Each bar on its own layer, so moving it is only a move for the browser, never a repaint of the card
  if (perf.eq === 'js') eqBars.forEach(b => { b.style.animation = 'none'; b.style.willChange = 'transform'; b.style.transform = 'scaleY(.3)'; });
  let eqOn = false;
  let eqFrames = 0;
  function drawEq(t) {
    eqFrames++;
    eqBars.forEach((b, i) => {
      const [dur, delay] = EQ[i];
      const u = (((t / 1000 - delay) % dur) + dur) % dur / dur;
      b.style.transform = `scaleY(${(0.3 + 0.7 * (0.5 - 0.5 * Math.cos(2 * Math.PI * u))).toFixed(3)})`;
    });
  }
  // OLED care: the picture drifts a few pixels over 20 minutes; a step every 2 seconds is too small to see
  const OLED = [[0, 0], [-0.5, 0.35], [0.3, 0.6], [0.5, -0.3], [0, 0]];
  let oledAt = 0;
  function drawOled(t) {
    if (t - oledAt < 2000) return;
    oledAt = t;
    const k = (t / 1000 / 1200) % 1 * 4, i = Math.floor(k), f = k - i;
    const x = OLED[i][0] + (OLED[i + 1][0] - OLED[i][0]) * f, y = OLED[i][1] + (OLED[i + 1][1] - OLED[i][1]) * f;
    const tr = `scale(1.025) translate(${x.toFixed(3)}%, ${y.toFixed(3)}%)`;
    pic.style.transform = tr;
    sceneCanvas.style.transform = tr;
  }
  const oledMoves = () => !!cfg.oled && perf.oled === 'js';
  if (oledMoves()) { pic.style.animation = 'none'; sceneCanvas.style.animation = 'none'; pic.style.willChange = 'transform'; sceneCanvas.style.willChange = 'transform'; }
  function wants() { return !paused && (!!sceneMotion || glowMoves() || (perf.eq === 'js' && eqOn) || oledMoves()); }
  function frame() {
    clockTimer2 = null;
    if (!wants()) return;
    const now = performance.now();
    // The glow alone drifts a few pixels a second: 15 is plenty. The music bars get 30.
    const every = sceneMotion || (perf.eq === 'js' && eqOn) ? 1000 / 30 : glowMoves() ? 1000 / 15 : 2000;
    clockTimer2 = setTimeout(frame, every);
    const t = now - sceneStart;
    if (sceneMotion) drawScene(now);
    if (glowMoves() && (sceneMotion || now - glowAt >= 60)) { glowAt = now; drawGlow(t); }
    if (perf.eq === 'js' && eqOn) drawEq(t);
    if (oledMoves()) drawOled(t);
    if (frostMoves() && now - frostAt >= frostEvery) drawFrost();
  }
  function wake() { if (!clockTimer2 && wants()) clockTimer2 = setTimeout(frame, 0); }

  let engine = null;
  if (cfg.effect && cfg.effect !== 'none') {
    engine = window.Gel.fx.gelFxEngine(document.getElementById('fx'), {
      effect: cfg.effect,
      amount: cfg.amount || 0.5,
      speed: cfg.speed || 1,
      colors: (cfg.colors && cfg.colors.length ? cfg.colors : ['FFFFFF']).map(hex),
    });
  }

  let clockTimer = null;
  let paused = false;
  const clock = document.getElementById('clock');
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  function tick() {
    const now = new Date();
    document.getElementById('time').textContent = timeFmt.format(now);
    document.getElementById('date').textContent = dateFmt.format(now);
    clearTimeout(clockTimer);
    clockTimer = setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
  }
  if (cfg.clock) { clock.hidden = false; tick(); }

  // ---------- Now playing ----------
  const np = document.getElementById('np');
  const $id = id => document.getElementById(id);
  let song = null;
  let goneTimer = null;
  let progressTimer = null;
  let swapTimer = null;
  const APP_NAMES = [[/spotify/i, 'Spotify'], [/chrome/i, 'Chrome'], [/msedge|edge/i, 'Edge'], [/opera/i, 'Opera'], [/brave/i, 'Brave'],
    [/firefox/i, 'Firefox'], [/zunemusic|groove|media ?player/i, 'Media Player'], [/vlc/i, 'VLC'], [/itunes|applemusic|apple/i, 'Apple Music'],
    [/discord/i, 'Discord'], [/youtube/i, 'YouTube'], [/roblox/i, 'Roblox'], [/soundcloud/i, 'SoundCloud'], [/tidal/i, 'TIDAL'], [/deezer/i, 'Deezer']];
  function appName(id) {
    const s = String(id || '');
    const hit = APP_NAMES.find(([re]) => re.test(s));
    if (hit) return hit[1];
    const base = s.split('!').pop().split(/[\\/]/).pop().replace(/\.exe$/i, '').split('_')[0].split('.').pop();
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : 'Playing';
  }
  const fmt = sec => {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };
  function position() {
    if (!song) return 0;
    let p = song.position || 0;
    if (song.state === 'playing' && song.updated) p += Math.max(0, (Date.now() - song.updated) / 1000);
    return Math.min(song.duration || p, p);
  }
  // The bar grows in steps of under a pixel (not a CSS transition, which has the browser lay out and
  // repaint the card on every frame while a song plays)
  let lastPos = '';
  function drawProgress() {
    if (!song || !(song.duration > 0)) return;
    const p = position();
    $id('npFill').style.width = `${Math.min(100, (p / song.duration) * 100).toFixed(3)}%`;
    const pos = fmt(p);
    if (pos !== lastPos) { lastPos = pos; $id('npPos').textContent = pos; $id('npDur').textContent = fmt(song.duration); }
  }
  if (perf.progress === 'css') $id('npFill').style.transition = 'width .5s linear';
  function progressEvery() {
    if (perf.progress === 'css') return 500;
    const bar = $id('npFill').parentElement;
    const px = Math.max(60, (bar && bar.clientWidth) || 300);
    return Math.round(Math.max(100, Math.min(1000, (song.duration * 1000 * 0.75) / px)));
  }
  function startProgress() {
    clearInterval(progressTimer);
    if (song && song.state === 'playing' && song.duration > 0 && !paused) progressTimer = setInterval(drawProgress, progressEvery());
  }
  function coverGlow(img) {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 8;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, 8, 8);
      const d = ctx.getImageData(0, 0, 8, 8).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4;
      const hsl = C.rgbToHsl({ r: r / n, g: g / n, b: b / n });
      const vivid = C.hslToRgb({ h: hsl.h, s: Math.max(0.55, hsl.s), l: Math.min(0.65, Math.max(0.5, hsl.l)) });
      np.style.setProperty('--cover-glow', `rgb(${vivid.r},${vivid.g},${vivid.b})`);
    } catch (_) { np.style.removeProperty('--cover-glow'); }
  }
  function fill(m) {
    $id('npTitle').textContent = m.title || '';
    $id('npArtist').textContent = m.artist || m.album || '';
    $id('npArtist').hidden = !(m.artist || m.album);
    if (m.cover !== undefined) {
      const img = $id('npCover');
      img.classList.remove('ready');
      if (m.cover) {
        img.onload = () => { img.classList.add('ready'); coverGlow(img); };
        img.src = m.cover;
      } else {
        img.removeAttribute('src');
        np.style.removeProperty('--cover-glow');
      }
    }
  }
  function showSong(m) {
    clearTimeout(goneTimer);
    const changed = !song || song.key !== m.key;
    const wasOn = np.classList.contains('on');
    song = m;
    np.hidden = false;
    np.classList.toggle('paused', m.state !== 'playing');
    eqOn = m.state === 'playing';
    if (!eqOn && perf.eq === 'js') eqBars.forEach(b => { b.style.transform = 'scaleY(.3)'; });
    wake();
    np.classList.toggle('no-time', !(m.duration > 0));
    $id('npApp').textContent = m.state === 'playing' ? appName(m.app) : `Paused \u00b7 ${appName(m.app)}`;
    if (changed && wasOn) {
      np.classList.add('swap');
      clearTimeout(swapTimer);
      swapTimer = setTimeout(() => { fill(m); np.classList.remove('swap'); }, 320);
    } else if (changed || m.cover !== undefined) {
      fill(m);
    }
    requestAnimationFrame(() => np.classList.add('on'));
    if (!wasOn) frostSoon();
    drawProgress();
    startProgress();
  }
  // The card's frosted glass, drawn by Gel from what's behind it (the picture, the moving scene and
  // the glow) about once a second, instead of the browser blurring whatever is behind the card on
  // every frame (card 'still'). Behind 22px of blur, a second's change can't be seen.
  let frost = null;
  let under = null;
  let frostTimer = null;
  let frostAt = -Infinity;
  function drawFrost() {
    if (perf.card !== 'still' || np.hidden || !pic.naturalWidth) return;
    frostAt = performance.now();
    if (!frost) { frost = document.createElement('canvas'); frost.className = 'np-frost'; np.prepend(frost); np.classList.add('still'); under = document.createElement('canvas'); }
    const r = np.getBoundingClientRect();
    const k = 0.5;
    const pad = 44;
    const cw = Math.max(1, Math.round(r.width * k)), ch = Math.max(1, Math.round(r.height * k));
    const uw = cw + Math.round(pad * 2 * k), uh = ch + Math.round(pad * 2 * k);
    if (frost.width !== cw || frost.height !== ch) { frost.width = cw; frost.height = ch; }
    if (under.width !== uw || under.height !== uh) { under.width = uw; under.height = uh; }
    // What's behind the card (and a little around it, so the blur's edges are right), not yet blurred
    const u = under.getContext('2d');
    const W = window.innerWidth, H = window.innerHeight, nw = pic.naturalWidth, nh = pic.naturalHeight;
    const x0 = r.left - pad, y0 = r.top - pad, w0 = r.width + pad * 2, h0 = r.height + pad * 2;
    const fit = Math.max(W / nw, H / nh), ox = (W - nw * fit) / 2, oy = (H - nh * fit) / 2;
    u.globalCompositeOperation = 'source-over';
    u.globalAlpha = 1;
    u.clearRect(0, 0, uw, uh);
    u.drawImage(pic, (x0 - ox) / fit, (y0 - oy) / fit, w0 / fit, h0 / fit, 0, 0, uw, uh);
    if (sceneMotion && sceneCanvas.width) {
      const sx = sceneCanvas.width / W, sy = sceneCanvas.height / H;
      u.drawImage(sceneCanvas, x0 * sx, y0 * sy, w0 * sx, h0 * sy, 0, 0, uw, uh);
    }
    if (glowCanvas && glowCanvas.width) {
      const gx = glowCanvas.width / W, gy = glowCanvas.height / H;
      u.globalCompositeOperation = light ? 'source-over' : 'screen';
      u.drawImage(glowCanvas, x0 * gx, y0 * gy, w0 * gx, h0 * gy, 0, 0, uw, uh);
      u.globalCompositeOperation = 'source-over';
    }
    const ctx = frost.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    ctx.filter = `blur(${22 * k}px) saturate(1.4)`;
    ctx.drawImage(under, -pad * k, -pad * k, uw, uh);
    ctx.filter = 'none';
    const bg = C.hexToRgb(cfg.bg || '140F2B');
    ctx.fillStyle = `rgba(${bg.r},${bg.g},${bg.b},${light ? 0.62 : 0.58})`;
    ctx.fillRect(0, 0, cw, ch);
  }
  // Lanterns are bright and drift right behind the card, so a second's change would show
  const FROST_MS = { lanterns: 200 };
  const frostEvery = FROST_MS[cfg.scene] || 1000;
  const frostMoves = () => perf.card === 'still' && !!frost && !np.hidden && (!!sceneMotion || glowMoves());
  function frostSoon() { clearTimeout(frostTimer); frostTimer = setTimeout(drawFrost, 900); }
  window.addEventListener('resize', frostSoon);

  function hideSong() {
    eqOn = false;
    clearInterval(progressTimer);
    clearTimeout(goneTimer);
    // A short wait, so the card doesn't blink between songs
    goneTimer = setTimeout(() => { np.classList.remove('on'); song = null; }, 4000);
  }

  // Gel pauses the wallpaper while a game or a maximised window covers it, so it costs nothing then.
  window.gelLive = {
    pause(on) {
      if (paused === !!on) return;
      paused = !!on;
      for (const a of document.getAnimations()) { try { if (paused) a.pause(); else a.play(); } catch (_) { /* finished */ } }
      if (paused && clockTimer2) { clearTimeout(clockTimer2); clockTimer2 = null; }
      wake();
      if (cfg.clock && !paused) tick();
      clearInterval(progressTimer);
      if (!paused && song && song.state === 'playing' && song.duration > 0) { drawProgress(); startProgress(); }
    },
    media(m) {
      if (!cfg.showMedia) return;
      if (!m || !m.state || m.state === 'none' || m.state === 'closed' || !m.title) hideSong();
      else showSong(m);
    },
    get paused() { return paused; },
    get sceneMoving() { return !!sceneMotion && !paused; },
    get frames() { return { scene: sceneFrames, glow: glowFrames, eq: eqFrames }; },
    engine,
  };
  // The glow (and OLED care) move whether or not there's a scene or music
  wake();
})();
