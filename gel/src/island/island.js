// The island's page. The main process (desktop/island.js) sends what's playing, the volume, the
// island's settings and Gel's news; this page morphs the pill between its states:
//   idle-line / idle-hide   nothing playing
//   pill                    music: cover and moving bars
//   open                    hovered: the player
//   gel                     hovered, Gel tab: themes and the animated wallpaper
//   pop-*                   opens briefly by itself (song, volume, theme, update)
(function () {
  const api = window.islandApi;
  const dapi = window.desktopApi;
  const G = window.Gel || {};
  const D = G.desktop;
  const S = G.scenes;
  const A = G.desktopApply;
  if (!api) return;
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const stage = $('#stage');

  const CLOSE_MS = 350;
  const SONG_MS = 3000;
  const VOLUME_MS = 1500;
  const THEME_MS = 3000;
  const UPDATE_MS = 6000;
  const SHORTCUT_MS = 5000;
  const APPLY_AFTER_MS = 1200;

  const st = {
    settings: { idle: 'line', popups: { song: true, volume: true, gel: true } },
    media: { state: 'none' },
    mediaAt: 0,
    covers: {},
    started: false,
    volume: null,
    live: { on: false, paused: false },
    update: null,
    view: '',
    hover: false,
    popTimer: null,
    closeTimer: null,
    pending: null,
    applyTimer: null,
    applying: false,
    note: '',
  };

  // ---------- Saved Gel state (shared with Gel's Desktop section) ----------
  const load = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (_) { return fallback; } };
  const currentTheme = () => D.sanitizeTheme(load('gel.dt.current', null) || D.fromPreset(D.THEMES[0]));
  const savedThemes = () => (load('gel.dt.saved', []) || []).map(s => Object.assign(D.sanitizeTheme(s), { id: s.id })).filter(s => s.id);
  const settingsNow = () => D.sanitizeSettings(load('gel.dt.settings', null));

  // ---------- States ----------
  const hasMusic = () => st.media.state === 'playing' || st.media.state === 'paused';
  const restView = () => (hasMusic() ? 'pill' : (st.settings.idle === 'hide' ? 'idle-hide' : 'idle-line'));
  function setView(v) {
    st.view = v;
    stage.className = `stage ${v}${st.media.state === 'playing' ? ' playing' : ''}`;
    render();
    reportHit();
  }
  // Tell Gel where the pill is (its size for this state, and a little around it): Gel tracks
  // the pointer itself and lets clicks land here only while it's over this spot
  function reportHit() {
    const cs = getComputedStyle(stage);
    const w = parseFloat(cs.getPropertyValue('--w')) || 124;
    const h = parseFloat(cs.getPropertyValue('--h')) || 6;
    const x = (window.innerWidth - w) / 2;
    api.hit({ x: Math.round(x - 24), y: 0, width: Math.round(w + 48), height: Math.round(8 + h + 14) });
  }
  function clearPop() { if (st.popTimer) { clearTimeout(st.popTimer); st.popTimer = null; } }
  function rest() { if (!st.hover && !st.popTimer) setView(restView()); }
  function pop(view, ms) {
    if (st.hover || st.view === 'open' || st.view === 'gel') return;
    clearPop();
    setView(view);
    st.popTimer = setTimeout(() => { st.popTimer = null; rest(); }, ms);
  }

  // Hover opens it a bit; moving away closes it again (Gel says when the pointer is over it)
  api.onHover(h => {
    if (h && h.inside) {
      st.hover = true;
      clearTimeout(st.closeTimer);
      clearPop();
      if (st.view !== 'open' && st.view !== 'gel') setView(hasMusic() ? 'open' : 'gel');
    } else {
      st.hover = false;
      clearTimeout(st.closeTimer);
      st.closeTimer = setTimeout(() => { if (!st.hover) setView(restView()); }, CLOSE_MS);
    }
  });

  // ---------- Colour from the cover ----------
  function setAccent(hex) { document.documentElement.style.setProperty('--accent', hex); }
  function themeAccent() {
    const c = currentTheme().colors || {};
    return '#' + (c.accent || 'FF5FA2');
  }
  function accentFromCover(src) {
    if (!src) { setAccent(themeAccent()); return; }
    const img = new Image();
    img.onload = () => {
      try {
        const cv = document.createElement('canvas');
        cv.width = 16; cv.height = 16;
        const ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, 16, 16);
        const px = ctx.getImageData(0, 0, 16, 16).data;
        let best = null, bestScore = -1;
        for (let i = 0; i < px.length; i += 4) {
          const r = px[i], g = px[i + 1], b = px[i + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const sat = max ? (max - min) / max : 0;
          const score = sat * 0.7 + (max / 255) * 0.3 - (max < 60 ? 1 : 0);
          if (score > bestScore) { bestScore = score; best = [r, g, b]; }
        }
        if (best) {
          // Lift dark covers so the glow still shows against black
          const m = Math.max(...best);
          const k = m < 170 ? 170 / Math.max(m, 1) : 1;
          setAccent('#' + best.map(v => Math.min(255, Math.round(v * k)).toString(16).padStart(2, '0')).join(''));
        }
      } catch (_) { setAccent(themeAccent()); }
    };
    img.onerror = () => setAccent(themeAccent());
    img.src = src;
  }

  // ---------- What's playing ----------
  const coverOf = m => (m && m.key && st.covers[m.key]) || '';
  function appName(id) {
    const raw = String(id || '');
    const known = [[/spotify/i, 'Spotify'], [/msedge/i, 'Edge'], [/chrome/i, 'Chrome'], [/firefox/i, 'Firefox'], [/opera/i, 'Opera'], [/zunemusic|mediaplayer/i, 'Media Player'], [/vlc/i, 'VLC'], [/youtube/i, 'YouTube'], [/apple ?music|applemusic/i, 'Apple Music'], [/tidal/i, 'TIDAL'], [/deezer/i, 'Deezer']];
    for (const [re, name] of known) if (re.test(raw)) return name;
    const tail = raw.split('!').pop().split(/[\\/]/).pop().replace(/\.exe$/i, '');
    return tail.split('.').pop() || '';
  }
  function onMedia(m) {
    const before = st.media;
    if (m.cover && m.key) {
      st.covers[m.key] = `data:${m.cover.mime};base64,${m.cover.data}`;
      const keys = Object.keys(st.covers);
      if (keys.length > 8) delete st.covers[keys[0]];
    }
    st.media = m;
    st.mediaAt = Date.now();
    const newSong = m.key && m.key !== before.key;
    if (newSong || (m.state === 'none') !== (before.state === 'none')) accentFromCover(coverOf(m));
    if (newSong && st.started && m.state === 'playing' && st.settings.popups.song) { pop('pop-song', SONG_MS); return; }
    st.started = true;
    if (!st.hover && !st.popTimer) setView(restView());
    else setView(st.view);
  }
  function position() {
    const m = st.media;
    const dur = Number(m.duration) || 0;
    let pos = Number(m.position) || 0;
    if (m.state === 'playing') {
      const now = Date.now();
      const base = m.updated && m.updated <= now + 5000 && now - m.updated < 6 * 3600e3 ? m.updated : st.mediaAt;
      pos += (now - base) / 1000;
    }
    return { pos: dur ? Math.min(Math.max(pos, 0), dur) : Math.max(pos, 0), dur };
  }
  const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  function renderMusic() {
    const m = st.media;
    const src = coverOf(m);
    for (const img of $$('.cover')) { if (src) img.src = src; else img.removeAttribute('src'); }
    $('.face-open').classList.toggle('nothing', !hasMusic());
    $('.face-open .title').textContent = hasMusic() ? (m.title || 'Unknown song') : 'Nothing playing';
    const who = [m.artist, appName(m.app)].filter(Boolean).join(' · ');
    $('.face-open .sub').textContent = hasMusic() ? who : 'Play something and it shows up here';
    $('.ptitle').textContent = [m.title, m.artist].filter(Boolean).join(' — ');
    const can = m.can || {};
    $('[data-act="previous"]').disabled = can.previous === false;
    $('[data-act="next"]').disabled = can.next === false;
    $('[data-act="toggle"]').disabled = can.toggle === false;
    $('.bar').classList.toggle('seekable', !!can.seek);
    $('.t-music').disabled = !hasMusic();
    renderProgress();
  }
  function renderProgress() {
    const { pos, dur } = position();
    $('.t-now').textContent = clock(pos);
    $('.t-end').textContent = dur ? clock(dur) : '';
    $('.bar b').style.width = dur ? `${(pos / dur) * 100}%` : '0%';
  }
  setInterval(() => { if (st.view === 'open') renderProgress(); }, 500);

  $('.face-open').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled) {
      if (b.dataset.act === 'toggle') {
        st.media = Object.assign({}, st.media, { state: st.media.state === 'playing' ? 'paused' : 'playing', position: position().pos, updated: Date.now() });
        setView(st.view);
      }
      await api.control(b.dataset.act);
      return;
    }
    const bar = e.target.closest('.bar.seekable');
    if (bar) {
      const r = bar.getBoundingClientRect();
      const { dur } = position();
      if (dur) {
        const at = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * dur;
        st.media = Object.assign({}, st.media, { position: at, updated: Date.now() });
        renderProgress();
        await api.control('seek', at);
      }
    }
  });

  // ---------- Volume ----------
  function onVolume(v) {
    const before = st.volume;
    st.volume = v;
    renderVolume();
    if (before && (Math.abs(before.level - v.level) >= 0.01 || before.muted !== v.muted) && st.settings.popups.volume) {
      if (st.view === 'pop-volume') { clearPop(); st.popTimer = setTimeout(() => { st.popTimer = null; rest(); }, VOLUME_MS); } else pop('pop-volume', VOLUME_MS);
    }
  }
  function renderVolume() {
    const v = st.volume || { level: 0, muted: false };
    const face = $('.face-pop-volume');
    face.classList.toggle('muted', !!v.muted || v.level === 0);
    face.classList.toggle('low', v.level < 0.4);
    $('.vbar b').style.width = `${v.muted ? 0 : Math.round(v.level * 100)}%`;
    $('.vnum').textContent = v.muted ? 'Muted' : `${Math.round(v.level * 100)}%`;
  }

  // ---------- Gel: themes and the animated wallpaper ----------
  const swatches = th => (th && th.colors ? ['bg', 'deep', 'accent', 'accent2', 'ink'].map(k => th.colors[k]).filter(Boolean).slice(0, 5) : [])
    .map(c => `<i style="background:#${c}"></i>`).join('');
  function renderGel() {
    const th = st.pending || currentTheme();
    for (const el of $$('.sw')) el.innerHTML = swatches(th);
    $('.tname').textContent = th.name || 'Theme';
    $('.tnote').textContent = st.note;
    const live = st.live || {};
    $('[data-gel="live-pause"]').hidden = !live.on;
    $('[data-gel="live-pause"]').textContent = live.paused ? 'Play' : 'Pause';
    $('[data-gel="live-off"]').hidden = !live.on;
    $('[data-gel="live-on"]').hidden = !!live.on;
    const np = $('[data-gel="nowplaying"]');
    np.setAttribute('aria-checked', String(!!settingsNow().wallpaper.nowPlaying));
    np.disabled = !live.on || st.applying;
    for (const b of $$('[data-step], [data-gel="live-on"]')) b.disabled = st.applying;
  }
  function renderUpdate() {
    const v = st.update && st.update.version;
    $('.face-pop-update .ptext').innerHTML = `Gel <b>${v ? String(v).replace(/[^0-9a-z.\-]/gi, '') : ''}</b> is ready`;
  }
  function renderTheme() {
    const th = currentTheme();
    $('.face-pop-theme .ptext').innerHTML = '';
    const b = document.createElement('b');
    b.textContent = th.name;
    $('.face-pop-theme .ptext').append(b, document.createTextNode(' is on your desktop'));
  }

  // Painting is the same as the Desktop section's: one picture per screen shape
  const photos = {};
  function photoImage(id) {
    if (!id || !dapi || !dapi.photoData) return Promise.resolve(null);
    if (!photos[id]) {
      photos[id] = dapi.photoData(id).then(res => {
        if (!res || !res.ok) return null;
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([res.bytes], { type: res.mime }));
        return img.decode().then(() => img).catch(() => null);
      }).catch(() => null);
    }
    return photos[id];
  }
  async function renderPng(th, settings, width, height, particles) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const photo = await photoImage(th.photo);
    const w = settings.wallpaper;
    S.paint(canvas, th, { particles, amount: w.amount, words: w.words, photo, photoTint: w.photoTint });
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }
  async function applyTheme(theme, settings) {
    if (st.applying || !dapi) return;
    st.applying = true;
    st.note = 'Painting…';
    renderGel();
    try {
      if (document.fonts) await document.fonts.load('800 64px "Gel Display"').catch(() => {});
      let displays = [];
      try { displays = await dapi.displays(); } catch (_) { displays = []; }
      const payload = await A.buildPayload({ D, theme, settings, displays, render: (w, h, p) => renderPng(theme, settings, w, h, p) });
      st.note = 'Applying…';
      renderGel();
      const res = await dapi.apply(payload);
      if (res && res.ok) {
        localStorage.setItem('gel.dt.current', JSON.stringify(D.sanitizeTheme(theme)));
        localStorage.setItem('gel.dt.settings', JSON.stringify(settings));
        if (payload.wallpaper) { try { await dapi.setStartup(payload.wallpaper.motion === 'animated' && settings.wallpaper.startup); } catch (_) { /* not important */ } }
        await api.gel('applied');
        st.pending = null;
        st.note = 'Applied ✓';
        if (!hasMusic()) setAccent(themeAccent());
        renderTheme();
        if (!st.hover && st.settings.popups.gel) pop('pop-theme', THEME_MS);
      } else {
        st.note = (res && res.message) ? "Didn't apply" : "Didn't apply";
      }
    } catch (_) {
      st.note = "Didn't apply";
    } finally {
      st.applying = false;
      renderGel();
      setTimeout(() => { if (!st.applying) { st.note = ''; renderGel(); } }, 2500);
    }
  }

  $('.face-gel').addEventListener('click', async e => {
    const step = e.target.closest('[data-step]');
    if (step && !step.disabled) {
      const list = A.themeList({ D, saved: savedThemes() });
      st.pending = A.stepTheme(list, st.pending || currentTheme(), Number(step.dataset.step));
      st.note = '';
      renderGel();
      clearTimeout(st.applyTimer);
      st.applyTimer = setTimeout(() => { if (st.pending) applyTheme(st.pending, settingsNow()); }, APPLY_AFTER_MS);
      return;
    }
    const b = e.target.closest('[data-gel]');
    if (!b || b.disabled) return;
    const action = b.dataset.gel;
    if (action === 'live-on') {
      const s = settingsNow();
      s.wallpaper.on = true;
      s.wallpaper.motion = 'animated';
      await applyTheme(currentTheme(), s);
    } else if (action === 'nowplaying') {
      const s = settingsNow();
      s.wallpaper.nowPlaying = !s.wallpaper.nowPlaying;
      await applyTheme(currentTheme(), s);
    } else {
      const res = await api.gel(action);
      if (res && res.state) { st.live = res.state; renderGel(); }
    }
  });
  $('.face-pop-update').addEventListener('click', e => { if (e.target.closest('[data-gel="restart-update"]')) api.gel('restart-update'); });

  // ---------- The tabs ----------
  stage.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (go && !go.disabled) setView(go.dataset.go === 'open' && !hasMusic() ? 'gel' : go.dataset.go);
  });

  function render() {
    renderMusic();
    if (st.view === 'gel') renderGel();
  }

  // ---------- News from Gel ----------
  api.onUpdate(u => {
    if (!u) return;
    if (u.settings) { st.settings = u.settings; if (!st.hover && !st.popTimer) setView(restView()); }
    if (u.live) { st.live = u.live; renderGel(); }
    if (u.media) onMedia(u.media);
    if (u.volume) onVolume(u.volume);
  });
  api.onPopup(p => {
    if (!p) return;
    if (p.kind === 'update') { st.update = p.data; renderUpdate(); pop('pop-update', UPDATE_MS); }
    else if (p.kind === 'theme') { renderTheme(); pop('pop-theme', THEME_MS); }
    else if (p.kind === 'open') {
      // Ctrl+Alt+G: open the Gel tab for a few seconds. Clicks only stop going through once the
      // pointer is over it (hovering does that), so it never blocks what's under it.
      clearPop();
      setView('gel');
      st.popTimer = setTimeout(() => { st.popTimer = null; rest(); }, SHORTCUT_MS);
    }
  });

  api.ready().then(r => {
    if (r && r.settings) st.settings = r.settings;
    if (r && r.live) st.live = r.live;
    if (r && r.update && r.update.state === 'ready') st.update = r.update;
    setAccent(themeAccent());
    renderVolume();
    renderUpdate();
    setView(restView());
  }).catch(() => setView(restView()));
})();
