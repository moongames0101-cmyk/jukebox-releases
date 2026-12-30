/* Gel's Desktop themes: the wallpaper, the taskbar and Windows' colours, all from five colours.
   All names, colours and art direction here are Gel's own. Works in the window and in tests. */
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? require('./color.js') : root.Gel.color;
  const G = isNode ? require('./glyphs.js') : root.Gel.glyphs;

  const GROUPS = [
    { id: 'space', name: 'Space' },
    { id: 'scapes', name: 'Big views' },
    { id: 'city', name: 'City nights' },
    { id: 'water', name: 'Water' },
    { id: 'glass', name: 'Glass and glow' },
    { id: 'anime', name: 'Anime' },
    { id: 'neon', name: 'Neon and games' },
    { id: 'calm', name: 'Calm and light' },
  ];

  // The pictures Gel can paint. Every one is drawn fresh in your colours, at your screen's size.
  const SCENES = [
    { id: 'blackhole', name: 'Black hole', blurb: 'A glowing disk bent round a black hole' },
    { id: 'planet', name: 'Ringed planet', blurb: 'A giant world with rings and a moon' },
    { id: 'peaks', name: 'Mirror lake', blurb: 'Mountains mirrored in a still lake' },
    { id: 'dunes', name: 'Desert stars', blurb: 'Dunes under the Milky Way' },
    { id: 'islands', name: 'Sky islands', blurb: 'Floating islands above the clouds' },
    { id: 'meadow', name: 'Meadow', blurb: 'Tall grass under big clouds' },
    { id: 'grove', name: 'Misty forest', blurb: 'Light through tall trees in fog' },
    { id: 'skyline', name: 'City lights', blurb: 'A skyline mirrored in the bay' },
    { id: 'alley', name: 'Neon alley', blurb: 'Signs glowing on a wet street' },
    { id: 'rainglass', name: 'Rainy window', blurb: 'City lights through raindrops' },
    { id: 'lanterns', name: 'Lantern lake', blurb: 'Lanterns rising over still water' },
    { id: 'torii', name: 'Sea gate', blurb: 'A shrine gate standing in the sea' },
    { id: 'reef', name: 'Reef', blurb: 'Sunbeams under the sea' },
    { id: 'glass', name: 'Glass', blurb: 'Frosted panes over a glow' },
    { id: 'ring', name: 'Glass ring', blurb: 'A huge ring of polished glass' },
    { id: 'ribbon', name: 'Glass ribbon', blurb: 'Glossy tubes sweeping past' },
    { id: 'tubes', name: 'Dark tubes', blurb: 'Soft light round smooth black shapes' },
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
    t('dt-glass-ring', 'glass', 'Glass Ring', 'A huge ring of blue glass', c('DDE5F8', 'A9C6EE', '2F6BC9', 'BFE0FA', '10204A'), 'ring', 'none', null),
    t('dt-red-ribbon', 'glass', 'Red Ribbon', 'Glossy red sweeping over pink', c('F8D9D8', 'F0B5B8', 'C8102E', 'FFB3B8', '4A0714'), 'ribbon', 'none', null),
    t('dt-dark-tubes', 'glass', 'Smoke', 'Soft light round smooth black shapes', c('17171B', '08080A', 'D8D8E0', '8A8A96', 'F4F4F6'), 'tubes', 'none', null),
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
    // Space
    t('dt-event-horizon', 'space', 'Event Horizon', 'A black hole with a golden disk', c('0B0812', '030205', 'FFB347', 'FF5A1F', 'FFF3E6'), 'blackhole', 'none', 'planet'),
    t('dt-cold-singularity', 'space', 'Cold Singularity', 'A black hole in icy blue light', c('070B18', '02040A', '6FD3FF', 'B26BFF', 'EAF6FF'), 'blackhole', 'none', 'star'),
    t('dt-crimson-void', 'space', 'Crimson Void', 'A black hole glowing pink and red', c('12060C', '050103', 'FF4D6D', '8A3CFF', 'FFE9EE'), 'blackhole', 'stars', 'sparkle'),
    t('dt-ringworld', 'space', 'Ringworld', 'A giant ringed planet and its moon', c('0E0A1E', '05030C', 'FF9EC4', '8B6BFF', 'F4EEFF'), 'planet', 'stars', 'planet'),
    t('dt-jade-giant', 'space', 'Jade Giant', 'A green gas giant by a far sun', c('071612', '020806', '5CF2B5', '3EC6FF', 'E6FFF6'), 'planet', 'none', 'moon'),
    // Big views
    t('dt-alpine-dusk', 'scapes', 'Alpine Dusk', 'Snowy peaks mirrored in a lake', c('2A1838', '120A1C', 'FF9A6B', '9B7BFF', 'FFF1EA'), 'peaks', 'none', 'moon'),
    t('dt-glacier', 'scapes', 'Glacier Morning', 'Pale peaks over a still lake', c('E8F1FB', 'B5CBE6', '3E7BD6', '8FB8FF', '15243D'), 'peaks', 'snow', 'snowflake'),
    t('dt-desert-night', 'scapes', 'Desert Night', 'Dunes under the Milky Way', c('1A1024', '0A0610', 'FFB27A', 'B48CFF', 'FFF2E6'), 'dunes', 'none', 'star'),
    t('dt-dune-sea', 'scapes', 'Dune Sea', 'Warm sand under a bright sun', c('FFEAD6', 'F3C49A', 'E0763A', 'F2A65A', '3D1F10'), 'dunes', 'none', 'sun'),
    t('dt-skyward', 'scapes', 'Skyward', 'Floating islands above the clouds', c('E3F3FF', 'A8D8F5', '2F9BE0', '7FD6B8', '0F2D45'), 'islands', 'none', 'sun'),
    t('dt-dream-isles', 'scapes', 'Dream Isles', 'Sky islands at twilight', c('241433', '0F0818', 'FF8FB8', '8B7BFF', 'FBEFFF'), 'islands', 'sparkles', 'star'),
    t('dt-golden-hour', 'scapes', 'Golden Hour', 'Tall grass glowing at sunset', c('2B1A1E', '120A0C', 'FFB35C', 'FF7A8A', 'FFF0E0'), 'meadow', 'fireflies', 'sun'),
    t('dt-summer-field', 'scapes', 'Summer Field', 'A green meadow on a blue day', c('E6F4FF', 'A9D3F2', '3FA34D', '6FB7F0', '14301C'), 'meadow', 'petals', 'leaf'),
    t('dt-misty-forest', 'scapes', 'Misty Forest', 'Light through tall trees in fog', c('12251F', '06100C', '9BE7B8', '6FC2A0', 'E4F6EC'), 'grove', 'fireflies', 'leaf'),
    t('dt-frost-wood', 'scapes', 'Frost Wood', 'A pale winter forest', c('E9EFF6', 'B9C8DC', '5579B5', 'A8C4EE', '172338'), 'grove', 'snow', 'snowflake'),
    // City nights
    t('dt-city-lights', 'city', 'City Lights', 'A skyline glittering over the bay', c('120E2A', '06040F', 'FF5FA2', '5AC8FF', 'EEF0FF'), 'skyline', 'none', 'star'),
    t('dt-harbour-day', 'city', 'Harbour Day', 'A bright city by the water', c('E7F2FA', 'B4D2EA', '2D7FD3', '7CC8E8', '122638'), 'skyline', 'none', 'sun'),
    t('dt-neon-alley', 'city', 'Neon Alley', 'Signs glowing on a wet street', c('0F0B1E', '05030C', 'FF3E9A', '3EE0FF', 'F0EAFF'), 'alley', 'rain', 'bolt'),
    t('dt-night-market', 'city', 'Night Market', 'Warm lanterns and neon down an alley', c('1C0E10', '0A0405', 'FF8A3D', 'FF4F6E', 'FFF0E6'), 'alley', 'none', 'cat'),
    t('dt-rainy-window', 'city', 'Rainy Window', 'City lights through raindrops', c('140F24', '07050F', 'FF6FAE', '6FB7FF', 'F2EEFF'), 'rainglass', 'none', 'drop'),
    t('dt-soft-rain', 'city', 'Soft Rain', 'A misty window on a grey day', c('E9EDF3', 'BAC5D6', '6A7FA8', 'A4B7D9', '1E2638'), 'rainglass', 'none', 'drop'),
    // Water
    t('dt-lantern-night', 'water', 'Lantern Night', 'Lanterns rising over a still lake', c('140C1E', '07040C', 'FFA94D', 'FF6B6B', 'FFF1E2'), 'lanterns', 'none', 'sparkle'),
    t('dt-sea-gate', 'water', 'Sea Gate', 'A shrine gate in the sea at sunset', c('2A1426', '12080F', 'FF8A4C', 'C46BFF', 'FFF0E8'), 'torii', 'none', 'gate'),
    t('dt-morning-gate', 'water', 'Morning Gate', 'A shrine gate on a calm pink sea', c('FFE9EC', 'F5BBC8', 'D9455B', 'FF9EAE', '3A1520'), 'torii', 'petals', 'sakura'),
    t('dt-coral-light', 'water', 'Coral Light', 'Sunbeams under the sea', c('062538', '020E18', '3EE0D0', '4FA8FF', 'E6FBFF'), 'reef', 'bubbles', 'bubble'),
    t('dt-lagoon', 'water', 'Lagoon', 'Clear turquoise shallows', c('DFF8F6', '9FE3DE', '1E9E9A', '4FC3F7', '0E3133'), 'reef', 'bubbles', 'drop'),
  ];

  function presetOf(id) { return THEMES.find(x => x.id === id) || null; }

  function defaultSettings() {
    return {
      wallpaper: { on: true, motion: 'still', smooth: false, amount: 0.5, speed: 1, clock: true, nowPlaying: true, nowPlayingScreen: 'all', words: '', pauseCovered: true, startup: true, photoTint: 0.35, sceneMotion: true },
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
        sceneMotion: w.sceneMotion !== false,
        smooth: w.smooth === true,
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
      smooth: w.smooth === true,
      drift: true,
      clock: w.clock,
      clockInk: k.ink,
      clockGlow: k.accent,
      bg: k.bg,
      // the moving parts of the picture itself (only some scenes have them)
      scene: w.sceneMotion === false ? null : theme.scene,
      palette: [k.bg, k.deep, k.accent, k.accent2, k.ink],
      emblem: theme.emblem || null,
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
