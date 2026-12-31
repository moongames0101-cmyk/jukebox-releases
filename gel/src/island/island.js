// The island's page. The main process (desktop/island.js) sends what's playing, the volume, the
// island's settings and Gel's news; this page morphs the pill between its states:
//   idle-line / idle-hide   nothing playing
//   pill                    music: cover and moving bars
//   open                    hovered: the player
//   gel                     hovered, Gel tab: themes and the animated wallpaper
//   pop-*                   opens briefly by itself (song, volume, theme, update)
//   tb-rest                 as the taskbar, at rest: the time (and the song)
//   dock                    as the taskbar, hovered: Start, your apps, the clock, Windows' buttons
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
  // The dock is refreshed when Gel hears windows changed (dockChanged), and every 4 s anyway
  const DOCK_MS = 4000;
  const CLOCK_MS = 5000;
  const NOTE_MS = 5000;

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
    dock: { items: [], timer: null, busy: false, sig: '', hint: '', panel: '', pvFor: null, pvTimer: null, menuFor: null, drag: null },
    attnPop: false,
    notes: { items: [], burst: 0, unseen: false, clearedTo: 0 },
  };

  // ---------- Saved Gel state (shared with Gel's Desktop section) ----------
  const load = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (_) { return fallback; } };
  const currentTheme = () => D.sanitizeTheme(load('gel.dt.current', null) || D.fromPreset(D.THEMES[0]));
  const savedThemes = () => (load('gel.dt.saved', []) || []).map(s => Object.assign(D.sanitizeTheme(s), { id: s.id })).filter(s => s.id);
  const settingsNow = () => D.sanitizeSettings(load('gel.dt.settings', null));

  // ---------- States ----------
  const hasMusic = () => st.media.state === 'playing' || st.media.state === 'paused';
  const tbMode = () => !!st.settings.taskbar;
  const OPEN_VIEWS = ['open', 'gel', 'dock', 'notes', 'reply'];
  const restView = () => (tbMode() ? 'tb-rest' : hasMusic() ? 'pill' : (st.settings.idle === 'hide' ? 'idle-hide' : 'idle-line'));
  const hoverView = () => (tbMode() ? 'dock' : hasMusic() ? 'open' : 'gel');
  // How open each state is: going to a smaller one closes (quick, no bounce, a squish on landing),
  // going to a bigger one opens (the spring)
  const OPENNESS = { 'idle-line': 0, 'idle-hide': 0, pill: 1, 'tb-rest': 1, open: 3, gel: 3, dock: 3, notes: 3, reply: 3 };
  const openness = v => (v in OPENNESS ? OPENNESS[v] : v.startsWith('pop-') ? 2 : 1);
  const REST_VIEWS = ['idle-line', 'idle-hide', 'pill', 'tb-rest'];
  const FACE_FOR = { pill: 'face-pill', 'tb-rest': 'face-bar', dock: 'face-dock', open: 'face-open', gel: 'face-gel', notes: 'face-notes', reply: 'face-reply' };
  function setView(v) {
    if (v === 'dock' && !tbMode()) v = hasMusic() ? 'open' : 'gel';
    const was = st.view;
    st.view = v;
    const closing = openness(v) < openness(was);
    stage.className = `stage ${v}${st.media.state === 'playing' ? ' playing' : ''}${hasMusic() ? ' music' : ''}${tbMode() ? ' tb' : ''}`
      + `${closing ? ' closing' : ''}${v.startsWith('pop-') ? ' pop' : ''}${REST_VIEWS.includes(v) ? ' rest' : ''}`
      + `${v === 'dock' && st.dock.panel ? ` ${st.dock.panel}` : ''}`;
    if (v !== 'dock' && st.dock.panel) closePanel(false);
    const faceName = FACE_FOR[v] || (v.startsWith('pop-') ? `face-${v}` : '');
    for (const f of $$('.face')) f.classList.toggle('on', !!faceName && f.classList.contains(faceName));
    if (v === 'notes' && was !== 'notes') openNotes();
    if (v === 'dock' && was !== 'dock') {
      const d = $('.face-dock');
      d.classList.add('entering');
      clearTimeout(st.enterTimer);
      st.enterTimer = setTimeout(() => d.classList.remove('entering'), 1100);
    }
    if (v === 'dock') stage.style.setProperty('--w', `${dockWidth()}px`);
    else stage.style.removeProperty('--w');
    dockPolling(v === 'dock');
    syncFx();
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
  window.addEventListener('resize', reportHit); // (another screen, or becoming the taskbar)
  function clearPop() { if (st.popTimer) { clearTimeout(st.popTimer); st.popTimer = null; } }
  function rest() { if (!st.hover && !st.popTimer) setView(restView()); }
  function pop(view, ms) {
    if (st.hover || OPEN_VIEWS.includes(st.view)) return;
    // A notification keeps the island for its few seconds; a song or volume change waits
    if (st.view === 'pop-note' && st.popTimer) return;
    clearPop();
    setView(view);
    st.popTimer = setTimeout(() => { st.popTimer = null; rest(); }, ms);
  }

  // Hover opens it a bit; moving away closes it again (Gel says when the pointer is over it)
  api.onHover(h => {
    if (h && h.inside) {
      st.hover = true;
      clearTimeout(st.closeTimer);
      const wasNote = st.view === 'pop-note';
      clearPop();
      if (wasNote && !st.attnPop) setView('notes');
      else if (!OPEN_VIEWS.includes(st.view)) setView(hoverView());
    } else {
      st.hover = false;
      setPressed(false);
      clearTimeout(st.closeTimer);
      // A reply being written stays open until it's sent or you press Esc
      st.closeTimer = setTimeout(() => { if (!st.hover && st.view !== 'reply') setView(restView()); }, CLOSE_MS);
    }
  });

  // ---------- Colour from the cover ----------
  function setAccent(hex) { document.documentElement.style.setProperty('--accent', hex); }
  function themeAccent() {
    if (st.skin && st.skin.accent !== 'cover') return st.skin.accent;
    const c = currentTheme().colors || {};
    return '#' + (c.accent || 'FF5FA2');
  }
  function accentFromCover(src) {
    // Some island themes have their own glow colour; the rest take it from the album art
    if (!src || (st.skin && st.skin.accent !== 'cover')) { setAccent(themeAccent()); return; }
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
    for (const b of $$('[data-act="previous"]')) b.disabled = can.previous === false;
    for (const b of $$('[data-act="next"]')) b.disabled = can.next === false;
    for (const b of $$('[data-act="toggle"]')) b.disabled = can.toggle === false;
    $('.mtitle').textContent = [m.title, m.artist].filter(Boolean).join(' — ') || 'Unknown song';
    $('.face-dock').classList.toggle('nomusic', !hasMusic());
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

  async function control(act) {
    if (act === 'toggle') {
      st.media = Object.assign({}, st.media, { state: st.media.state === 'playing' ? 'paused' : 'playing', position: position().pos, updated: Date.now() });
      setView(st.view);
    }
    await api.control(act);
  }
  $('.face-open').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled) { await control(b.dataset.act); return; }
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
      if (document.fonts) await Promise.race([document.fonts.load('800 64px "Gel Display"').catch(() => {}), new Promise(r => setTimeout(r, 4000))]);
      let displays = [];
      try { displays = await dapi.displays(); } catch (_) { displays = []; }
      const payload = await A.buildPayload({ D, theme, settings, displays, render: (w, h, p) => renderPng(theme, settings, w, h, p) });
      st.note = 'Applying…';
      renderGel();
      const res = await dapi.apply(payload);
      if (res && res.ok) {
        localStorage.setItem('gel.dt.current', JSON.stringify(D.sanitizeTheme(theme)));
        localStorage.setItem('gel.dt.settings', JSON.stringify(settings));
        if (st.settings.skin === 'desktop') applySkin();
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

  // ---------- Motion ----------
  // Each face's pieces get their place in line, so they arrive one after another (island.css)
  for (const face of $$('.face')) {
    let i = 0;
    const mark = el => { el.classList.add('st'); el.style.setProperty('--i', String(i++)); };
    for (const child of face.children) {
      if (child.matches('.meta, .dock-foot')) for (const c of child.children) mark(c);
      else mark(child);
    }
  }
  // ---------- Island themes (src/lib/island-skins.js) ----------
  const K = window.Gel.islandSkins;
  let fxEngine = null;
  let fxKey = '';
  // A theme's particles drift inside the island only while it's open
  function syncFx() {
    const fx = st.skin && st.skin.fx;
    const want = !!fx && OPEN_VIEWS.includes(st.view) && window.Gel.fx;
    const key = want ? JSON.stringify(fx) : '';
    if (key === fxKey) return;
    if (fxEngine) { try { fxEngine.destroy(); } catch (_) { /* gone */ } fxEngine = null; }
    fxKey = key;
    if (want) {
      try { fxEngine = window.Gel.fx.gelFxEngine($('.skin-fx'), { effect: fx.effect, amount: 0.3, speed: 0.8, colors: fx.colors }); } catch (_) { fxEngine = null; }
    }
  }
  function applySkin() {
    const r = K.resolve(st.settings.skin, { theme: currentTheme(), custom: st.settings.custom, particleColors: D.particleColors });
    st.skin = r;
    for (const [k, v] of Object.entries(r.vars)) document.documentElement.style.setProperty(k, v);
    document.body.dataset.skin = r.id;
    fxKey = fxKey ? 'changed' : '';
    syncFx();
    accentFromCover(coverOf(st.media));
  }
  // Match my desktop follows the desktop theme when Gel's window (or the island) applies one
  window.addEventListener('storage', e => { if (e.key === 'gel.dt.current' && st.settings.skin === 'desktop') applySkin(); });

  // Calm motion, and OLED care: the island moves a few pixels every 3 minutes so nothing lit
  // stays on exactly the same pixels
  let shiftTimer = null;
  function shift() {
    stage.style.setProperty('--sx', `${Math.round(Math.random() * 6 - 3)}px`);
    stage.style.setProperty('--sy', `${Math.round(Math.random() * 2)}px`);
  }
  function applyMotion() {
    applySkin();
    document.body.classList.toggle('notch', !!st.settings.notch && !tbMode());
    document.body.classList.toggle('calm', st.settings.motion === 'calm');
    const oled = !!st.settings.oled;
    document.body.classList.toggle('oled', oled);
    if (oled && !shiftTimer) { shift(); shiftTimer = setInterval(shift, 180000); }
    if (!oled) {
      if (shiftTimer) { clearInterval(shiftTimer); shiftTimer = null; }
      stage.style.removeProperty('--sx');
      stage.style.removeProperty('--sy');
      document.body.classList.remove('away');
    }
  }

  // ---------- Scroll on the island for the volume ----------
  // Notches are added up and sent every 60 ms; the bar along the bottom shows the new level.
  let wheelSteps = 0;
  let wheelTimer = null;
  let hudTimer = null;
  function showHud(v) {
    const hud = $('.vhud');
    hud.querySelector('b').style.width = `${Math.round((v.muted ? 0 : v.level) * 100)}%`;
    hud.classList.toggle('muted', !!v.muted);
    hud.classList.add('on');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => hud.classList.remove('on'), 1200);
  }
  stage.addEventListener('wheel', e => {
    if (e.defaultPrevented || !OPEN_VIEWS.includes(st.view)) return;
    e.preventDefault();
    wheelSteps += e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
    if (wheelTimer) return;
    wheelTimer = setTimeout(async () => {
      wheelTimer = null;
      const step = wheelSteps;
      wheelSteps = 0;
      if (!step) return;
      let r = null;
      try { r = await api.volume({ step }); } catch (_) { r = null; }
      if (r && r.ok !== false && typeof r.level === 'number') { st.volume = { level: r.level, muted: !!r.muted }; showHud(st.volume); }
    }, 60);
  }, { passive: false });

  // ---------- Notifications ----------
  // Gel's main process reads Windows' list of notifications and sends each new one here with
  // its app's name, text and picture. Clicking one asks Gel to open its app, by number.
  function iconFor(n, box) {
    box.textContent = '';
    if (typeof n.icon === 'string' && DATA_ICON.test(n.icon)) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = n.icon;
      box.append(img);
    } else {
      box.textContent = (String(n.name || '').match(/[A-Za-z0-9]/) || ['•'])[0].toUpperCase();
    }
  }
  function ago(at) {
    const s = Math.max(0, Math.round((Date.now() - Number(at || 0)) / 1000));
    if (!at || s < 45) return 'now';
    if (s < 3600) return `${Math.round(s / 60)} min`;
    if (s < 86400) return `${Math.round(s / 3600)} h`;
    return new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  function setUnseen(on) {
    st.notes.unseen = on;
    for (const el of $$('.t-notes, .d-notes')) el.classList.toggle('has-unseen', on);
  }
  function renderNotePop() {
    const n = st.notes.items[0];
    if (!n) return;
    iconFor(n, $('.face-pop-note .nicon'));
    $('.face-pop-note .napp').textContent = n.name || 'An app';
    $('.face-pop-note .ntitle').textContent = n.title || n.name || 'Notification';
    $('.face-pop-note .nbody').textContent = n.body || '';
    const more = st.notes.burst - 1;
    const c = $('.ncount');
    c.textContent = more > 0 ? `+${more}` : '';
    c.classList.toggle('on', more > 0);
  }
  function renderNotes() {
    const list = $('.notes-list');
    const items = st.notes.items.filter(n => n.id > st.notes.clearedTo);
    list.textContent = '';
    items.slice(0, 10).forEach((n, i) => {
      const row = document.createElement('div');
      row.className = 'note';
      row.setAttribute('role', 'listitem');
      row.style.setProperty('--i', String(i));
      const open = document.createElement('button');
      open.className = 'note-open';
      open.dataset.note = String(n.id);
      const icon = document.createElement('span');
      icon.className = 'nicon';
      iconFor(n, icon);
      const meta = document.createElement('div');
      meta.className = 'nmeta';
      const app = document.createElement('span');
      app.className = 'napp';
      app.textContent = `${n.name || 'An app'} · ${ago(n.at)}`;
      const title = document.createElement('b');
      title.className = 'ntitle';
      title.textContent = n.title || n.name || 'Notification';
      const body = document.createElement('span');
      body.className = 'nbody';
      body.textContent = n.body || '';
      meta.append(app, title, body);
      open.append(icon, meta);
      row.append(open);
      if (n.canReply) {
        const rb = document.createElement('button');
        rb.className = 'note-reply';
        rb.dataset.reply = String(n.id);
        rb.textContent = 'Reply';
        row.append(rb);
      }
      list.append(row);
    });
    $('.face-notes').classList.toggle('empty', !items.length);
  }
  function addNote(n) {
    if (!n || typeof n.id !== 'number') return;
    st.notes.items = [n, ...st.notes.items.filter(x => x.id !== n.id)].slice(0, 20);
  }
  function onNote(n) {
    addNote(n);
    if (st.view === 'notes') { renderNotes(); return; }
    if (st.hover || OPEN_VIEWS.includes(st.view)) { setUnseen(true); return; }
    st.notes.burst = st.view === 'pop-note' && !st.attnPop ? st.notes.burst + 1 : 1;
    st.attnPop = false;
    renderNotePop();
    clearPop();
    setView('pop-note');
    st.popTimer = setTimeout(() => { st.popTimer = null; st.notes.burst = 0; rest(); }, NOTE_MS);
  }
  async function openNotes() {
    setUnseen(false);
    renderNotes();
    try {
      const r = await api.notes();
      if (r && r.ok && Array.isArray(r.items)) {
        for (const n of r.items.slice().reverse()) if (!st.notes.items.some(x => x.id === n.id)) addNote(n);
        st.notes.items.sort((a, b) => b.id - a.id);
        if (st.view === 'notes') renderNotes();
      }
    } catch (_) { /* the list shows what's known */ }
  }
  $('.face-notes').addEventListener('click', async e => {
    const rb = e.target.closest('[data-reply]');
    if (rb) { startReply(Number(rb.dataset.reply)); return; }
    const row = e.target.closest('[data-note]');
    if (row) { try { await api.openNote(Number(row.dataset.note)); } catch (_) { /* nothing to do */ } return; }
    if (e.target.closest('[data-notes-clear]')) {
      st.notes.clearedTo = st.notes.items.reduce((m, n) => Math.max(m, n.id), st.notes.clearedTo);
      renderNotes();
      return;
    }
    const k = e.target.closest('[data-key]');
    if (k) api.key(k.dataset.key);
  });
  // The list scrolls under the wheel; anywhere else on the island the wheel is the volume
  $('.notes-list').addEventListener('wheel', e => {
    const l = $('.notes-list');
    if (l.scrollHeight > l.clientHeight) { l.scrollTop += e.deltaY; e.preventDefault(); }
  }, { passive: false });

  // ---------- Replying ----------
  // You type on the island; Gel opens the chat in Discord, checks it's the right one, types it
  // there and presses Enter, then puts you back. The island only has the keyboard meanwhile.
  const REPLY_PROBLEMS = {
    closed: "Discord isn't open. Open it, then try again.",
    chat: "Gel couldn't find that chat in Discord, so nothing was sent.",
    focus: 'Something else came to the front, so nothing was sent.',
    typed: "It's typed in Discord but not sent: something came to the front. Press Enter there.",
    refused: "That one can't be replied to from here.",
  };
  const reply = { id: null, sending: false };
  const rinput = $('.rinput');
  function replyNote(text, kind) {
    const el = $('.rnote');
    el.textContent = text;
    el.classList.toggle('bad', kind === 'bad');
    el.classList.toggle('good', kind === 'good');
  }
  async function takeKeyboard() {
    try { await api.typing(true); } catch (_) { /* typing still works if the island has focus */ }
    setTimeout(() => rinput.focus(), 40);
  }
  function startReply(id) {
    const n = st.notes.items.find(x => x.id === id);
    if (!n || !n.canReply) return;
    reply.id = id;
    reply.sending = false;
    iconFor(n, $('.face-reply .nicon'));
    $('.face-reply .napp').textContent = n.name || 'Discord';
    $('.face-reply .ntitle').textContent = n.title || '';
    $('.face-reply .nbody').textContent = n.body || '';
    rinput.value = '';
    rinput.disabled = false;
    rinput.placeholder = `Reply to ${String(n.title || '').replace(/ \(.*\)$/, '') || 'them'}`;
    replyNote('Enter sends it in Discord. Esc to cancel.');
    setView('reply');
    takeKeyboard();
  }
  function endReply() {
    reply.id = null;
    reply.sending = false;
    try { api.typing(false); } catch (_) { /* nothing to give back */ }
    setView(st.hover ? 'notes' : restView());
  }
  $('.rform').addEventListener('submit', async e => {
    e.preventDefault();
    const text = rinput.value.trim();
    if (!text || reply.sending || reply.id === null) return;
    reply.sending = true;
    rinput.disabled = true;
    $('.rsend').disabled = true;
    replyNote('Sending in Discord…');
    let r = null;
    try { r = await api.reply(reply.id, text); } catch (_) { r = null; }
    $('.rsend').disabled = false;
    if (r && r.ok) {
      replyNote('Sent', 'good');
      setTimeout(() => { if (st.view === 'reply') { reply.id = null; reply.sending = false; setView(st.hover ? 'notes' : restView()); } }, 900);
      return;
    }
    reply.sending = false;
    rinput.disabled = false;
    replyNote((r && REPLY_PROBLEMS[r.reason]) || "That didn't send. Try again, or open Discord.", 'bad');
    takeKeyboard();
  });
  rinput.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); endReply(); } });
  // Clicking somewhere else with nothing written puts the reply away
  rinput.addEventListener('blur', () => { setTimeout(() => { if (st.view === 'reply' && !reply.sending && !rinput.value.trim() && document.activeElement !== rinput) endReply(); }, 150); });

  // ---------- As the taskbar: the dock ----------
  // Gel's main process lists the apps (pins in the taskbar's order, then other open apps) and
  // does the clicking; this page only shows them and sends their ids.
  const DATA_ICON = /^data:image\/(png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/;
  // Start, Search and Task view, a divider, then the apps (with a second divider between pinned
  // and other open apps). When they'd be wider than the island can go, every tile gets narrower.
  const TILE = 48;
  const TOOLS = 3;
  function dockWidth() {
    const items = st.dock.items;
    const pinned = items.some(i => i.pinned);
    const other = items.some(i => !i.pinned);
    const seps = 13 * (pinned && other ? 2 : 1);
    const max = Math.min(860, window.innerWidth - 40);
    const tiles = items.length + TOOLS;
    const tileW = Math.max(30, Math.min(TILE, Math.floor((max - 32 - seps) / tiles)));
    stage.style.setProperty('--tile', `${tileW}px`);
    const want = 32 + tiles * tileW + seps;
    return Math.round(Math.max(Math.min(600, max), Math.min(want, max)));
  }
  function tileFor(item, index = 0) {
    const b = document.createElement('button');
    b.className = `tile${item.running ? ' running' : ''}${item.front ? ' front' : ''}${item.attention ? ' attn' : ''}`;
    b.dataset.app = item.id;
    if (item.pinned) b.dataset.pinned = '1';
    b.style.setProperty('--i', String(index));
    const name = String(item.name || 'App');
    b.dataset.name = item.attention ? `${name} wants your attention` : item.count > 1 ? `${name} · ${item.count} windows` : name;
    b.setAttribute('aria-label', name);
    if (typeof item.icon === 'string' && DATA_ICON.test(item.icon)) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = item.icon;
      b.append(img);
    } else {
      const l = document.createElement('span');
      l.className = 'letter';
      l.textContent = (name.match(/[A-Za-z0-9]/) || ['•'])[0].toUpperCase();
      b.append(l);
    }
    const dot = document.createElement('i');
    dot.className = 'dot';
    b.append(dot);
    return b;
  }
  // A button is down on the island. Meanwhile Gel keeps it clickable, and the dock isn't redrawn:
  // a tile swapped for a new one between pressing and letting go would lose the click.
  let pressed = false;
  function setPressed(on) {
    if (on === pressed) return;
    pressed = on;
    api.press(on);
    if (!on) setTimeout(() => { if (!pressed && st.dock.waiting) { st.dock.waiting = false; renderDock(); } }, 0);
  }
  window.addEventListener('pointerdown', () => setPressed(true), true);
  for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => setPressed(false), true);
  window.addEventListener('pointermove', e => { if (pressed && !e.buttons) setPressed(false); }, true);
  window.addEventListener('blur', () => setPressed(false));

  function renderDock() {
    if (pressed) { st.dock.waiting = true; return; }
    const items = st.dock.items;
    const sig = JSON.stringify(items.map(i => [i.id, i.name, i.running, i.front, i.count, i.pinned, !!i.attention, i.icon ? i.icon.length : 0]));
    if (sig !== st.dock.sig) {
      st.dock.sig = sig;
      const box = $('.tiles');
      const keep = box.scrollLeft;
      box.textContent = '';
      let wasPinned = null;
      for (const item of items) {
        if (wasPinned === true && !item.pinned) {
          const sep = document.createElement('span');
          sep.className = 'sep';
          box.append(sep);
        }
        wasPinned = !!item.pinned;
        box.append(tileFor(item, box.children.length));
      }
      box.scrollLeft = keep;
    }
    if (st.view === 'dock') {
      const w = `${dockWidth()}px`;
      if (stage.style.getPropertyValue('--w') !== w) { stage.style.setProperty('--w', w); reportHit(); }
    }
  }
  async function loadDock() {
    if (st.dock.busy || !tbMode()) return;
    st.dock.busy = true;
    try {
      const r = await api.dock();
      if (r && r.ok && Array.isArray(r.items)) { st.dock.items = r.items; renderDock(); }
    } catch (_) { /* next time */ } finally { st.dock.busy = false; }
  }
  function dockPolling(on) {
    if (on && !st.dock.timer) {
      loadDock();
      st.dock.timer = setInterval(loadDock, DOCK_MS);
    } else if (!on && st.dock.timer) {
      clearInterval(st.dock.timer);
      st.dock.timer = null;
      setHint('');
    }
  }
  function setHint(text) {
    st.dock.hint = text;
    $('.hint').textContent = text;
    $('.face-dock').classList.toggle('naming', !!text);
  }
  const dock = $('.face-dock');
  dock.addEventListener('click', async e => {
    // The click that ends moving an app along the dock isn't a click on it
    if (st.dock.drag && st.dock.drag.moved && st.dock.drag.to != null) return;
    const m = e.target.closest('[data-m]');
    if (m) { await menuAction(m.dataset.m); return; }
    const pv = e.target.closest('[data-pv]');
    if (pv) { await previewAction(Number(pv.dataset.pv), !!e.target.closest('[data-pv-close]')); return; }
    if (st.dock.panel === 'mn') closePanel();
    if (e.target.closest('[data-tray]')) { api.tray(); return; }
    const tile = e.target.closest('[data-app]');
    if (tile) {
      closePanel();
      let r = null;
      try { r = await api.app(tile.dataset.app, 'click'); } catch (_) { r = null; }
      setTimeout(loadDock, r && r.gone ? 0 : 400);
      return;
    }
    const k = e.target.closest('[data-key]');
    if (k) { api.key(k.dataset.key); return; }
    if (e.target.closest('[data-peek]')) { api.peek(); return; }
    const act = e.target.closest('[data-act]');
    if (act && !act.disabled) { await control(act.dataset.act); return; }
    if (e.target.closest('[data-mini-open]')) setView('open');
  });
  // Middle-click: another window of that app
  dock.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
  dock.addEventListener('auxclick', async e => {
    if (e.button !== 1) return;
    const tile = e.target.closest('[data-app]');
    if (!tile) return;
    try { await api.app(tile.dataset.app, 'new'); } catch (_) { /* nothing to do */ }
    setTimeout(loadDock, 700);
  });
  $('.tiles').addEventListener('wheel', e => {
    const t = $('.tiles');
    if (t.scrollWidth > t.clientWidth) { t.scrollLeft += e.deltaY || e.deltaX; e.preventDefault(); }
  }, { passive: false });
  dock.addEventListener('mouseover', e => { const n = e.target.closest('[data-name]'); setHint(n ? n.dataset.name : ''); });
  dock.addEventListener('mouseleave', () => setHint(''));

  // ---------- Under the apps: window previews, or the right-click menu ----------
  // One panel opens under the apps row at a time; the island grows to show it
  function setPanel(kind) {
    st.dock.panel = kind;
    stage.classList.toggle('pv', kind === 'pv');
    stage.classList.toggle('mn', kind === 'mn');
    $('.previews').hidden = kind !== 'pv';
    $('.dmenu').hidden = kind !== 'mn';
    reportHit();
  }
  function closePanel(report = true) {
    clearTimeout(st.dock.pvTimer);
    st.dock.pvFor = null;
    st.dock.menuFor = null;
    st.dock.panel = '';
    stage.classList.remove('pv', 'mn');
    $('.previews').hidden = true;
    $('.dmenu').hidden = true;
    if (report) reportHit();
  }
  const itemOf = id => st.dock.items.find(i => i.id === id);

  // Hovering an open app shows a picture of each of its windows: click one to go to it, × to close it
  // The windows' names straight away, then their pictures once Windows has taken them
  async function showPreviews(id) {
    const still = () => st.view === 'dock' && st.dock.panel !== 'mn' && st.dock.pvWant === id;
    let r = null;
    try { r = await api.previews(id, false); } catch (_) { r = null; }
    if (!still()) return;
    if (!renderPreviews(id, r)) return;
    if (r.windows.every(w => w.thumb || w.minimized)) return;
    try { r = await api.previews(id, true); } catch (_) { r = null; }
    if (still() && st.dock.pvFor === id) renderPreviews(id, r);
  }
  function renderPreviews(id, r) {
    const wins = r && r.ok && Array.isArray(r.windows) ? r.windows : [];
    if (!wins.length) { if (st.dock.panel === 'pv') closePanel(); return false; }
    const box = $('.previews');
    // Filling in pictures: the same cards, so they don't animate in again
    const same = st.dock.pvFor === id && box.children.length === Math.min(wins.length, 12);
    if (same) {
      wins.slice(0, 12).forEach((w, i) => {
        const shot = box.children[i].querySelector('.pv-shot');
        if (typeof w.thumb === 'string' && DATA_ICON.test(w.thumb)) { shot.style.backgroundImage = `url("${w.thumb}")`; shot.textContent = ''; shot.classList.remove('waiting'); }
      });
      return true;
    }
    box.textContent = '';
    wins.slice(0, 12).forEach((w, i) => {
      const card = document.createElement('div');
      card.className = 'pv-card';
      card.dataset.pv = String(w.index);
      card.setAttribute('role', 'button');
      card.style.setProperty('--i', String(i));
      const title = String(w.title || itemOf(id)?.name || 'Window');
      card.dataset.name = title;
      const shot = document.createElement('div');
      shot.className = 'pv-shot';
      if (typeof w.thumb === 'string' && DATA_ICON.test(w.thumb)) shot.style.backgroundImage = `url("${w.thumb}")`;
      else shot.textContent = w.minimized ? 'Minimised' : '';
      if (!w.thumb && !w.minimized) shot.classList.add('waiting');
      const t = document.createElement('div');
      t.className = 'pv-title';
      t.textContent = title;
      const x = document.createElement('span');
      x.className = 'pv-close';
      x.dataset.pvClose = '1';
      x.dataset.name = `Close ${title}`;
      x.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
      card.append(shot, t, x);
      box.append(card);
    });
    st.dock.pvFor = id;
    setPanel('pv');
    return true;
  }
  function wantPreviews(id) {
    clearTimeout(st.dock.pvTimer);
    st.dock.pvWant = id;
    if (st.dock.panel === 'mn' || st.dock.drag) return;
    if (id && st.dock.panel === 'pv' && st.dock.pvFor === id) return;
    // Quick to switch once they're showing; a short wait first so passing over the dock doesn't flash them
    const wait = !id ? 320 : st.dock.panel === 'pv' ? 90 : 420;
    st.dock.pvTimer = setTimeout(() => { if (id) showPreviews(id); else if (st.dock.panel === 'pv') closePanel(); }, wait);
  }
  async function previewAction(index, close) {
    const id = st.dock.pvFor;
    if (!id || !Number.isInteger(index)) return;
    try { await api.app(id, close ? 'close' : 'focus', index); } catch (_) { /* nothing to do */ }
    if (!close) { closePanel(); setTimeout(loadDock, 300); return; }
    // Give the window a moment to close, then show what's left
    setTimeout(() => { loadDock(); if (st.dock.pvFor === id) { st.dock.pvWant = id; showPreviews(id); } }, 500);
  }
  dock.addEventListener('mouseover', e => {
    if (e.target.closest('.previews') || e.target.closest('.dmenu')) { clearTimeout(st.dock.pvTimer); return; }
    const tile = e.target.closest('[data-app]');
    const item = tile && itemOf(tile.dataset.app);
    wantPreviews(item && item.running ? item.id : null);
  });

  // Right-click an app: the things Windows' taskbar menu does
  function openMenu(id) {
    const item = itemOf(id);
    if (!item) return;
    clearTimeout(st.dock.pvTimer);
    const box = $('.dmenu');
    box.textContent = '';
    const name = document.createElement('span');
    name.className = 'm-name';
    name.textContent = item.name || 'App';
    box.append(name);
    const add = (action, text, danger) => {
      const b = document.createElement('button');
      b.dataset.m = action;
      b.textContent = text;
      if (danger) b.className = 'danger';
      b.setAttribute('role', 'menuitem');
      box.append(b);
    };
    add(item.running ? 'new' : 'click', item.running ? 'New window' : 'Open');
    add(item.pinned ? 'unpin' : 'pin', item.pinned ? 'Unpin' : 'Pin to the island');
    if (item.running) add('closeAll', item.count > 1 ? `Close all ${item.count} windows` : 'Close window', true);
    st.dock.menuFor = id;
    setPanel('mn');
    setHint('');
  }
  async function menuAction(action) {
    const id = st.dock.menuFor;
    closePanel();
    if (!id) return;
    try { await api.app(id, action); } catch (_) { /* nothing to do */ }
    setTimeout(loadDock, action === 'new' || action === 'click' ? 700 : 400);
  }
  dock.addEventListener('contextmenu', e => {
    e.preventDefault();
    const tile = e.target.closest('[data-app]');
    if (tile) openMenu(tile.dataset.app);
    else if (st.dock.panel === 'mn') closePanel();
  });

  // Drag a pinned app along the row to put it somewhere else
  const tilesBox = $('.tiles');
  tilesBox.addEventListener('pointerdown', e => {
    st.dock.drag = null; // whatever was left of an earlier one
    const tile = e.button === 0 && e.target.closest('[data-pinned]');
    if (!tile) return;
    st.dock.drag = { id: tile.dataset.app, tile, x: e.clientX, moved: false, to: null, pointer: e.pointerId };
  });
  function pinnedTiles() { return Array.from(tilesBox.querySelectorAll('[data-pinned]')); }
  function clearDropMarks() { for (const t of pinnedTiles()) t.classList.remove('drop-before', 'drop-after'); }
  tilesBox.addEventListener('pointermove', e => {
    const d = st.dock.drag;
    if (!d || e.pointerId !== d.pointer) return;
    // The button came up somewhere else: nothing is being dragged any more
    if (!(e.buttons & 1)) { d.to = null; endDrag(e); return; }
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < 10) return;
      d.moved = true;
      d.tile.classList.add('dragging');
      closePanel();
    }
    const tiles = pinnedTiles();
    const from = tiles.indexOf(d.tile);
    // The gap nearest the pointer, among the pinned apps
    let slot = tiles.length;
    for (let i = 0; i < tiles.length; i++) {
      const r = tiles[i].getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) { slot = i; break; }
    }
    clearDropMarks();
    if (slot === from || slot === from + 1) { d.to = null; return; }
    if (slot < tiles.length) tiles[slot].classList.add('drop-before');
    else tiles[tiles.length - 1].classList.add('drop-after');
    d.to = slot > from ? slot - 1 : slot;
    // Only now is it really being moved: up to here, letting go is still a click on the app
    if (!d.caught) { d.caught = true; try { tilesBox.setPointerCapture(e.pointerId); } catch (_) { /* fine without */ } }
  });
  async function endDrag(e) {
    const d = st.dock.drag;
    if (!d || d.done || (e && e.pointerId !== d.pointer)) return;
    d.done = true;
    d.tile.classList.remove('dragging');
    clearDropMarks();
    // The click that ends a drag isn't a click on the app; the next one is, whether or not
    // Windows has answered about the move yet
    setTimeout(() => { if (st.dock.drag === d) st.dock.drag = null; }, 0);
    if (d.moved && d.to != null) {
      try { await api.move(d.id, d.to); } catch (_) { /* stays where it was */ }
      st.dock.sig = '';
      loadDock();
    }
  }
  window.addEventListener('pointerup', endDrag); // (also when it's let go of beside the apps)
  window.addEventListener('pointercancel', e => { if (st.dock.drag) st.dock.drag.to = null; endDrag(e); });

  // An app that wants you (Windows flashes it): the island says which, and its tile pulses
  function onAttention(a) {
    if (!a || typeof a.name !== 'string') return;
    loadDock();
    if (st.hover || OPEN_VIEWS.includes(st.view) || (st.view === 'pop-note' && st.popTimer && !st.attnPop)) return;
    iconFor({ icon: a.icon, name: a.name }, $('.face-pop-note .nicon'));
    $('.face-pop-note .napp').textContent = a.name;
    $('.face-pop-note .ntitle').textContent = 'Wants your attention';
    $('.face-pop-note .nbody').textContent = 'Hover here to see it in your apps';
    const c = $('.ncount');
    c.textContent = '';
    c.classList.remove('on');
    clearPop();
    st.attnPop = true;
    setView('pop-note');
    st.popTimer = setTimeout(() => { st.popTimer = null; st.attnPop = false; rest(); }, NOTE_MS);
  }

  function renderClock() {
    const now = new Date();
    const t = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $('.bclock').textContent = t;
    $('.dclock').textContent = t;
    $('.ddate').textContent = now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  }
  setInterval(() => { if (tbMode()) renderClock(); }, CLOCK_MS);

  // ---------- The tabs ----------
  stage.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (go && !go.disabled) setView(go.dataset.go === 'open' && !hasMusic() ? 'gel' : go.dataset.go);
  });

  function render() {
    renderMusic();
    if (st.view === 'gel') renderGel();
    if (tbMode()) renderClock();
  }

  // ---------- News from Gel ----------
  api.onUpdate(u => {
    if (!u) return;
    if (u.settings) { st.settings = u.settings; applyMotion(); if (!st.hover && !st.popTimer) setView(restView()); }
    if (u.live) { st.live = u.live; renderGel(); }
    if (u.media) onMedia(u.media);
    if (u.volume) onVolume(u.volume);
    if (u.note) onNote(u.note);
    if (u.attention) onAttention(u.attention);
    if (u.dockChanged && st.view === 'dock') loadDock();
    if (typeof u.away === 'boolean') document.body.classList.toggle('away', u.away && !!st.settings.oled);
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
    if (r && r.settings) { st.settings = r.settings; applyMotion(); }
    if (r && r.live) st.live = r.live;
    if (r && r.update && r.update.state === 'ready') st.update = r.update;
    setAccent(themeAccent());
    renderVolume();
    renderUpdate();
    setView(restView());
  }).catch(() => setView(restView()));
})();
