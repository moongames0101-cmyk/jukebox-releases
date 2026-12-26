// Gel's animated wallpaper page. Gel's main process opens it with its settings after the "#".
(function () {
  let cfg = {};
  try { cfg = JSON.parse(decodeURIComponent(location.hash.slice(1))) || {}; } catch (_) { cfg = {}; }
  const C = window.Gel.color;
  let paused = false;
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

  // ---------- The picture ----------
  // Everything that isn't the clock or the card is on one solid canvas: the picture with the slow
  // glow in it, the scene's own motion, the particles. One canvas that covers the screen is one
  // thing for the graphics card to copy, and only as often as something needs it: 15 pictures a
  // second for the scenes and the stars, 2 when only the glow drifts, none at all while a window
  // covers it. (Before, the browser blended the picture, a scene, a glow and up to 160 separate
  // stars over the whole screen, as often as the monitor can show it.)
  const stage = document.getElementById('stage');
  const ctx = stage.getContext('2d', { alpha: false });
  const base = document.createElement('canvas');  // the picture with the glow in it
  const smooth = !!cfg.smooth;                     // "Extra smooth" in the Wallpaper tab
  const pic = new Image();
  const startedAt = performance.now();
  const speed = cfg.speed || 1;
  const frames = { scene: 0, glow: 0, eq: 0 };
  let ready = false;
  let dpr = 1;
  function size() {
    dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(window.innerWidth * dpr)), h = Math.max(1, Math.round(window.innerHeight * dpr));
    if (stage.width === w && stage.height === h) return;
    stage.width = base.width = w; stage.height = base.height = h;
    // The lights are soft all over, so a sixth of the screen's size looks the same scaled up
    glowPic.width = Math.max(16, Math.ceil(window.innerWidth / 6)); glowPic.height = Math.max(16, Math.ceil(window.innerHeight / 6));
    startParticles();
    baseAt = -Infinity;
  }
  // Where the picture goes so that it fills the screen: [scale, x, y]
  function fit() {
    const nw = pic.naturalWidth, nh = pic.naturalHeight, k = Math.max(stage.width / nw, stage.height / nh);
    return [k, (stage.width - nw * k) / 2, (stage.height - nh * k) / 2];
  }

  // ---------- The slow glow ----------
  const glows = Array.isArray(cfg.glow) ? cfg.glow : [];
  const glowOn = !(cfg.drift === false || !glows.length);
  const glowPic = document.createElement('canvas');
  // Three lights that drift back and forth: size and place in vw/vh, how far they move, how much
  // they grow, seconds each way
  const BLOBS = [
    { size: 60, x: v => -12 * v.w, y: v => -22 * v.w, dx: 10, dy: 8, s: 1.15, p: 38 },
    { size: 46, x: v => 100 * v.w + 12 * v.w - 46 * v.w, y: v => 20 * v.h, dx: -8, dy: 12, s: 0.88, p: 44 },
    { size: 40, x: v => 30 * v.w, y: v => 100 * v.h + 24 * v.w - 40 * v.w, dx: -12, dy: -8, s: 1.18, p: 33 },
  ];
  const ease = u => 0.5 - 0.5 * Math.cos(Math.PI * u);
  const swing = (t, p) => { const k = (t / 1000 / p) % 2; return ease(k < 1 ? k : 2 - k); };
  const glowRgb = i => { const c = C.hexToRgb(glows[i % Math.max(1, glows.length)] || 'FF5FA2'); return `${c.r},${c.g},${c.b}`; };
  function drawGlow(t) {
    const g2 = glowPic.getContext('2d');
    const cw = glowPic.width, ch = glowPic.height;
    const v = { w: cw / 100, h: ch / 100 };
    g2.clearRect(0, 0, cw, ch);
    // Each light is laid over the others the way they're all laid over the picture
    g2.globalCompositeOperation = light ? 'source-over' : 'screen';
    BLOBS.forEach((b, i) => {
      const e = swing(t, b.p);
      const across = b.size * v.w;
      const r = (across / 2) * (1 + (b.s - 1) * e);
      const cx = b.x(v) + across / 2 + b.dx * e * v.w, cy = b.y(v) + across / 2 + b.dy * e * v.h;
      const g = g2.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(${glowRgb(i)},1)`);
      g.addColorStop(1, `rgba(${glowRgb(i)},0)`);
      g2.globalAlpha = light ? 0.22 : 0.32;
      g2.fillStyle = g;
      g2.fillRect(cx - r, cy - r, r * 2, r * 2);
    });
    g2.globalAlpha = 1;
  }
  // The picture with the glow in it. The lights drift a few pixels a second and are soft all over:
  // twice a second, no step can be seen.
  const BASE_MS = 500;
  let baseAt = -Infinity;
  function drawBase(now) {
    baseAt = now;
    frames.glow++;
    const b = base.getContext('2d', { alpha: false });
    const [k, x, y] = fit();
    b.imageSmoothingQuality = 'high';
    b.globalCompositeOperation = 'source-over';
    b.drawImage(pic, x, y, pic.naturalWidth * k, pic.naturalHeight * k);
    if (!glowOn) return;
    drawGlow(now - startedAt);
    b.globalCompositeOperation = light ? 'source-over' : 'screen';
    b.drawImage(glowPic, 0, 0, base.width, base.height);
  }

  // ---------- The scene's own motion (some scenes have moving parts: water, lights, rain...) ----------
  // Drawn over the picture with the same fit as the picture, so everything lines up.
  const SCENE_FPS = 15;
  let sceneMotion = null;
  function startScene() {
    try {
      const S = window.Gel && window.Gel.scenes;
      const pal = Array.isArray(cfg.palette) ? cfg.palette : null;
      if (!S || !cfg.scene || !pal || pal.length !== 5) return;
      const theme = { scene: cfg.scene, emblem: cfg.emblem || null, colors: { bg: pal[0], deep: pal[1], accent: pal[2], accent2: pal[3], ink: pal[4] } };
      sceneMotion = S.motion(theme, pic.naturalWidth, pic.naturalHeight);
    } catch (e) {
      sceneMotion = null;
      console.warn('scene motion could not start', e);
    }
  }
  function drawScene(now) {
    frames.scene++;
    const [k, x, y] = fit();
    ctx.save();
    ctx.setTransform(k, 0, 0, k, x, y);
    // a scene that can't draw stops moving; the picture stays
    try { sceneMotion.frame(ctx, (now - startedAt) * speed); } catch (e) { sceneMotion = null; console.warn('scene motion stopped', e); }
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- The particles (stars, petals, snow...) ----------
  const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let particles = null;
  function startParticles() {
    particles = !cfg.effect || cfg.effect === 'none' || still ? null : window.Gel.fx.gelFxParticles({
      effect: cfg.effect, amount: cfg.amount || 0.5, speed, smooth,
      colors: (cfg.colors && cfg.colors.length ? cfg.colors : ['FFFFFF']).map(hex),
    }, window.innerWidth, window.innerHeight, dpr, () => document.createElement('canvas'));
  }

  function draw(now) {
    if (!ready) return;
    if (now - baseAt >= BASE_MS && (glowOn || baseAt < 0)) drawBase(now);
    ctx.drawImage(base, 0, 0);
    if (sceneMotion) drawScene(now);
    if (particles) particles.draw(ctx, now - startedAt);
  }
  pic.onload = () => {
    ready = true;
    size();
    startScene();
    draw(performance.now());
    stage.classList.add('ready');
    wake();
  };
  // Another size of screen, or Windows' graphics starting afresh: everything is painted again
  function again() { if (!ready) return; size(); baseAt = -Infinity; if (particles) particles.repaint(); draw(performance.now()); }
  window.addEventListener('resize', again);
  stage.addEventListener('contextrestored', again);
  if (cfg.img) pic.src = cfg.img;

  // ---------- One clock for everything that moves ----------
  // Nothing runs while the wallpaper is paused, and the browser has nothing to redraw in between.
  let clockTimer2 = null;
  const eqBars = Array.from(document.querySelectorAll('.np-eq b'));
  const EQ = [[1, 0], [0.8, -0.35], [1.15, -0.6], [0.9, -0.15]];
  const EQ_FPS = 12;
  let eqOn = false;
  function drawEq(t) {
    frames.eq++;
    eqBars.forEach((b, i) => {
      const [dur, delay] = EQ[i];
      const u = (((t / 1000 - delay) % dur) + dur) % dur / dur;
      b.style.transform = `scaleY(${(0.3 + 0.7 * (0.5 - 0.5 * Math.cos(2 * Math.PI * u))).toFixed(3)})`;
    });
  }
  // OLED care: the picture drifts a few pixels over 20 minutes; a step every 2 seconds is too small to see
  const OLED = [[0, 0], [-0.5, 0.35], [0.3, 0.6], [0.5, -0.3], [0, 0]];
  let oledAt = -Infinity;
  function drawOled(t) {
    if (t - oledAt < 2000) return;
    oledAt = t;
    const k = (t / 1000 / 1200) % 1 * 4, i = Math.floor(k), f = k - i;
    const x = OLED[i][0] + (OLED[i + 1][0] - OLED[i][0]) * f, y = OLED[i][1] + (OLED[i + 1][1] - OLED[i][1]) * f;
    stage.style.transform = `scale(1.025) translate(${x.toFixed(3)}%, ${y.toFixed(3)}%)`;
  }
  // How many pictures a second what's moving now needs (0: nothing moves)
  function rate(t) {
    if (paused) return 0;
    let fps = 0;
    if (ready && sceneMotion) fps = smooth ? 30 : SCENE_FPS;
    if (ready && particles) fps = Math.max(fps, particles.fps(t));
    if (eqOn) fps = Math.max(fps, EQ_FPS);
    if (ready && glowOn) fps = Math.max(fps, 1000 / BASE_MS);
    if (cfg.oled) fps = Math.max(fps, 0.5);
    return fps;
  }
  let drawnAt = -Infinity;
  function frame() {
    clockTimer2 = null;
    const now = performance.now(), t = now - startedAt, fps = rate(t);
    if (!fps) return;
    clockTimer2 = setTimeout(frame, 1000 / fps);
    // The music bars alone move without the picture being painted again
    if (sceneMotion || particles || now - drawnAt >= BASE_MS - 20) { drawnAt = now; draw(now); }
    if (eqOn) drawEq(t);
    if (cfg.oled) drawOled(t);
    if (frostMoves() && now - frostAt >= frostEvery) drawFrost();
  }
  function wake() { if (!clockTimer2 && rate(0)) clockTimer2 = setTimeout(frame, 0); }

  let clockTimer = null;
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
  function progressEvery() {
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
    if (!eqOn) eqBars.forEach(b => { b.style.transform = 'scaleY(.3)'; });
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
    if (!wasOn) { drawFrost(); frostSoon(); }
    drawProgress();
    startProgress();
  }
  // The card's frosted glass, drawn by Gel from what's behind it (the picture, the moving scene and
  // the glow) about once a second, instead of the browser blurring whatever is behind the card on
  // every frame. Behind 22px of blur, a second's change can't be seen.
  let frost = null;
  let under = null;
  let frostTimer = null;
  let frostAt = -Infinity;
  function drawFrost() {
    if (np.hidden || !ready) return;
    frostAt = performance.now();
    if (!frost) { frost = document.createElement('canvas'); frost.className = 'np-frost'; np.prepend(frost); under = document.createElement('canvas'); }
    const r = np.getBoundingClientRect();
    const k = 0.5;
    const pad = 44;
    const cw = Math.max(1, Math.round(r.width * k)), ch = Math.max(1, Math.round(r.height * k));
    const uw = cw + Math.round(pad * 2 * k), uh = ch + Math.round(pad * 2 * k);
    if (frost.width !== cw || frost.height !== ch) { frost.width = cw; frost.height = ch; }
    if (under.width !== uw || under.height !== uh) { under.width = uw; under.height = uh; }
    // What's behind the card (and a little around it, so the blur's edges are right), not yet blurred
    const u = under.getContext('2d');
    u.drawImage(stage, (r.left - pad) * dpr, (r.top - pad) * dpr, (r.width + pad * 2) * dpr, (r.height + pad * 2) * dpr, 0, 0, uw, uh);
    const f = frost.getContext('2d');
    f.clearRect(0, 0, cw, ch);
    f.filter = `blur(${22 * k}px) saturate(1.4)`;
    f.drawImage(under, -pad * k, -pad * k, uw, uh);
    f.filter = 'none';
    const bg = C.hexToRgb(cfg.bg || '140F2B');
    f.fillStyle = `rgba(${bg.r},${bg.g},${bg.b},${light ? 0.62 : 0.58})`;
    f.fillRect(0, 0, cw, ch);
  }
  // Lanterns are bright and drift right behind the card, so a second's change would show
  const FROST_MS = { lanterns: 200 };
  const frostEvery = FROST_MS[cfg.scene] || 1000;
  const frostMoves = () => !!frost && !np.hidden && (!!sceneMotion || !!particles || glowOn);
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
    get frames() { return Object.assign({}, frames); },
    get particles() { return particles ? particles.count : 0; },
  };
  // The glow (and OLED care) move whether or not there's a scene or music
  wake();
})();
