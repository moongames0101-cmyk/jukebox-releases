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
  pic.addEventListener('load', () => pic.classList.add('ready'));
  if (cfg.img) pic.src = cfg.img;

  const glow = document.getElementById('glow');
  const glows = Array.isArray(cfg.glow) ? cfg.glow : [];
  if (cfg.drift === false || !glows.length) glow.hidden = true;
  Array.from(glow.children).forEach((el, i) => {
    el.style.background = `radial-gradient(closest-side, ${hex(glows[i % Math.max(1, glows.length)])}, transparent)`;
  });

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
  function drawProgress() {
    if (!song || !(song.duration > 0)) return;
    const p = position();
    $id('npFill').style.width = `${Math.min(100, (p / song.duration) * 100).toFixed(2)}%`;
    $id('npPos').textContent = fmt(p);
    $id('npDur').textContent = fmt(song.duration);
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
    drawProgress();
    clearInterval(progressTimer);
    if (m.state === 'playing' && m.duration > 0 && !paused) progressTimer = setInterval(drawProgress, 500);
  }
  function hideSong() {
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
      if (cfg.clock && !paused) tick();
      clearInterval(progressTimer);
      if (!paused && song && song.state === 'playing' && song.duration > 0) { drawProgress(); progressTimer = setInterval(drawProgress, 500); }
    },
    media(m) {
      if (!cfg.showMedia) return;
      if (!m || !m.state || m.state === 'none' || m.state === 'closed' || !m.title) hideSong();
      else showSong(m);
    },
    get paused() { return paused; },
    engine,
  };
})();
