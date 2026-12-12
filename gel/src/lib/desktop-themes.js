/* Gel's Desktop themes: the wallpaper, the taskbar and Windows' colours, all from five colours.
   All names, colours and art direction here are Gel's own. Works in the window and in tests. */
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? require('./color.js') : root.Gel.color;
  const G = isNode ? require('./glyphs.js') : root.Gel.glyphs;

  const GROUPS = [
    { id: 'glass', name: 'Glass and glow' },
    { id: 'anime', name: 'Anime' },
    { id: 'neon', name: 'Neon and games' },
    { id: 'calm', name: 'Calm and light' },
  ];

  // The pictures Gel can paint. Every one is drawn fresh in your colours, at your screen's size.
  const SCENES = [
    { id: 'glass', name: 'Glass', blurb: 'Frosted panes over a glow' },
    { id: 'aurora', name: 'Aurora', blurb: 'Northern lights over hills' },
    { id: 'horizon', name: 'Neon horizon', blurb: 'A striped sun over a neon grid' },
    { id: 'blossom', name: 'Blossom', blurb: 'Branches in bloom under the moon' },
    { id: 'hills', name: 'Starry hills', blurb: 'Stars over rolling hills' },
    { id: 'waves', name: 'Waves', blurb: 'Layers of colour rolling in' },
    { id: 'jelly', name: 'Jelly', blurb: 'Gel the jelly among bubbles' },
    { id: 'burst', name: 'Speed lines', blurb: 'Anime action lines and dots' },
    { id: 'soft', name: 'Soft glow', blurb: 'A calm, simple gradient' },
    { id: 'photo', name: 'Your picture', blurb: 'A picture of yours, tinted' },
  ];
  const SCENE_IDS = SCENES.map(s => s.id);
  const EFFECTS = ['none', 'petals', 'leaves', 'snow', 'rain', 'bubbles', 'hearts', 'sparkles', 'stars', 'embers', 'fireflies'];

  const t = (id, group, name, blurb, colors, scene, effect, emblem, extra) => Object.assign(
    { id, group, name, blurb, colors, scene, effect, emblem, mascot: false }, extra || {});
  const c = (bg, deep, accent, accent2, ink) => ({ bg, deep, accent, accent2, ink });

  const THEMES = [
    // Glass and glow: Gel's own look
    t('dt-gel-glass', 'glass', 'Gel Glass', 'Frosted panes, pink and violet glow', c('140F2B', '0A0816', 'FF5FA2', '9B6BFF', 'F5F2FF'), 'glass', 'sparkles', 'gel'),
    t('dt-jelly-pop', 'glass', 'Jelly Pop', 'Gel the jelly in a bubbly sea', c('1B1035', '0C0820', 'FF5FA2', '3EE0FF', 'F5F2FF'), 'jelly', 'bubbles', 'jelly', { mascot: true }),
    t('dt-aurora', 'glass', 'Aurora Night', 'Green and cyan lights in the sky', c('0A1A2A', '040B14', '5CF2B5', '3EE0FF', 'E6FFF6'), 'aurora', 'stars', 'star'),
    t('dt-sunset', 'glass', 'Sunset Haze', 'Orange and pink waves', c('2A1230', '140818', 'FF8A3D', 'FF4F8B', 'FFF1E8'), 'waves', 'embers', 'sparkle'),
    // Anime
    t('dt-sakura-moon', 'anime', 'Sakura Moon', 'Blossom under a big moon', c('2A1534', '120A1C', 'FF8FB8', 'C69BFF', 'FDEFF5'), 'blossom', 'petals', 'sakura'),
    t('dt-sakura-day', 'anime', 'Sakura Day', 'Pink blossom on a spring sky', c('FFEAF1', 'F7B8CE', 'E0567A', 'FFB38A', '3B1F2B'), 'blossom', 'petals', 'sakura'),
    t('dt-neo-tokyo', 'anime', 'Neo Tokyo', 'Neon city sun in the rain', c('120F2E', '070612', 'FF2E88', '3EE0FF', 'E6F1FF'), 'horizon', 'rain', 'bolt'),
    t('dt-shonen', 'anime', 'Shonen Spirit', 'Blazing speed lines', c('2A120A', '0F0705', 'FF6A00', 'FFC21A', 'FFF4EA'), 'burst', 'embers', 'flame'),
    t('dt-spirit-forest', 'anime', 'Spirit Forest', 'Fireflies over mossy hills', c('12302A', '06140F', '7FE3B0', 'DFFFE9', 'E3F4EA'), 'hills', 'fireflies', 'leaf'),
    t('dt-shrine', 'anime', 'Moonlit Shrine', 'Indigo night, vermilion glow', c('1A1C46', '0A0B22', 'E8452C', 'FFB36B', 'F4EEDF'), 'hills', 'fireflies', 'gate'),
    t('dt-magical', 'anime', 'Magical Girl', 'Pastel sparkles and stars', c('FFEFF8', 'FFC6E4', 'FF4FA3', '9B6BFF', '4A1D3F'), 'burst', 'sparkles', 'star'),
    // Neon and games
    t('dt-arcade', 'neon', 'Arcade', 'Synthwave sun and a neon grid', c('1A0838', '07010F', 'FF3EC8', '3EE0FF', 'F2E9FF'), 'horizon', 'stars', 'pixel'),
    t('dt-cyber', 'neon', 'Cyber Lime', 'Acid green on deep black', c('0C1A14', '030806', 'B6FF3B', '3EE0FF', 'EFFFE0'), 'glass', 'sparkles', 'bolt'),
    t('dt-mecha', 'neon', 'Mecha Pilot', 'Hazard yellow action lines', c('22272F', '0E1115', 'FFC21A', 'FF5F3D', 'E6E9ED'), 'burst', 'none', 'gear'),
    t('dt-ocean', 'neon', 'Deep Sea', 'Bubbles rising through blue', c('062A3D', '02101A', '2FE0D0', '3E8BFF', 'E6FAFF'), 'waves', 'bubbles', 'bubble', { mascot: true }),
    // Calm and light
    t('dt-midnight', 'calm', 'Midnight', 'Quiet graphite and soft blue', c('1A1D26', '0B0C10', '8EA2FF', '6EE7F9', 'E8ECF8'), 'soft', 'none', 'moon'),
    t('dt-ramune', 'calm', 'Ramune Soda', 'Summer sky and fizz', c('E4F5FF', 'A9DCFF', '1E9BFF', '5CF2B5', '0F2E4A'), 'waves', 'bubbles', 'bubble'),
    t('dt-snow', 'calm', 'Snow Day', 'Pale hills and falling snow', c('EAF1FA', 'B9CCE6', '4A7BD8', '9EC1FF', '1B2A44'), 'hills', 'snow', 'snowflake'),
    t('dt-peach', 'calm', 'Peach Glass', 'Warm, light and frosted', c('FFF1E8', 'FFC9B0', 'FF7A59', 'FFB3D1', '3A1F18'), 'glass', 'none', 'heart'),
  ];

  function presetOf(id) { return THEMES.find(x => x.id === id) || null; }

  function defaultSettings() {
    return {
      wallpaper: { on: true, motion: 'still', amount: 0.5, speed: 1, clock: true, nowPlaying: true, nowPlayingScreen: 'all', words: '', pauseCovered: true, startup: true, photoTint: 0.35 },
      taskbar: { glass: true, look: 'acrylic', tint: 'deep', strength: 0.45, maximised: 'keep', align: 'keep' },
      windows: { mode: 'theme', accent: 'theme', custom: 'FF5FA2', accentBars: false, accentTitles: false },
    };
  }

  const pick = (v, list, d) => (list.includes(v) ? v : d);
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? C.clamp(n, lo, hi) : d; };

  function sanitizeSettings(s) {
    const d = defaultSettings();
    const src = s && typeof s === 'object' ? s : {};
    const w = Object.assign({}, d.wallpaper, src.wallpaper);
    const tb = Object.assign({}, d.taskbar, src.taskbar);
    const wi = Object.assign({}, d.windows, src.windows);
    return {
      wallpaper: {
        on: w.on !== false,
        motion: pick(w.motion, ['still', 'animated'], 'still'),
        amount: num(w.amount, 0.1, 1, 0.5),
        speed: num(w.speed, 0.4, 2.5, 1),
        clock: w.clock !== false,
        nowPlaying: w.nowPlaying !== false,
        nowPlayingScreen: /^(all|-?\d{1,20})$/.test(String(w.nowPlayingScreen)) ? String(w.nowPlayingScreen) : 'all',
        words: String(w.words || '').slice(0, 32),
        pauseCovered: w.pauseCovered !== false,
        startup: w.startup !== false,
        photoTint: num(w.photoTint, 0, 0.8, 0.35),
      },
      taskbar: {
        glass: tb.glass !== false,
        look: pick(tb.look, ['acrylic', 'blur', 'clear', 'opaque'], 'acrylic'),
        tint: pick(tb.tint, ['deep', 'accent', 'accent2'], 'deep'),
        strength: num(tb.strength, 0.05, 0.95, 0.45),
        maximised: pick(tb.maximised, ['keep', 'solid'], 'keep'),
        align: pick(tb.align, ['keep', 'left', 'center'], 'keep'),
      },
      windows: {
        mode: pick(wi.mode, ['theme', 'dark', 'light', 'keep'], 'theme'),
        accent: pick(wi.accent, ['theme', 'accent2', 'custom', 'keep'], 'theme'),
        custom: C.normHex(wi.custom) || 'FF5FA2',
        accentBars: wi.accentBars === true,
        accentTitles: wi.accentTitles === true,
      },
    };
  }

  function sanitizeColors(cs, fallback) {
    const f = fallback || THEMES[0].colors;
    const out = {};
    for (const k of ['bg', 'deep', 'accent', 'accent2', 'ink']) out[k] = C.normHex(cs && cs[k]) || f[k];
    return out;
  }

  function sanitizeTheme(th) {
    const base = presetOf(th && th.presetId) || THEMES[0];
    const src = th && typeof th === 'object' ? th : {};
    return {
      name: String(src.name || base.name).slice(0, 40),
      colors: sanitizeColors(src.colors, base.colors),
      scene: pick(src.scene, SCENE_IDS, base.scene),
      effect: pick(src.effect, EFFECTS, base.effect),
      emblem: src.emblem === null ? null : (G.GLYPHS[src.emblem] ? src.emblem : base.emblem),
      mascot: typeof src.mascot === 'boolean' ? src.mascot : base.mascot,
      photo: typeof src.photo === 'string' && /^mine:[0-9a-f]{40}\.(png|jpg|webp|gif)$/.test(src.photo) ? src.photo : null,
      presetId: presetOf(src.presetId) ? src.presetId : null,
      savedId: typeof src.savedId === 'string' ? src.savedId : null,
    };
  }

  function fromPreset(p) {
    return sanitizeTheme({ name: p.name, colors: p.colors, scene: p.scene, effect: p.effect, emblem: p.emblem, mascot: p.mascot, presetId: p.id });
  }

  const isLight = colors => C.luminance(colors.bg) > 0.45;

  // Your Spotify theme's colours, turned into a desktop theme
  function fromSpotify(sp) {
    if (!sp || !sp.colors) return null;
    const k = sp.colors;
    const st = sp.style || {};
    const bg = C.normHex(k.main) || '121212';
    const ink = C.normHex(k.text) || (C.isDark(bg) ? 'FFFFFF' : '111111');
    const accent = C.normHex(k['button-active']) || C.normHex(k.button) || 'FF5FA2';
    const aurora = st.aurora && Array.isArray(st.aurora.colors) ? st.aurora.colors.map(C.normHex).filter(Boolean) : [];
    const accent2 = aurora.find(x => x !== accent) || C.normHex(k.button) || C.mix(accent, ink, 0.35);
    const deep = C.normHex(k.sidebar) || C.mix(bg, '000000', 0.35);
    const light = C.luminance(bg) > 0.45;
    const effect = st.fx && EFFECTS.includes(st.fx.effect) ? st.fx.effect : 'none';
    const glyph = st.layout && G.GLYPHS[st.layout.glyph] ? st.layout.glyph : 'gel';
    const scene = effect === 'petals' ? 'blossom' : effect === 'bubbles' ? 'waves' : effect === 'stars' || effect === 'fireflies' || effect === 'snow' ? 'hills'
      : st.aurora && st.aurora.on ? 'glass' : light ? 'soft' : 'glass';
    return sanitizeTheme({ name: `${sp.name || 'Spotify'} desktop`, colors: { bg, deep, accent, accent2: accent2 === accent ? C.mix(accent, 'FFFFFF', 0.4) : accent2, ink }, scene, effect, emblem: glyph, mascot: false });
  }

  // Colours for the moving (or frozen) particles
  function particleColors(effect, k) {
    const m = C.mix;
    const light = isLight(k);
    switch (effect) {
      case 'petals': return [k.accent, m(k.accent, 'FFFFFF', 0.45), k.accent2];
      case 'leaves': return [k.accent, k.accent2, m(k.accent, 'FFB347', 0.4)];
      case 'snow': return light ? [m(k.accent2, k.ink, 0.25), 'FFFFFF', k.accent2] : ['FFFFFF', m('FFFFFF', k.accent2, 0.25)];
      case 'rain': return [m(k.accent2, light ? k.ink : 'FFFFFF', 0.3), k.accent];
      case 'bubbles': return [k.accent2, k.accent, light ? m(k.accent2, k.ink, 0.3) : 'FFFFFF'];
      case 'hearts': return [k.accent, m(k.accent, 'FFFFFF', 0.4), k.accent2];
      case 'sparkles': return [k.accent, k.accent2, light ? m(k.accent, k.ink, 0.3) : 'FFFFFF'];
      case 'stars': return light ? [m(k.accent, k.ink, 0.4), k.accent2] : ['FFFFFF', m('FFFFFF', k.accent2, 0.3), k.accent];
      case 'embers': return [k.accent, m(k.accent, 'FFE08A', 0.5), k.accent2];
      case 'fireflies': return [m(k.accent, 'FFFFE0', 0.5), k.accent, k.accent2];
      default: return [k.accent];
    }
  }

  // ---------- What gets sent to Windows ----------

  function taskbarPlan(theme, settings) {
    const k = theme.colors;
    const s = settings.taskbar;
    const base = s.tint === 'accent' ? k.accent : s.tint === 'accent2' ? k.accent2 : k.deep;
    const scale = { acrylic: 1, blur: 0.8, clear: 0.6, opaque: 1 }[s.look];
    const alpha = s.look === 'opaque' ? 255 : Math.round(C.clamp(s.strength * scale, 0, 1) * 255);
    return {
      glass: s.glass,
      look: s.look,
      color: base + alpha.toString(16).padStart(2, '0').toUpperCase(),
      solid: isLight(k) ? k.deep : C.mix(k.deep, '000000', 0.2),
      maximised: s.maximised,
      align: s.align === 'keep' ? null : s.align,
    };
  }

  function windowsPlan(theme, settings) {
    const s = settings.windows;
    const k = theme.colors;
    const mode = s.mode === 'theme' ? (isLight(k) ? 'light' : 'dark') : s.mode === 'keep' ? null : s.mode;
    const accent = s.accent === 'theme' ? k.accent : s.accent === 'accent2' ? k.accent2 : s.accent === 'custom' ? s.custom : null;
    if (!mode && !accent) return null;
    return {
      mode,
      accent,
      accentBars: accent ? s.accentBars : null,
      accentTitles: accent ? s.accentTitles : null,
      transparency: null,
    };
  }

  function livePlan(theme, settings) {
    const k = theme.colors;
    const w = settings.wallpaper;
    return {
      effect: theme.effect,
      colors: particleColors(theme.effect, k),
      glow: [k.accent, k.accent2, C.mix(k.accent, k.accent2, 0.5)],
      amount: w.amount,
      speed: w.speed,
      drift: true,
      clock: w.clock,
      clockInk: k.ink,
      clockGlow: k.accent,
      bg: k.bg,
      pauseCovered: w.pauseCovered,
      media: w.nowPlaying,
      mediaScreen: w.nowPlayingScreen,
    };
  }

  // Which pictures to paint for your screens. Every screen shape gets its own picture, painted at
  // the biggest size of that shape, so nothing is cut off. The scenes are made for wide pictures,
  // so a screen turned upright gets a square one, and shows the middle of it.
  // main: the picture for the main screen (also the still Windows wallpaper); others: the rest.
  function wallpaperSizes(displays) {
    const groups = [];
    for (const d of Array.isArray(displays) ? displays : []) {
      let w = Number(d.width) || 1920, h = Number(d.height) || 1080;
      if (h > w) w = h;
      const k = Math.min(3840 / Math.max(w, h), Math.max(1, 640 / Math.max(w, h)));
      const width = Math.round(w * k), height = Math.round(h * k);
      const key = (width / height).toFixed(2);
      let g = groups.find(x => x.key === key);
      if (!g) { g = { key, width, height, ids: [], primary: false }; groups.push(g); }
      if (width > g.width) { g.width = width; g.height = height; }
      g.ids.push(String(d.id));
      if (d.primary) g.primary = true;
    }
    const plain = g => ({ width: g.width, height: g.height, ids: g.ids });
    if (!groups.length) return { main: { width: 1920, height: 1080, ids: [] }, others: [] };
    const main = groups.find(g => g.primary) || groups[0];
    return { main: plain(main), others: groups.filter(g => g !== main).map(plain) };
  }

  const api = {
    GROUPS, SCENES, THEMES, EFFECTS, presetOf, defaultSettings, sanitizeSettings, sanitizeTheme, sanitizeColors,
    fromPreset, fromSpotify, isLight, particleColors, taskbarPlan, windowsPlan, livePlan, wallpaperSizes,
  };
  if (isNode) module.exports = api;
  else (root.Gel = root.Gel || {}).desktop = api;
})(typeof window !== 'undefined' ? window : globalThis);
