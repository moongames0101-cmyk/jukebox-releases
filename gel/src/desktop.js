// Gel's Desktop side: a wallpaper painted in your theme (still or animated), a glass taskbar,
// and Windows' own dark mode and accent colour. The main process does the Windows work
// (desktop/ipc.js); this file is the window.
(function () {
  const ui = window.Gel && window.Gel.ui;
  if (!ui) return;
  const { toast, react, escapeHtml } = ui;
  const C = window.Gel.color;
  const D = window.Gel.desktop;
  const S = window.Gel.scenes;
  const FX = window.Gel.fx;
  const A = window.Gel.desktopApply;
  const api = window.desktopApi || mockApi();
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const hex = h => '#' + h;

  // ---------- State ----------
  const loadJSON = (key, fallback) => {
    try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (_) { return fallback; }
  };
  const state = {
    theme: D.sanitizeTheme(loadJSON('gel.dt.current', null) || D.fromPreset(D.THEMES[0])),
    settings: D.sanitizeSettings(loadJSON('gel.dt.settings', null)),
    saved: (loadJSON('gel.dt.saved', []) || []).map(s => Object.assign(D.sanitizeTheme(s), { id: s.id })).filter(s => s.id),
    status: null,
    applying: false,
    photos: {},
    opened: false,
    displays: [],
    media: null,
    island: null,
  };
  if (!loadJSON('gel.dt.current', null)) state.theme = D.fromPreset(D.THEMES[0]);

  let persistTimer = null;
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      try {
        localStorage.setItem('gel.dt.current', JSON.stringify(state.theme));
        localStorage.setItem('gel.dt.settings', JSON.stringify(state.settings));
      } catch (_) { /* not important */ }
    }, 200);
  }
  function persistSaved() {
    try { localStorage.setItem('gel.dt.saved', JSON.stringify(state.saved)); } catch (_) { toast('Gel ran out of room to save more themes.', true); }
  }

  // ---------- Your own pictures ----------
  function photoImage(id) {
    if (!id) return Promise.resolve(null);
    if (!state.photos[id]) {
      state.photos[id] = api.photoData(id).then(res => {
        if (!res || !res.ok) return null;
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([res.bytes], { type: res.mime }));
        return img.decode().then(() => img).catch(() => null);
      }).catch(() => null);
    }
    return state.photos[id];
  }
  const loadedPhoto = {};
  function photoNow(id, then) {
    if (!id) return null;
    if (loadedPhoto[id]) return loadedPhoto[id];
    photoImage(id).then(img => { if (img) { loadedPhoto[id] = img; if (then) then(); } });
    return null;
  }

  // ---------- Painting ----------
  let fontsReady = null;
  const ensureFonts = () => {
    if (!fontsReady) fontsReady = document.fonts ? Promise.race([document.fonts.load('800 64px "Gel Display"').catch(() => {}), new Promise(r => setTimeout(r, 4000))]) : Promise.resolve();
    return fontsReady;
  };

  function paintOpts(th, particles) {
    const w = state.settings.wallpaper;
    return { particles, amount: w.amount, words: w.words, photo: photoNow(th.photo, schedulePaint), photoTint: w.photoTint };
  }

  function sizeCanvas(canvas, el) {
    const r = el.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(160, Math.round(r.width * dpr)), h = Math.max(90, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  // ---------- Theme cards ----------
  const taskbarRgba = (th, st) => {
    const plan = D.taskbarPlan(th, st);
    const c = C.hexToRgb(plan.color.slice(0, 6));
    const a = st.taskbar.glass ? parseInt(plan.color.slice(6), 16) / 255 : 0.85;
    return st.taskbar.glass ? `rgba(${c.r},${c.g},${c.b},${a.toFixed(2)})` : (D.isLight(th.colors) ? 'rgba(240,240,244,.9)' : 'rgba(28,28,32,.9)');
  };

  function cardHtml(th, attr, pressed, small) {
    return `<button class="chip dt-chip" ${attr} aria-pressed="${pressed}" title="${escapeHtml(small)}" style="--c-accent:${hex(th.colors.accent)}">
        <span class="dt-card"><canvas width="320" height="180"></canvas><span class="dt-card-bar" style="background:${taskbarRgba(th, state.settings)}"><i></i><i style="background:${hex(th.colors.accent)}"></i><i></i><i></i></span></span>
        <span class="chip-label"><span class="chip-name">${escapeHtml(th.name)}</span><small>${escapeHtml(small)}</small></span>
      </button>`;
  }
  // Pictures are painted a few at a time, so opening a long list never stutters
  const paintQueue = [];
  let paintTimer = 0;
  function queuePaint(key, job) {
    const i = paintQueue.findIndex(q => q.key === key);
    if (i >= 0) paintQueue.splice(i, 1);
    paintQueue.push({ key, job });
    if (!paintTimer) paintTimer = requestAnimationFrame(runPaints);
  }
  function runPaints() {
    paintTimer = 0;
    const until = performance.now() + 12;
    while (paintQueue.length && performance.now() < until) {
      const { job } = paintQueue.shift();
      try { job(); } catch (e) { console.warn('could not paint a picture', e); }
    }
    if (paintQueue.length) paintTimer = requestAnimationFrame(runPaints);
  }
  function paintCards(root, list) {
    root.querySelectorAll('.dt-card canvas').forEach((cv, i) => {
      const th = list[i];
      if (!th) return;
      queuePaint(cv, () => {
        if (!cv.isConnected) return;
        S.paint(cv, th, { particles: th.effect !== 'none', amount: 0.5, photo: photoNow(th.photo, () => paintCards(root, list)), photoTint: state.settings.wallpaper.photoTint });
      });
    });
  }

  function renderGallery() {
    const sel = state.theme.savedId || state.theme.presetId;
    const groups = D.GROUPS.map(g => {
      const list = D.THEMES.filter(p => p.group === g.id);
      return `<h3 class="group-title">${escapeHtml(g.name)}</h3>
        <div class="swatchbook" data-dt-group="${g.id}">${list.map(p => cardHtml(D.fromPreset(p), `data-dt-preset="${p.id}"`, !state.theme.savedId && sel === p.id, p.blurb)).join('')}</div>`;
    }).join('');
    $('#dtGallery').innerHTML = groups;
    D.GROUPS.forEach(g => paintCards($(`[data-dt-group="${g.id}"]`), D.THEMES.filter(p => p.group === g.id).map(D.fromPreset)));
    $('#dtSaved').innerHTML = state.saved.map(s => `<div class="chip-wrap">
        ${cardHtml(s, `data-dt-saved="${s.id}"`, state.theme.savedId === s.id, sceneName(s.scene))}
        <button class="chip-delete" data-dt-delete="${s.id}" aria-label="Delete ${escapeHtml(s.name)}"><svg><use href="#i-x"/></svg></button>
      </div>`).join('');
    paintCards($('#dtSaved'), state.saved);
    $('#dtSavedEmpty').hidden = state.saved.length > 0;
  }
  const sceneName = id => (D.SCENES.find(s => s.id === id) || D.SCENES[0]).name;

  // ---------- Wallpaper tab ----------
  function renderScenes() {
    const th = state.theme;
    $('#dtScenes').innerHTML = D.SCENES.map(sc => `<button class="dt-scene" role="radio" aria-checked="${th.scene === sc.id}" data-dt-scene="${sc.id}" title="${escapeHtml(sc.blurb)}">
        <canvas width="224" height="126"></canvas><span>${escapeHtml(sc.name)}</span>
      </button>`).join('');
    paintScenes();
  }
  let sceneTimer = null;
  function paintScenes() {
    clearTimeout(sceneTimer);
    sceneTimer = setTimeout(() => {
      const th = state.theme;
      $$('#dtScenes .dt-scene').forEach(b => {
        const sc = b.dataset.dtScene;
        const cv = b.querySelector('canvas');
        if (sc === 'photo' && !th.photo) {
          const ctx = cv.getContext('2d');
          ctx.fillStyle = 'rgba(255,255,255,.05)';
          ctx.clearRect(0, 0, cv.width, cv.height);
          ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.fillStyle = 'rgba(255,255,255,.55)';
          ctx.font = '600 40px "Gel Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('+', cv.width / 2, cv.height / 2);
          return;
        }
        const look = Object.assign({}, th, { scene: sc, mascot: false });
        queuePaint(cv, () => {
          if (cv.isConnected) S.paint(cv, look, { particles: false, photo: photoNow(th.photo, paintScenes), photoTint: state.settings.wallpaper.photoTint });
        });
      });
    }, 60);
  }

  function renderFxPills() {
    const names = Object.fromEntries(FX.EFFECTS.map(e => [e.id, e.name]));
    $('#dtFx').innerHTML = D.EFFECTS.map(id => `<button class="dt-pill" role="radio" aria-checked="${state.theme.effect === id}" data-dt-fx="${id}">${escapeHtml(names[id] || id)}</button>`).join('');
  }

  function renderWallpaperControls() {
    const w = state.settings.wallpaper;
    const th = state.theme;
    $('#dtWallOn').checked = w.on;
    $('#dtWallBits').classList.toggle('dimmed', !w.on);
    $$('[data-dt-motion]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtMotion === w.motion)));
    const animated = w.motion === 'animated';
    $$('[data-dt-anim]').forEach(el => { el.hidden = !animated; });
    $('#dtMotionHelp').textContent = animated
      ? 'Particles drift, the glow moves slowly and a clock can tick, behind your desktop icons. It runs while Gel is open (Gel can start with Windows), and pauses behind games. This is new: if it doesn\u2019t appear behind your icons, choose Still picture.'
      : 'A picture painted at your screen’s size. It stays even when Gel is closed.';
    $('#dtAmount').value = w.amount;
    $('#dtAmountOut').textContent = `${Math.round(w.amount * 100)}%`;
    $('#dtSpeed').value = w.speed;
    $('#dtSpeedOut').textContent = `${w.speed.toFixed(1)}×`;
    if (document.activeElement !== $('#dtWords')) $('#dtWords').value = w.words;
    $('#dtEmblem').checked = !!th.emblem;
    $('#dtMascot').checked = th.mascot;
    $('#dtClock').checked = w.clock;
    $('#dtSceneMotion').checked = w.sceneMotion;
    $('#dtSmooth').checked = w.smooth;
    $('#dtNowPlaying').checked = w.nowPlaying;
    renderScreens();
    $('#dtPause').checked = w.pauseCovered;
    $('#dtStartup').checked = w.startup;
    $('#dtPhotoWrap').hidden = th.scene !== 'photo';
    $('#dtTintWrap').hidden = th.scene !== 'photo';
    $('#dtTint').value = w.photoTint;
    $('#dtTintOut').textContent = `${Math.round(w.photoTint * 100)}%`;
    const thumb = $('#dtPhotoThumb');
    const img = photoNow(th.photo, renderWallpaperControls);
    thumb.style.backgroundImage = img ? `url("${img.src}")` : '';
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('#dtReduceNote').hidden = !(animated && reduce);
    $$('#dtFx [data-dt-fx]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtFx === th.effect)));
    $$('#dtScenes [data-dt-scene]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtScene === th.scene)));
  }

  // Which screen shows the now-playing card
  const screenName = (d, i) => d.label || `Screen ${i + 1}`;
  function renderScreens() {
    const w = state.settings.wallpaper;
    const list = state.displays;
    const field = $('#dtNpScreenField');
    const show = w.motion === 'animated' && w.nowPlaying && list.length > 1;
    field.hidden = !show;
    if (!show) return;
    const known = w.nowPlayingScreen === 'all' || list.some(d => d.id === w.nowPlayingScreen);
    $('#dtNpScreens').innerHTML = [`<button role="radio" data-dt-screen="all" aria-checked="${w.nowPlayingScreen === 'all'}">All screens</button>`]
      .concat(list.map((d, i) => `<button role="radio" data-dt-screen="${escapeHtml(d.id)}" aria-checked="${w.nowPlayingScreen === d.id}">${i + 1}. ${escapeHtml(screenName(d, i))}<small>${d.primary ? 'Main screen' : `${d.width}\u00d7${d.height}`}</small></button>`))
      .join('');
    const help = $('#dtNpScreenHelp');
    help.querySelector('.dt-missing') && help.querySelector('.dt-missing').remove();
    if (!known) help.insertAdjacentHTML('afterbegin', '<span class="dt-missing">The screen you picked isn\u2019t plugged in, so it shows on your main screen for now. </span>');
  }
  async function loadDisplays() {
    try { state.displays = (await api.displays()) || []; } catch (_) { state.displays = []; }
    // The screen picked for now playing may have a new number since the PC started
    const w = state.settings.wallpaper, there = id => state.displays.some(d => d.id === id);
    if (w.nowPlayingScreen !== 'all' && api.screenNow && !there(w.nowPlayingScreen)) {
      try { const id = await api.screenNow(w.nowPlayingScreen); if (there(id)) { w.nowPlayingScreen = id; persist(); } } catch (_) { /* stays as it is */ }
    }
    renderScreens();
    renderIsland();
    if (yui) yui.screens(state.displays);
  }

  // Yui's own tab (yui-tab.js)
  const yui = window.Gel.yuiTab ? window.Gel.yuiTab({ api, toast, react, escapeHtml, screenName }) : null;

  // The glass desktop's own tab (glass-tab.js)
  const glass = window.Gel.glassTab ? window.Gel.glassTab({
    api, toast, react, theme: () => state.theme,
    async wallpaper(th) {
      if (state.applying) return;
      state.applying = true;
      try {
        loadTheme(th);
        const payload = await buildPayload();
        payload.taskbar = null; // the dock is the taskbar
        const res = await api.apply(payload);
        toast(res.message, !res.ok);
        if (res.ok) react('happy');
      } catch (err) { toast(`Something went wrong: ${err.message}`, true); } finally { state.applying = false; refreshStatus(); }
    },
  }) : null;

  // ---------- The island ----------
  const ISLAND_OFF = { on: false, screen: 'main', idle: 'line', popups: { song: true, volume: true, gel: true }, shortcut: true, taskbar: false, motion: 'bouncy', notes: { on: true, off: [] }, oled: false, skin: 'midnight', custom: { bg: '1A1033', glow: 'FF2E88' } };
  async function loadIsland() {
    try { const r = await api.island('get'); state.island = (r && r.settings) || null; } catch (_) { state.island = null; }
    renderIsland();
    loadNoteApps();
  }
  async function setIsland(patch) {
    try {
      const r = await api.island('set', patch);
      if (r && r.settings) state.island = r.settings;
      if (r && r.ok === false && r.message) toast(r.message, true);
      else if (patch.taskbar === true) { toast('The island is your taskbar now. Hover over it for Start and your apps.'); react('happy'); }
      else if (patch.taskbar === false) toast('Your taskbar is back.');
      else if (patch.on === true) { toast('The island is on. Hover over the top of your screen to open it.'); react('happy'); }
      else if (patch.oled === true) toast('OLED care is on.');
      else if (patch.oled === false) toast('OLED care is off.');
    } catch (err) { toast(`Something went wrong: ${err.message}`, true); }
    renderIsland();
  }
  function renderIsland() {
    if (!$('#islOn')) return;
    const s = state.island || ISLAND_OFF;
    $('#islOn').checked = s.on;
    $('#islTaskbar').checked = !!s.taskbar;
    $('#islTbHelp').hidden = !(s.on && s.taskbar);
    // As the taskbar there's an island on every screen; this one gets the pop-ups
    $('#islScreensLabel').textContent = s.taskbar ? 'Pop-ups show on' : 'Show it on';
    $('#islBits').classList.toggle('dimmed', !s.on);
    const list = state.displays || [];
    const known = s.screen === 'main' || list.some(d => d.id === s.screen);
    $('#islScreens').innerHTML = [`<button role="radio" data-isl-screen="main" aria-checked="${s.screen === 'main' || !known}">Main screen</button>`]
      .concat(list.map((d, i) => `<button role="radio" data-isl-screen="${escapeHtml(d.id)}" aria-checked="${s.screen === d.id}">${i + 1}. ${escapeHtml(screenName(d, i))}<small>${d.primary ? 'Main screen' : `${d.width}\u00d7${d.height}`}</small></button>`))
      .join('');
    for (const b of $$('[data-isl-idle]')) b.setAttribute('aria-checked', String(b.dataset.islIdle === s.idle));
    $('#islPopSong').checked = s.popups.song;
    $('#islPopVolume').checked = s.popups.volume;
    $('#islPopGel').checked = s.popups.gel;
    $('#islShortcut').checked = s.shortcut;
    for (const b of $$('[data-isl-motion]')) b.setAttribute('aria-checked', String(b.dataset.islMotion === (s.motion || 'bouncy')));
    const notes = s.notes || ISLAND_OFF.notes;
    $('#islNotes').checked = notes.on;
    for (const box of $$('[data-oled]')) box.checked = !!s.oled;
    renderSkins(s);
    $('#islNoteApps').classList.toggle('dimmed', !notes.on);
  }
  // The island's look: a little island drawn in each theme's colours. Match my desktop shows
  // the desktop theme you're on now; My own colours shows yours.
  function renderSkins(s) {
    const K = window.Gel && window.Gel.islandSkins;
    if (!K) return;
    const custom = s.custom || ISLAND_OFF.custom;
    $('#islSkins').innerHTML = K.SKINS.map(sk => {
      const r = K.resolve(sk.id, { theme: state.theme, custom });
      const bg = sk.id === 'desktop' || sk.id === 'custom' ? r.vars['--isl-bg'] : sk.preview.bg;
      const ink = sk.id === 'desktop' || sk.id === 'custom' ? r.vars['--ink'] : sk.preview.ink;
      const glow = r.accent === 'cover' ? sk.preview.accent : r.accent;
      const on = (s.skin || 'midnight') === sk.id;
      return `<button role="radio" class="isl-skin isl-skin-${escapeHtml(sk.id)}" data-isl-skin="${escapeHtml(sk.id)}" aria-checked="${on}">
        <span class="isl-skin-pill" style="background:${escapeHtml(bg)};color:${escapeHtml(ink)};--g:${escapeHtml(glow)}"><i></i><b>9:41</b><em></em></span>
        <span class="isl-skin-name">${escapeHtml(sk.name)}</span><small>${escapeHtml(sk.note)}</small></button>`;
    }).join('');
    $('#islCustom').hidden = s.skin !== 'custom';
    $('#islCustomBg').value = `#${custom.bg}`.toLowerCase();
    $('#islCustomGlow').value = `#${custom.glow}`.toLowerCase();
  }
  $('#islSkins').addEventListener('click', e => {
    const b = e.target.closest('[data-isl-skin]');
    if (b) setIsland({ skin: b.dataset.islSkin }).then(renderIsland);
  });
  $('#islCustomBg').addEventListener('change', e => setIsland({ custom: { bg: e.target.value.replace('#', '') } }).then(renderIsland));
  $('#islCustomGlow').addEventListener('change', e => setIsland({ custom: { glow: e.target.value.replace('#', '') } }).then(renderIsland));

  // One switch for each app that has sent notifications. Gel's main process keeps the app ids;
  // this page only has their names and a number for each.
  async function loadNoteApps() {
    if (!api.islandApps) return;
    let r = null;
    try { r = await api.islandApps(); } catch (_) { r = null; }
    const apps = r && r.ok ? r.apps : [];
    $('#islNoteApps').innerHTML = apps.map(a => `<label class="switch"><input type="checkbox" data-note-app="${Number(a.key)}"${a.on ? ' checked' : ''}><span class="switch-track" aria-hidden="true"></span><span>${escapeHtml(a.name)}</span></label>`).join('');
  }
  $('#islNoteApps').addEventListener('change', async e => {
    const box = e.target.closest('[data-note-app]');
    if (!box) return;
    const r = await api.islandMute(Number(box.dataset.noteApp), box.checked);
    if (r && r.settings) state.island = r.settings;
  });
  $('#islOn').addEventListener('change', e => setIsland({ on: e.target.checked }));
  $('#islTaskbar').addEventListener('change', e => setIsland({ taskbar: e.target.checked }));
  $('#islPinsReset').addEventListener('click', async () => {
    let r = null;
    try { r = await api.islandPinsReset(); } catch (_) { r = null; }
    toast(r && r.ok ? 'The island has your Windows pins again.' : "Gel couldn't read your Windows pins.", !(r && r.ok));
  });
  $('#islScreens').addEventListener('click', e => { const b = e.target.closest('[data-isl-screen]'); if (b) setIsland({ screen: b.dataset.islScreen }); });
  $('#islIdentify').addEventListener('click', () => { api.identify(); });
  $('#islIdle').addEventListener('click', e => { const b = e.target.closest('[data-isl-idle]'); if (b) setIsland({ idle: b.dataset.islIdle }); });
  $('#islPopSong').addEventListener('change', e => setIsland({ popups: { song: e.target.checked } }));
  $('#islPopVolume').addEventListener('change', e => setIsland({ popups: { volume: e.target.checked } }));
  $('#islPopGel').addEventListener('change', e => setIsland({ popups: { gel: e.target.checked } }));
  $('#islShortcut').addEventListener('change', e => setIsland({ shortcut: e.target.checked }));
  $('#islMotion').addEventListener('click', e => { const b = e.target.closest('[data-isl-motion]'); if (b) setIsland({ motion: b.dataset.islMotion }); });
  $('#islNotes').addEventListener('change', e => setIsland({ notes: { on: e.target.checked } }));
  // OLED care has a switch in the Island tab and one in the Wallpaper tab: the same setting
  for (const box of $$('[data-oled]')) box.addEventListener('change', async e => { await setIsland({ oled: e.target.checked }); renderIsland(); });
  $('#islWinNotes').addEventListener('click', () => { api.openSettings('notifications'); });

  // What's playing now, for the card in the preview
  async function refreshMedia() {
    const w = state.settings.wallpaper;
    if (ui.getApp() !== 'desktop' || !(w.on && w.motion === 'animated' && w.nowPlaying)) return;
    try { state.media = await api.media(); } catch (_) { state.media = null; }
    renderMockMedia();
  }
  function renderMockMedia() {
    const w = state.settings.wallpaper;
    const card = $('#dtMockNp');
    card.hidden = !(w.on && w.motion === 'animated' && w.nowPlaying);
    if (card.hidden) return;
    const m = state.media && state.media.state && state.media.state !== 'none' ? state.media : null;
    card.classList.toggle('paused', !!m && m.state !== 'playing');
    $('#dtMockNpApp').textContent = m ? (m.state === 'playing' ? 'Playing now' : 'Paused') : 'Nothing playing';
    $('#dtMockNpTitle').textContent = m ? m.title : 'Your song';
    $('#dtMockNpArtist').textContent = m ? (m.artist || m.album || '') : 'Play some music and it shows here';
    $('#dtMockNpCover').style.backgroundImage = m && m.cover ? `url("${m.cover}")` : '';
    const pct = m && m.duration > 0 ? Math.min(100, ((m.position + (m.state === 'playing' ? (Date.now() - m.updated) / 1000 : 0)) / m.duration) * 100) : 34;
    $('#dtMockNpFill').style.width = `${pct.toFixed(1)}%`;
  }

  // ---------- Taskbar tab ----------
  function renderTaskbarControls() {
    const t = state.settings.taskbar;
    $('#dtGlass').checked = t.glass;
    $('#dtGlassBits').classList.toggle('dimmed', !t.glass);
    $$('[data-dt-look]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtLook === t.look)));
    $$('[data-dt-tint]').forEach(b => {
      b.setAttribute('aria-checked', String(b.dataset.dtTint === t.tint));
      const dot = b.querySelector('i');
      if (dot) dot.style.background = hex(state.theme.colors[b.dataset.dtTint]);
    });
    $('#dtStrength').value = t.strength;
    $('#dtStrengthOut').textContent = `${Math.round(t.strength * 100)}%`;
    $('#dtStrengthField').hidden = t.look === 'opaque';
    $$('[data-dt-max]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtMax === t.maximised)));
    $$('[data-dt-align]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtAlign === t.align)));
    const s = state.status;
    $('#dtAlignHelp').textContent = s && s.windows && !s.win11
      ? 'Moving the icons needs Windows 11. On Windows 10 they stay on the left.'
      : 'Where the Start button and your apps sit on the taskbar.';
    const ttb = s && s.ttb;
    const note = $('#dtTtbNote');
    if (t.glass && s && s.windows && ttb && !ttb.installed) {
      note.hidden = false;
      note.innerHTML = 'The glass taskbar uses <b>TranslucentTB</b>, a free app from the Microsoft Store. <button class="link" data-dt-act="ttb-get">Get TranslucentTB</button>, then press Apply and Gel sets it up in your colours.';
    } else note.hidden = true;
  }

  // ---------- Colours tab ----------
  function renderColourControls() {
    const k = state.theme.colors;
    $$('[data-dt-seed]').forEach(inp => {
      const v = hex(k[inp.dataset.dtSeed]);
      if (inp.value.toUpperCase() !== v.toUpperCase()) inp.value = v;
      inp.closest('.seed-swatch').style.background = v;
    });
    const w = state.settings.windows;
    $$('[data-dt-mode]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtMode === w.mode)));
    $$('[data-dt-accent]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.dtAccent === w.accent)));
    $('#dtCustomWrap').hidden = w.accent !== 'custom';
    $('#dtCustom').value = hex(w.custom);
    $('#dtCustomWrap .seed-swatch').style.background = hex(w.custom);
    $('#dtAccentToggles').classList.toggle('dimmed', w.accent === 'keep');
    $('#dtAccentBars').checked = w.accentBars;
    $('#dtAccentTitles').checked = w.accentTitles;
    $('#dtAccentBars').disabled = $('#dtAccentTitles').disabled = w.accent === 'keep';
  }

  // ---------- The pretend desktop ----------
  let fxEngine = null;
  let fxKey = '';
  // The scene's own moving parts, in the preview (the same code as the animated wallpaper)
  let sceneMotion = null, sceneKey = '', sceneRaf = 0;
  const sceneStart = performance.now();
  const resting = () => !!(window.Gel.pace && window.Gel.pace.resting);
  const SCENE_MS = 1000 / 15; // (as often as the wallpaper itself, see desktop/live.js)
  function stopScene() { clearTimeout(sceneRaf); sceneRaf = 0; sceneMotion = null; sceneKey = ''; }
  function sceneTick() {
    sceneRaf = 0;
    if (!sceneMotion || ui.getApp() !== 'desktop' || document.hidden || resting()) return;
    const now = performance.now();
    sceneRaf = setTimeout(sceneTick, SCENE_MS);
    const cv = $('#dtScene');
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.save();
    try { sceneMotion.frame(ctx, (now - sceneStart) * state.settings.wallpaper.speed); } catch (e) { console.warn('scene motion stopped', e); stopScene(); }
    ctx.restore();
  }
  let paintQueued = false;
  function schedulePaint() {
    if (paintQueued) return;
    paintQueued = true;
    requestAnimationFrame(() => { paintQueued = false; paintPreview(); });
  }

  function paintPreview() {
    if (ui.getApp() !== 'desktop') return;
    const th = state.theme;
    const st = state.settings;
    const screen = $('#dtScreen');
    const canvas = $('#dtCanvas');
    sizeCanvas(canvas, screen);
    const animated = st.wallpaper.on && st.wallpaper.motion === 'animated';
    if (st.wallpaper.on) S.paint(canvas, th, paintOpts(th, !animated));
    else {
      const ctx = canvas.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      g.addColorStop(0, '#1d3a6b'); g.addColorStop(1, '#0d1b33');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    screen.classList.toggle('animated', animated);
    const wantScene = animated && st.wallpaper.sceneMotion && th.scene !== 'photo';
    const sk = wantScene ? JSON.stringify([th.scene, th.colors, th.emblem, canvas.width, canvas.height]) : '';
    if (sk !== sceneKey) {
      stopScene();
      if (wantScene) {
        const sc = $('#dtScene');
        sc.width = canvas.width; sc.height = canvas.height;
        sc.getContext('2d').clearRect(0, 0, sc.width, sc.height);
        try { sceneMotion = S.motion(th, canvas.width, canvas.height); } catch (_) { sceneMotion = null; }
        sceneKey = sk;
        if (sceneMotion) sceneRaf = setTimeout(sceneTick, 0);
      }
    }
    const glows = [th.colors.accent, th.colors.accent2, C.mix(th.colors.accent, th.colors.accent2, 0.5)];
    $$('#dtGlow i').forEach((el, i) => { el.style.background = `radial-gradient(closest-side, ${hex(glows[i])}, transparent)`; });
    screen.classList.toggle('light-theme', D.isLight(th.colors));
    const key = animated ? JSON.stringify([th.effect, th.colors, st.wallpaper.amount, st.wallpaper.speed]) : '';
    if (key !== fxKey) {
      fxKey = key;
      if (fxEngine) { fxEngine.destroy(); fxEngine = null; }
      if (animated && th.effect !== 'none') {
        fxEngine = FX.gelFxEngine($('#dtFxLayer'), { most: 15, effect: th.effect, amount: st.wallpaper.amount, speed: st.wallpaper.speed, colors: D.particleColors(th.effect, th.colors).map(hex) });
      }
    }
    const clock = $('#dtMockClock');
    clock.hidden = !(animated && st.wallpaper.clock);
    screen.style.setProperty('--ink', hex(th.colors.ink));
    screen.style.setProperty('--glow', hex(th.colors.accent));
    screen.style.setProperty('--a1', hex(th.colors.accent));
    screen.style.setProperty('--a2', hex(th.colors.accent2));
    screen.style.setProperty('--dbg', hex(th.colors.bg));
    renderMockMedia();
    renderMock();
  }

  function renderMock() {
    const th = state.theme;
    const st = state.settings;
    const k = th.colors;
    const tb = $('#dtTaskbar');
    const plan = D.taskbarPlan(th, st);
    const winPlan = D.windowsPlan(th, st);
    const mode = winPlan && winPlan.mode ? winPlan.mode : 'dark';
    const accent = winPlan && winPlan.accent ? winPlan.accent : '4CC2FF';
    const shown = st.taskbar.glass;
    tb.dataset.look = shown ? plan.look : 'windows';
    tb.dataset.mode = mode;
    tb.style.setProperty('--tb', shown ? taskbarRgba(th, st) : '');
    tb.style.setProperty('--acc', hex(accent));
    tb.classList.toggle('accent-bars', !!(winPlan && winPlan.accentBars && mode === 'dark' && !shown));
    const align = st.taskbar.align === 'keep' ? 'center' : st.taskbar.align;
    $('#dtTbApps').dataset.align = align;
    const win = $('#dtWin');
    win.dataset.mode = mode;
    // Windows shows a lighter version of the accent in dark mode and a darker one in light mode
    const shown2 = mode === 'dark' ? C.mix(accent, 'FFFFFF', 0.25) : C.mix(accent, '000000', 0.12);
    win.style.setProperty('--acc', hex(shown2));
    win.style.setProperty('--acc-ink', C.luminance(shown2) > 0.4 ? '#000' : '#fff');
    win.classList.toggle('accent-title', !!(winPlan && winPlan.accentTitles));
    if (document.activeElement !== $('#dtName')) $('#dtName').value = th.name;
    $('#dtBadge').innerHTML = st.wallpaper.on
      ? (st.wallpaper.motion === 'animated' ? '<b>Animated</b> wallpaper' : '<b>Still</b> wallpaper')
      : 'Wallpaper unchanged';
    if (ui.getApp() === 'desktop') {
      document.documentElement.style.setProperty('--amb-a', hex(k.accent));
      document.documentElement.style.setProperty('--amb-b', hex(k.accent2));
    }
  }

  function tickMockClock() {
    const now = new Date();
    const t = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(now);
    $('#dtTbTime').textContent = t;
    $('#dtMockClock b').textContent = t;
    $('#dtMockClock span').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  }

  function renderAll() {
    renderGallery();
    renderScenes();
    renderFxPills();
    renderWallpaperControls();
    renderTaskbarControls();
    renderColourControls();
    paintPreview();
  }
  // Changes that don't need the gallery repainted
  function renderControls() {
    renderWallpaperControls();
    renderTaskbarControls();
    renderColourControls();
    schedulePaint();
  }

  // ---------- Changing the theme ----------
  function changed() {
    persist();
    renderControls();
  }
  function loadTheme(th) {
    state.theme = D.sanitizeTheme(th);
    persist();
    renderGallery();
    renderScenes();
    renderControls();
    react('happy');
  }

  $('#dtGallery').addEventListener('click', e => {
    const b = e.target.closest('[data-dt-preset]');
    if (b) loadTheme(D.fromPreset(D.presetOf(b.dataset.dtPreset)));
  });
  $('#dtSaved').addEventListener('click', e => {
    const del = e.target.closest('[data-dt-delete]');
    if (del) {
      const s = state.saved.find(x => x.id === del.dataset.dtDelete);
      if (!s || !window.confirm(`Delete "${s.name}" from My desktop themes?`)) return;
      state.saved = state.saved.filter(x => x.id !== s.id);
      if (state.theme.savedId === s.id) state.theme.savedId = null;
      persistSaved(); persist(); renderGallery();
      toast(`Deleted "${s.name}"`);
      return;
    }
    const b = e.target.closest('[data-dt-saved]');
    if (!b) return;
    const s = state.saved.find(x => x.id === b.dataset.dtSaved);
    if (s) loadTheme(Object.assign({}, s, { savedId: s.id }));
  });

  function matchSpotify() {
    const sp = ui.getSpotifyTheme && ui.getSpotifyTheme();
    const th = D.fromSpotify(sp);
    if (!th) { toast("Gel couldn't read your Spotify theme.", true); return; }
    loadTheme(th);
    toast(`Matched "${sp.name}" from your Spotify themes`);
  }
  $('#dtMatchSpotify').addEventListener('click', matchSpotify);
  $('#dtMatchSpotify2').addEventListener('click', matchSpotify);

  $('#dtName').addEventListener('input', e => {
    state.theme.name = e.target.value.trim() || 'My desktop';
    persist();
  });
  $('#dtName').addEventListener('change', renderGallery);

  // Wallpaper tab
  $('#dtWallOn').addEventListener('change', e => { state.settings.wallpaper.on = e.target.checked; changed(); });
  $$('[data-dt-motion]').forEach(b => b.addEventListener('click', () => { state.settings.wallpaper.motion = b.dataset.dtMotion; changed(); refreshMedia(); }));
  $('#dtScenes').addEventListener('click', e => {
    const b = e.target.closest('[data-dt-scene]');
    if (!b) return;
    state.theme.scene = b.dataset.dtScene;
    if (state.theme.scene === 'photo' && !state.theme.photo) $('#dtPhotoInput').click();
    changed();
  });
  $('#dtFx').addEventListener('click', e => {
    const b = e.target.closest('[data-dt-fx]');
    if (!b) return;
    state.theme.effect = b.dataset.dtFx;
    changed();
  });
  $('#dtAmount').addEventListener('input', e => { state.settings.wallpaper.amount = Number(e.target.value); changed(); });
  $('#dtSpeed').addEventListener('input', e => { state.settings.wallpaper.speed = Number(e.target.value); changed(); });
  $('#dtWords').addEventListener('input', e => { state.settings.wallpaper.words = e.target.value.slice(0, 32); changed(); });
  $('#dtEmblem').addEventListener('change', e => {
    const p = D.presetOf(state.theme.presetId);
    state.theme.emblem = e.target.checked ? (p && p.emblem) || 'gel' : null;
    changed();
  });
  $('#dtMascot').addEventListener('change', e => { state.theme.mascot = e.target.checked; changed(); });
  $('#dtClock').addEventListener('change', e => { state.settings.wallpaper.clock = e.target.checked; changed(); });
  $('#dtSmooth').addEventListener('change', e => { state.settings.wallpaper.smooth = e.target.checked; changed(); });
  $('#dtSceneMotion').addEventListener('change', e => { state.settings.wallpaper.sceneMotion = e.target.checked; changed(); });
  $('#dtNowPlaying').addEventListener('change', e => { state.settings.wallpaper.nowPlaying = e.target.checked; changed(); refreshMedia(); });
  $('#dtNpScreens').addEventListener('click', e => {
    const b = e.target.closest('[data-dt-screen]');
    if (!b) return;
    state.settings.wallpaper.nowPlayingScreen = b.dataset.dtScreen;
    changed();
  });
  $('#dtIdentify').addEventListener('click', () => { api.identify(); });
  $('#dtPause').addEventListener('change', e => { state.settings.wallpaper.pauseCovered = e.target.checked; changed(); });
  $('#dtStartup').addEventListener('change', e => { state.settings.wallpaper.startup = e.target.checked; changed(); });
  $('#dtTint').addEventListener('input', e => { state.settings.wallpaper.photoTint = Number(e.target.value); changed(); paintScenes(); });
  $('#dtPhotoChoose').addEventListener('click', () => $('#dtPhotoInput').click());
  $('#dtPhotoInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 40 * 1024 * 1024) { toast('That picture is too big. Pick one under 40 MB.', true); return; }
    const res = await api.savePhoto({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    if (!res.ok) { toast(res.message, true); react('sad'); return; }
    state.theme.photo = res.id;
    state.theme.scene = 'photo';
    changed();
    paintScenes();
    toast('Picture added');
  });

  // Taskbar tab
  $('#dtGlass').addEventListener('change', e => { state.settings.taskbar.glass = e.target.checked; changed(); });
  $$('[data-dt-look]').forEach(b => b.addEventListener('click', () => { state.settings.taskbar.look = b.dataset.dtLook; changed(); }));
  $$('[data-dt-tint]').forEach(b => b.addEventListener('click', () => { state.settings.taskbar.tint = b.dataset.dtTint; changed(); }));
  $('#dtStrength').addEventListener('input', e => { state.settings.taskbar.strength = Number(e.target.value); changed(); });
  $$('[data-dt-max]').forEach(b => b.addEventListener('click', () => { state.settings.taskbar.maximised = b.dataset.dtMax; changed(); }));
  $$('[data-dt-align]').forEach(b => b.addEventListener('click', () => { state.settings.taskbar.align = b.dataset.dtAlign; changed(); }));

  // Colours tab
  $$('[data-dt-seed]').forEach(inp => inp.addEventListener('input', () => {
    state.theme.colors[inp.dataset.dtSeed] = inp.value.replace('#', '').toUpperCase();
    changed();
    paintScenes();
  }));
  $('#dtSeedReset').addEventListener('click', () => {
    const p = D.presetOf(state.theme.presetId);
    if (!p) { toast('This theme has no original colours to go back to.'); return; }
    state.theme.colors = Object.assign({}, p.colors);
    changed();
    paintScenes();
  });
  $$('[data-dt-mode]').forEach(b => b.addEventListener('click', () => { state.settings.windows.mode = b.dataset.dtMode; changed(); }));
  $$('[data-dt-accent]').forEach(b => b.addEventListener('click', () => { state.settings.windows.accent = b.dataset.dtAccent; changed(); }));
  $('#dtCustom').addEventListener('input', e => { state.settings.windows.custom = e.target.value.replace('#', '').toUpperCase(); changed(); });
  $('#dtAccentBars').addEventListener('change', e => { state.settings.windows.accentBars = e.target.checked; changed(); });
  $('#dtAccentTitles').addEventListener('change', e => { state.settings.windows.accentTitles = e.target.checked; changed(); });

  // ---------- Save, apply, restore ----------
  $('#dtSave').addEventListener('click', () => {
    const th = state.theme;
    const existing = th.savedId && state.saved.find(s => s.id === th.savedId);
    const copy = Object.assign({}, th, { colors: Object.assign({}, th.colors) });
    if (existing) {
      Object.assign(existing, copy, { id: existing.id, savedId: existing.id });
      toast(`Updated "${th.name}" in My themes`);
    } else {
      const id = 'ds-' + Date.now().toString(36);
      state.saved.push(Object.assign(copy, { id, savedId: id }));
      th.savedId = id;
      toast(`Saved "${th.name}" to My themes`);
    }
    persistSaved(); persist(); renderGallery();
    react('happy');
  });

  function setWorking(btn, on, label) {
    btn.classList.toggle('working', on);
    btn.disabled = on;
    if (label) btn.querySelector('.btn-label').textContent = label;
  }

  async function renderPng(width, height, particles) {
    const th = state.theme;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const photo = await photoImage(th.photo);
    S.paint(canvas, th, { particles, amount: state.settings.wallpaper.amount, words: state.settings.wallpaper.words, photo, photoTint: state.settings.wallpaper.photoTint });
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function buildPayload() {
    const th = state.theme;
    if (state.settings.wallpaper.on) await ensureFonts();
    let displays = [];
    if (state.settings.wallpaper.on) { try { displays = await api.displays(); } catch (_) { displays = []; } }
    return A.buildPayload({ D, theme: th, settings: state.settings, displays, render: renderPng });
  }

  $('#dtApply').addEventListener('click', async () => {
    if (state.applying) return;
    state.applying = true;
    const btn = $('#dtApply');
    setWorking(btn, true, 'Painting…');
    try {
      const payload = await buildPayload();
      setWorking(btn, true, 'Applying…');
      const res = await api.apply(payload);
      if (res.ok && payload.wallpaper) {
        const animated = payload.wallpaper.motion === 'animated';
        try { await api.setStartup(animated && state.settings.wallpaper.startup); } catch (_) { /* not important */ }
      }
      toast(res.message, !res.ok);
      react(res.ok ? 'happy' : 'sad');
      const waiting = (res.steps || []).find(s => s.waiting);
      if (waiting && waiting.need === 'ttb-install') ui.showTab('dt-setup');
    } catch (err) {
      toast(`Something went wrong: ${err.message}`, true);
      react('sad');
    } finally {
      state.applying = false;
      setWorking(btn, false, 'Apply to desktop');
      refreshStatus();
    }
  });

  $('#dtRestore').addEventListener('click', async () => {
    if (!window.confirm('Put your wallpaper, Windows colours and taskbar back to how they were before Gel? Your saved Gel themes stay here.')) return;
    const btn = $('#dtRestore');
    btn.disabled = true;
    try {
      const res = await api.restore();
      toast(res.message, !res.ok);
    } finally { btn.disabled = false; refreshStatus(); }
  });

  // ---------- Setup ----------
  async function refreshStatus() {
    try { state.status = await api.status(); } catch (_) { state.status = null; }
    renderStatus();
    renderTaskbarControls();
  }

  function renderStatus() {
    renderSteps();
    if (ui.getApp() !== 'desktop') return;
    const s = state.status;
    const pill = $('#statusPill');
    const text = $('#statusText');
    if (!s) { pill.dataset.state = 'missing'; text.textContent = "Couldn't check Windows"; return; }
    if (!s.windows) { pill.dataset.state = 'attention'; text.textContent = 'Preview: Windows only'; return; }
    if (s.waiting) { pill.dataset.state = 'attention'; text.textContent = 'Glass taskbar waiting'; return; }
    pill.dataset.state = 'ready';
    text.textContent = s.live && s.live.running ? 'Animated wallpaper on' : s.applied ? 'Desktop theme is on' : 'Ready to apply';
  }

  function renderSteps() {
    const s = state.status;
    if (!s) return;
    const steps = [];
    if (!s.windows) {
      steps.push('<li class="step todo"><h4>Open Gel on Windows</h4><p>This is a preview. Gel changes the wallpaper, taskbar and colours on Windows 10 and 11.</p></li>');
    } else {
      steps.push(`<li class="step done"><h4>${s.win11 ? 'Windows 11' : 'Windows 10'}</h4><p>${s.win11 ? 'Everything here works on your PC.' : "Everything works except moving the taskbar icons, which needs Windows 11."}${s.build ? ` Build ${s.build}.` : ''}</p></li>`);
      const live = s.live || {};
      if (live.running) {
        steps.push(`<li class="step done"><h4>Animated wallpaper is on</h4><p>Running behind your icons on ${live.screens} screen${live.screens === 1 ? '' : 's'}${live.paused ? ', paused' : ''}. ${s.startup ? 'It starts again when Windows starts.' : 'It stops when you quit Gel; your still picture stays.'}</p>
          <div class="row-actions"><button class="btn small" data-dt-act="${live.paused ? 'live-play' : 'live-pause'}">${live.paused ? 'Play' : 'Pause'}</button><button class="btn small ghost" data-dt-act="live-off">Turn it off</button></div></li>`);
      } else if (live.on && live.error) {
        steps.push(`<li class="step todo"><h4>The animated wallpaper isn't showing</h4><p>${escapeHtml(live.error)}</p><div class="row-actions"><button class="btn small ghost" data-dt-act="live-off">Turn it off</button></div></li>`);
      }
      const ttb = s.ttb || {};
      if (ttb.error) {
        steps.push(`<li class="step todo"><h4>Gel couldn't check for TranslucentTB</h4><p>${escapeHtml(ttb.error)}</p></li>`);
      } else if (!ttb.installed) {
        steps.push(`<li class="step${state.settings.taskbar.glass ? ' todo' : ''}"><h4>Get TranslucentTB for the glass taskbar</h4><p>A free, open-source app that makes the taskbar see-through. Gel brings its own copy on Windows 11; on this PC it comes from the Microsoft Store. Press Get, then Get again in the Store. Gel notices, opens it, and after you press Agree in it, Gel sets your colours.</p>
          <div class="row-actions"><button class="btn small" data-dt-act="ttb-get">Get TranslucentTB</button></div></li>`);
      } else if (!ttb.settingsExists) {
        const own = ttb.bundled ? ' It comes with Gel, so there\u2019s nothing to download.' : '';
        steps.push(`<li class="step${state.settings.taskbar.glass ? ' todo' : ''}"><h4>Press Agree in TranslucentTB</h4><p>TranslucentTB makes the taskbar see-through.${own} The first time it opens it shows a welcome window: press Agree there and Gel finishes your glass taskbar.</p>
          <div class="row-actions"><button class="btn small" data-dt-act="ttb-open">Open TranslucentTB</button></div></li>`);
      } else {
        const how = ttb.bundled ? 'It comes with Gel and starts with Windows.' : 'Right-click its icon by the clock to have it start with Windows.';
        steps.push(`<li class="step done"><h4>TranslucentTB is ready</h4><p>Gel picks its look and colours when you apply. ${how}</p>
          <div class="row-actions"><button class="btn small ghost" data-dt-act="ttb-open">Open TranslucentTB</button></div></li>`);
      }
      if (s.applied) steps.push(`<li class="step done"><h4>"${escapeHtml(s.applied.name)}" is on your desktop</h4><p>Change anything and press Apply again. Back to my normal desktop puts everything back as it was before Gel.</p></li>`);
      else steps.push('<li class="step"><h4>Apply your theme</h4><p>Press Apply to desktop at the bottom.</p></li>');
    }
    $('#dtSteps').innerHTML = steps.join('');
  }

  async function act(action) {
    let res = null;
    if (action === 'ttb-get') res = await api.ttb('get');
    else if (action === 'ttb-open') res = await api.ttb('open');
    else if (action === 'live-pause') res = await api.live('pause');
    else if (action === 'live-play') res = await api.live('play');
    else if (action === 'live-off') res = await api.live('off');
    if (res && res.message) toast(res.message, !res.ok);
    refreshStatus();
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-dt-act]');
    if (b) act(b.dataset.dtAct);
    const set = e.target.closest('[data-dt-settings]');
    if (set) api.openSettings(set.dataset.dtSettings);
  });
  $('#dtRecheck').addEventListener('click', async () => { await refreshStatus(); toast('Checked your desktop'); });

  // ---------- Gel health ----------
  const ago = iso => {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  function healthRows(h) {
    const rows = [];
    const helpers = h.helpers || {};
    const restarts = ['quick', 'slow'].reduce((n, k) => n + ((helpers[k] && helpers[k].restarts) || 0), 0);
    rows.push(['watchdog', h.watchdog ? 'ok' : 'off', 'Watchdog', h.watchdog ? 'Watching: starts Gel again if it ever freezes' : 'Off in this copy of Gel']);
    rows.push(['helpers', restarts ? 'warn' : 'ok', 'Windows helpers', restarts ? `Started afresh ${restarts} time${restarts === 1 ? '' : 's'} since Gel opened` : 'Answering']);
    rows.push(['news', h.news ? 'ok' : 'off', 'News from Windows', h.news ? 'On: Gel hears about windows and full-screen apps at once' : 'Not needed yet (the island and animated wallpaper are off)']);
    rows.push(['island', h.safe ? 'warn' : h.islandOn ? (h.islands ? 'ok' : 'warn') : 'off', 'Island', h.safe ? 'Off (safe mode)' : h.islandOn ? (h.islands ? `Showing on ${h.islands} screen${h.islands === 1 ? '' : 's'}${h.taskbar ? ', as your taskbar' : ''}` : 'Starting') : 'Off']);
    rows.push(['wallpaper', h.safe ? 'warn' : h.wallpaper ? 'ok' : 'off', 'Animated wallpaper', h.safe ? 'Off (safe mode)' : h.wallpaper ? 'Running' : 'Off']);
    if (h.update) rows.push(['updates', 'ok', 'Updates', `Gel ${h.update.current}${h.update.early ? ', getting updates a day early' : ''}`]);
    return rows;
  }
  function renderHealth(h) {
    if (!h) return;
    $('#healthSafe').hidden = !h.safe;
    $('#healthSafeWhy').textContent = h.safeWhy ? `${h.safeWhy}.` : '';
    $('#healthList').innerHTML = healthRows(h).map(([, how, name, text]) => `<li><i class="dot ${how === 'ok' ? '' : how}"></i><b>${escapeHtml(name)}</b><span>${escapeHtml(text)}</span></li>`).join('');
    const probs = Array.isArray(h.problems) ? h.problems : [];
    $('#healthProblems').innerHTML = probs.map(p => `<li><time>${escapeHtml(ago(p.at))}</time><span>${escapeHtml(p.text)}</span></li>`).join('');
    $('#healthNone').hidden = probs.length > 0;
  }
  async function refreshHealth() {
    if (!api.health) return null;
    try { const h = await api.health(); renderHealth(h); return h; } catch (_) { return null; }
  }
  if (api.health) {
    $('#healthFix').addEventListener('click', async () => {
      $('#healthFix').disabled = true;
      try { renderHealth(await api.healthFix()); toast('Gel started its helpers and the island afresh.'); } catch (_) { toast("That didn't work. Try closing Gel and opening it again.", true); }
      $('#healthFix').disabled = false;
    });
    $('#healthLog').addEventListener('click', () => api.healthLog());
    $('#healthSafeLeave').addEventListener('click', async () => {
      try { renderHealth(await api.healthLeaveSafe()); toast('The island and the animated wallpaper are back.'); } catch (_) { toast("That didn't work.", true); }
    });
    // Up to date whenever Desktop > Setup is open
    setInterval(() => { const p = document.querySelector('[data-pane="dt-setup"]'); if (p && !p.hidden && document.visibilityState === 'visible') refreshHealth(); }, 5000);
    document.querySelectorAll('.tab[data-tab="dt-setup"]').forEach(t => t.addEventListener('click', refreshHealth));
    // Started in safe mode: straight to the explanation
    refreshHealth().then(h => {
      if (h && h.safe) { ui.showTab('dt-setup'); toast('Gel had trouble and started in safe mode. Desktop > Setup says more.', true); }
    });
  } else {
    $('#health').hidden = true;
  }

  if (api.tabWanted) api.tabWanted().then(tab => { if (tab) ui.showTab(tab); }).catch(() => {});
  api.onEvent(msg => {
    if (!msg) return;
    if (msg.type === 'show-tab') { ui.showTab(msg.tab); return; }
    if (msg.type === 'glass') { if (glass) glass.update(msg.settings); loadIsland(); return; }
    if (msg.type === 'companion') { if (yui) yui.update(msg.settings); return; }
    // Windows started its graphics afresh, which wipes what was painted: paint it all again
    if (msg.type === 'redraw') {
      sceneKey = '?'; fxKey = '?';
      if (state.opened) renderAll();
      return;
    }
    if (msg.type === 'ttb') {
      if (msg.message) toast(msg.message);
      if (msg.state === 'done') react('happy');
      refreshStatus();
    } else if (msg.type === 'live') {
      if (state.status) { state.status.live = msg.state; renderStatus(); }
    } else if (msg.type === 'theme-changed') {
      // The island applied a theme: show it here too
      state.theme = D.sanitizeTheme(loadJSON('gel.dt.current', null) || state.theme);
      state.settings = D.sanitizeSettings(loadJSON('gel.dt.settings', null));
      if (state.opened) renderAll();
      refreshStatus();
    }
  });

  // ---------- Opening the Desktop section ----------
  let resizeObs = null;
  let clockTimer = null;
  let mediaTimer = null;
  function open() {
    if (!state.opened) {
      state.opened = true;
      ensureFonts().then(() => { renderAll(); });
      renderAll();
      resizeObs = new ResizeObserver(() => schedulePaint());
      resizeObs.observe($('#dtScreen'));
    } else {
      renderControls();
    }
    tickMockClock();
    clearInterval(clockTimer);
    clockTimer = setInterval(tickMockClock, 15000);
    loadDisplays();
    loadIsland();
    if (glass) glass.load();
    refreshMedia();
    clearInterval(mediaTimer);
    mediaTimer = setInterval(refreshMedia, 5000);
    renderStatus();
    refreshStatus();
  }
  // You're using another window: the preview stands still until you're back (lib/pace.js)
  window.addEventListener('gel:rest', e => {
    if (fxEngine) { if (e.detail) fxEngine.pause(); else fxEngine.resume(); }
    if (!e.detail && sceneMotion && !sceneRaf) sceneRaf = setTimeout(sceneTick, 0);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && sceneMotion && !sceneRaf) sceneRaf = setTimeout(sceneTick, 0);
  });
  window.addEventListener('gel:app', e => {
    if (e.detail === 'desktop') open();
    else {
      clearInterval(clockTimer);
      clearInterval(mediaTimer);
      if (fxEngine) { fxEngine.destroy(); fxEngine = null; fxKey = ''; }
      stopScene();
    }
  });
  if (ui.getApp() === 'desktop') open();

  // ---------- Browser stand-in (only used outside the desktop app) ----------
  function mockApi() {
    const photos = {};
    let applied = null;
    let live = { on: false, running: false, screens: 0, mode: null, error: null, paused: false };
    return {
      status: async () => ({ windows: false, build: 0, win11: true, live, startup: false, saved: !!applied, applied, ttb: { installed: false }, waiting: null }),
      displays: async () => [
        { id: '1', label: 'Left screen', primary: true, width: 1920, height: 1080, x: 0 },
        { id: '2', label: 'Right screen', primary: false, width: 1920, height: 1080, x: 1920 },
      ],
      identify: async () => ({ ok: true }),
      media: async () => ({ state: 'none' }),
      apply: async p => {
        applied = { name: p.name, at: Date.now() };
        if (p.wallpaper && p.wallpaper.motion === 'animated') live = Object.assign({}, live, { on: true });
        return { ok: true, preview: true, steps: [], message: 'Preview mode: open Gel on Windows to change your desktop.' };
      },
      restore: async () => { applied = null; live = Object.assign({}, live, { on: false }); return { ok: true, message: 'Preview mode: nothing changed.' }; },
      ttb: async () => ({ ok: false, message: 'TranslucentTB only runs on Windows.' }),
      live: async () => ({ ok: true, state: live }),
      setStartup: async () => ({ ok: true, startup: false }),
      island: (() => {
        let isl = { on: false, screen: 'main', idle: 'line', popups: { song: true, volume: true, gel: true }, shortcut: true, taskbar: false };
        return async (action, patch) => {
          if (action === 'set' && patch) {
            isl = Object.assign({}, isl, patch, { popups: Object.assign({}, isl.popups, patch.popups || {}) });
            if (patch.taskbar === true) isl.on = true;
            if (!isl.on) isl.taskbar = false;
          }
          return { ok: true, settings: isl };
        };
      })(),
      glass: (() => {
        let g = { on: false, dock: true, bar: true, hideTaskbar: true, screens: 'all', size: 52, hide: 'smart', bounce: true, clock: true, look: 'clear', shortcut: true, pods: true, quiet: false };
        return async r => { if (r.action === 'set') g = Object.assign({}, g, r.patch); return { ok: true, settings: g }; };
      })(),
      openSettings: async () => ({ ok: true }),
      savePhoto: async ({ bytes }) => {
        const id = `mine:${Array.from({ length: 40 }, () => Math.floor(Math.random() * 16).toString(16)).join('')}.png`;
        photos[id] = bytes;
        return { ok: true, id };
      },
      photoData: async id => (photos[id] ? { ok: true, mime: 'image/png', bytes: photos[id] } : { ok: false }),
      onEvent: () => () => {},
    };
  }
})();
