/* Island themes: how Gel Island looks. Shared by the island page (which paints it), Gel's window
   (the gallery in the Island tab) and Gel's main process (which checks the saved choice).
   Each theme gives the island's CSS variables, where its glow colour comes from ('cover' means
   the album art) and, for some, particles that drift inside the open island. Pieces of a look
   that variables can't give (Aurora's moving light, Neon's glowing edge, Manga's ink outline,
   Retro's scan lines) are in island.css under [data-skin="..."]. */
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? require('./color.js') : root.Gel.color;

  const SKINS = [
    { id: 'midnight', name: 'Midnight', note: 'Pure black, like the iPhone. The glow takes the album art colour.', preview: { bg: '#000000', ink: '#f5f5f7', accent: '#ff5fa2' } },
    { id: 'desktop', name: 'Match my desktop', note: 'Your desktop theme\'s colours, with its particles inside when it opens.', preview: { bg: 'linear-gradient(135deg, #0A0816, #140F2B)', ink: '#F5F2FF', accent: '#FF5FA2' } },
    { id: 'glass', name: 'Glass', note: 'See-through and tinted, with a soft light edge.', preview: { bg: 'linear-gradient(135deg, rgba(40,40,52,.55), rgba(20,20,28,.7))', ink: '#ffffff', accent: '#9fd8ff' } },
    { id: 'neon', name: 'Neon', note: 'Black with an edge that glows in the song\'s colour.', preview: { bg: '#050508', ink: '#ffffff', accent: '#29f0ff' } },
    { id: 'sakura', name: 'Sakura', note: 'A pink blossom gradient with petals drifting inside.', preview: { bg: 'linear-gradient(135deg, #C2185B, #7B3FC4)', ink: '#ffffff', accent: '#ffc1dc' } },
    { id: 'aurora', name: 'Aurora', note: 'Slowly moving green and blue light.', preview: { bg: 'linear-gradient(135deg, #04121A, #0B2A2E)', ink: '#eafff7', accent: '#3dffb2' } },
    { id: 'pastel', name: 'Pastel', note: 'A light island with dark text.', preview: { bg: '#FDF4FA', ink: '#2A2233', accent: '#ff8fc4' } },
    { id: 'gold', name: 'Gold', note: 'Black with a thin gold rim and a warm glow.', preview: { bg: '#0B0906', ink: '#FBF3DC', accent: '#D4AF37' } },
    { id: 'manga', name: 'Manga', note: 'Paper white with a bold ink outline, like a comic panel.', preview: { bg: '#FFFDF7', ink: '#111111', accent: '#ff3b3b' } },
    { id: 'retro', name: 'Retro', note: 'A green computer screen with terminal text and scan lines.', preview: { bg: '#031A0B', ink: '#5DFF8B', accent: '#5DFF8B' } },
    { id: 'custom', name: 'My own colours', note: 'Pick the island colour and the glow colour.', preview: { bg: '#1A1033', ink: '#ffffff', accent: '#FF2E88' } },
  ];
  const IDS = SKINS.map(s => s.id);

  const HEAD = "'Gel Display', 'Segoe UI', sans-serif";
  const alpha = (hex, a) => { const { r, g, b } = C.hexToRgb(hex); return `rgba(${r}, ${g}, ${b}, ${a})`; };
  // Text that reads well on a colour: the given ink if it does, otherwise black or white
  function readable(bg, ink) {
    if (ink && C.contrast(ink, bg) >= 4.5) return ink;
    return C.contrast('111111', bg) >= C.contrast('FFFFFF', bg) ? '111111' : 'FFFFFF';
  }
  function dark(bg, ink, extra) {
    return Object.assign({
      '--isl-bg': bg.startsWith('linear') || bg.startsWith('rgba') ? bg : `#${bg.replace('#', '')}`,
      '--ink': `#${ink}`,
      '--soft': alpha(ink, 0.62),
      '--faint': alpha(ink, 0.14),
      '--on-ink': C.luminance(ink) > 0.4 ? '#000000' : '#FFFFFF',
      '--rim': `0 0 0 0.5px ${alpha(ink, 0.1)}`,
      '--chip': alpha(ink, 0.16),
      '--head': HEAD,
    }, extra || {});
  }

  function resolve(id, ctx) {
    const c = ctx || {};
    const skin = IDS.includes(id) ? id : 'midnight';
    const out = (base, vars, accent, extra) => Object.assign({ id: skin, base, light: C.luminance(base) > 0.45, vars, accent, fx: null }, extra || {});
    switch (skin) {
      case 'desktop': {
        const th = c.theme && c.theme.colors ? c.theme : null;
        const k = th ? th.colors : { bg: '140F2B', deep: '0A0816', accent: 'FF5FA2', accent2: '9B6BFF', ink: 'F5F2FF' };
        // Text has to read on both ends of the gradient
        let ink = readable(k.bg, k.ink);
        if (C.contrast(ink, k.deep) < 4.5) ink = readable(k.deep, ink);
        const effect = th && th.effect && th.effect !== 'none' ? th.effect : null;
        const colors = effect ? (typeof c.particleColors === 'function' ? c.particleColors(effect, k) : [k.accent]).map(h => `#${String(h).replace('#', '').toUpperCase()}`) : [];
        return out(k.bg, dark(`linear-gradient(135deg, #${k.deep}, #${k.bg})`, ink), `#${k.accent}`, { fx: effect ? { effect, colors } : null });
      }
      case 'glass':
        return out('22222C', dark('linear-gradient(135deg, rgba(40, 40, 52, 0.62), rgba(18, 18, 26, 0.78))', 'FFFFFF', {
          '--rim': '0 0 0 1px rgba(255, 255, 255, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.28)',
        }), 'cover');
      case 'neon':
        return out('050508', dark('050508', 'FFFFFF'), 'cover');
      case 'sakura':
        return out('9C2A8A', dark('linear-gradient(135deg, #C2185B, #7B3FC4)', 'FFFFFF', { '--chip': 'rgba(255, 255, 255, 0.22)' }), '#FFC1DC',
          { fx: { effect: 'petals', colors: ['#FFD6E8', '#FFFFFF', '#FF9EC9'] } });
      case 'aurora':
        return out('04121A', dark('#04121A', 'EAFFF7'), '#3DFFB2');
      case 'pastel':
        return out('FDF4FA', dark('FDF4FA', '2A2233', { '--rim': '0 0 0 1px rgba(42, 34, 51, 0.08)', '--chip': '#EEDFF0' }), 'cover');
      case 'gold':
        return out('0B0906', dark('0B0906', 'FBF3DC', { '--rim': '0 0 0 1px rgba(212, 175, 55, 0.85), inset 0 0 0 1px rgba(255, 236, 170, 0.12)' }), '#D4AF37');
      case 'manga':
        return out('FFFDF7', dark('FFFDF7', '111111', { '--rim': '0 0 0 2.5px #111111, 4px 4px 0 2.5px #111111', '--chip': '#111111', '--head': "'Gel Display', 'Arial Black', sans-serif" }), 'cover');
      case 'retro':
        return out('031A0B', dark('031A0B', '5DFF8B', { '--head': "Consolas, 'Cascadia Mono', 'Courier New', monospace", '--rim': '0 0 0 1px rgba(93, 255, 139, 0.35)' }), '#5DFF8B');
      case 'custom': {
        const bg = C.normHex((c.custom || {}).bg) || '000000';
        const glow = C.normHex((c.custom || {}).glow);
        const ink = readable(bg, 'F5F5F7');
        return out(bg, dark(bg, ink), glow ? `#${glow}` : 'cover');
      }
      default:
        return out('000000', {
          '--isl-bg': '#000', '--ink': '#f5f5f7', '--soft': 'rgba(245, 245, 247, 0.6)', '--faint': 'rgba(245, 245, 247, 0.14)',
          '--on-ink': '#000000', '--rim': '0 0 0 0.5px rgba(255, 255, 255, 0.08)', '--chip': '#2b2b33', '--head': HEAD,
        }, 'cover');
    }
  }

  const api = { SKINS, IDS, resolve };
  if (isNode) module.exports = api;
  else (root.Gel = root.Gel || {}).islandSkins = api;
})(typeof window !== 'undefined' ? window : globalThis);
