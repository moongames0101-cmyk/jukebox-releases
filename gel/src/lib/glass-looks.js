/* The glass desktop's looks: the colour of the glass and of the dock's icons. Shared by the dock,
   the panels, Gel's window (the Glass tab) and the settings check. Each look can bring a desktop
   theme with it (theme), so the wallpaper matches. */
(function (root) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const C = isNode ? require('./color.js') : root.Gel.color;
  // icons: null keeps every app's own colours; otherwise dark parts take the first colour, light parts the second
  const LOOKS = [
    { id: 'clear', name: 'Clear', note: 'Clear glass, every app in its own colours.', theme: 'dt-glass-ring', dark: false, tint: 'FFFFFF', accent: '2F6BFF', icons: null },
    { id: 'rose', name: 'Ribbon red', note: 'Pink glass and pink icons.', theme: 'dt-red-ribbon', dark: false, tint: 'FFD3D8', accent: 'E8315B', icons: ['E8396B', 'FFF1F4'] },
    { id: 'blue', name: 'Deep blue', note: 'Blue glass and blue icons.', theme: 'dt-glass-ring', dark: true, tint: '143A7A', accent: '6FB2FF', icons: ['1F5BD6', 'F0F6FF'] },
    { id: 'dark', name: 'Smoke', note: 'Black glass and grey icons, for dark rooms.', theme: 'dt-dark-tubes', dark: true, tint: '101014', accent: 'D8D8E0', icons: ['3C3C42', 'F4F4F6'] },
    { id: 'theme', name: 'Match my desktop', note: "Your desktop theme's colours.", theme: null, dark: true, tint: '140F2B', accent: 'FF5FA2', icons: ['FF5FA2', 'FFF4FA'] },
  ];
  const IDS = LOOKS.map(l => l.id);
  // light: how light the wallpaper is behind the glass (0 to 1), when that's known
  function resolve(id, theme, light) {
    const l = Object.assign({}, LOOKS.find(x => x.id === id) || LOOKS[0]);
    if (l.id === 'clear' && light != null && light < 0.5) { l.dark = true; l.tint = '1A2136'; l.accent = '6FB2FF'; }
    if (l.id === 'theme' && theme && theme.colors) {
      const k = theme.colors;
      l.dark = C.luminance(k.bg) < 0.35; l.tint = k.bg; l.accent = k.accent;
      // Icons need to stand out from their own middle: a bright accent is taken darker
      let deep = k.accent;
      const pale = C.mix(k.accent, 'FFFFFF', 0.94);
      for (let i = 0; i < 12 && C.contrast(deep, pale) < 3.2; i++) deep = C.mix(deep, '000000', 0.1);
      l.icons = [deep, pale];
    }
    l.ink = l.dark ? 'F7F8FC' : '10182C';
    return l;
  }
  const api = { LOOKS, IDS, resolve };
  if (isNode) module.exports = api; else (root.Gel = root.Gel || {}).glassLooks = api;
})(typeof window !== 'undefined' ? window : globalThis);
