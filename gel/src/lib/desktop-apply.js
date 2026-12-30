/* What Gel sends to Windows for a desktop theme: the pictures (one per screen shape), the taskbar
   and Windows' colours. Used by the Desktop section and by the island's theme flicking.
   The caller paints (render) because painting needs a canvas; works in the window and in tests. */
(function (root) {
  // render(width, height, particles) -> Promise<Uint8Array> of a PNG
  async function buildPayload({ D, theme, settings, displays, render }) {
    const th = theme;
    const st = settings;
    const payload = { name: th.name, colors: th.colors, taskbar: D.taskbarPlan(th, st), windows: D.windowsPlan(th, st) };
    if (!st.wallpaper.on) return payload;
    // A picture painted for each screen shape, so every screen shows the whole scene
    const sizes = D.wallpaperSizes(displays || []);
    const { width, height } = sizes.main;
    const animated = st.wallpaper.motion === 'animated';
    const screens = [];
    if (animated) {
      for (const o of sizes.others) screens.push({ ids: o.ids, base: await render(o.width, o.height, false) });
    }
    payload.wallpaper = {
      motion: st.wallpaper.motion,
      still: await render(width, height, th.effect !== 'none'),
      base: animated ? await render(width, height, false) : null,
      screens,
      live: animated ? D.livePlan(th, st) : null,
    };
    return payload;
  }

  // Gel's own themes in gallery order, then your saved ones
  function themeList({ D, saved }) {
    return D.THEMES.map(p => D.fromPreset(p)).concat(Array.isArray(saved) ? saved : []);
  }

  // The next (dir 1) or previous (dir -1) theme, going round. A theme you've edited counts as
  // the one it came from.
  function stepTheme(list, current, dir) {
    if (!list.length) return null;
    const c = current || {};
    let i = c.savedId ? list.findIndex(t => t.savedId === c.savedId) : -1;
    if (i < 0 && c.presetId) i = list.findIndex(t => !t.savedId && t.presetId === c.presetId);
    if (i < 0) return dir > 0 ? list[0] : list[list.length - 1];
    return list[(i + (dir > 0 ? 1 : -1) + list.length) % list.length];
  }

  const api = { buildPayload, themeList, stepTheme };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.Gel = root.Gel || {}; root.Gel.desktopApply = api; }
})(typeof window !== 'undefined' ? window : globalThis);
