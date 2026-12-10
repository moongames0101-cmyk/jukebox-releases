// Gel's animated wallpaper page. Gel's main process opens it with its settings after the "#".
(function () {
  let cfg = {};
  try { cfg = JSON.parse(decodeURIComponent(location.hash.slice(1))) || {}; } catch (_) { cfg = {}; }
  const C = window.Gel.color;
  const hex = h => '#' + String(h || '000000').replace(/^#/, '');
  const light = cfg.bg ? C.luminance(cfg.bg) > 0.45 : false;
  document.body.style.background = hex(cfg.bg);
  document.body.classList.toggle('light', light);
  document.documentElement.style.setProperty('--ink', hex(cfg.clockInk || 'FFFFFF'));
  document.documentElement.style.setProperty('--glow', hex(cfg.clockGlow || 'FF5FA2'));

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

  // Gel pauses the wallpaper while a game or a maximised window covers it, so it costs nothing then.
  window.gelLive = {
    pause(on) {
      if (paused === !!on) return;
      paused = !!on;
      for (const a of document.getAnimations()) { try { if (paused) a.pause(); else a.play(); } catch (_) { /* finished */ } }
      if (cfg.clock && !paused) tick();
    },
    get paused() { return paused; },
    engine,
  };
})();
