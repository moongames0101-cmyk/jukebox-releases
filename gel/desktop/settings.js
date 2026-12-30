// What Gel's Desktop section writes to Windows, worked out from a theme. No Windows calls here,
// so all of it can be tested anywhere.

const C = require('../src/lib/color.js');

const KEY = {
  personalize: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
  dwm: 'HKCU:\\Software\\Microsoft\\Windows\\DWM',
  accent: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent',
  desktop: 'HKCU:\\Control Panel\\Desktop',
  advanced: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced',
};

// Everything Gel may change, by area. Gel saves these before its first change so
// "Back to my normal desktop" can put them back exactly.
const AREAS = {
  colours: [
    [KEY.personalize, 'AppsUseLightTheme'], [KEY.personalize, 'SystemUsesLightTheme'],
    [KEY.personalize, 'ColorPrevalence'], [KEY.personalize, 'EnableTransparency'],
    [KEY.dwm, 'AccentColor'], [KEY.dwm, 'ColorizationColor'], [KEY.dwm, 'ColorizationAfterglow'], [KEY.dwm, 'ColorPrevalence'],
    [KEY.accent, 'AccentPalette'], [KEY.accent, 'AccentColorMenu'], [KEY.accent, 'StartColorMenu'],
    [KEY.desktop, 'AutoColorization'],
  ],
  wallpaper: [[KEY.desktop, 'WallPaper'], [KEY.desktop, 'WallpaperStyle'], [KEY.desktop, 'TileWallpaper']],
  align: [[KEY.advanced, 'TaskbarAl']],
};
const itemsOf = area => AREAS[area].map(([path, name]) => ({ path, name }));

const LOOKS = ['acrylic', 'blur', 'clear', 'opaque'];
const MODES = ['dark', 'light'];
const ALIGNS = ['left', 'center'];
const HEX6 = /^[0-9A-F]{6}$/;
const HEX8 = /^[0-9A-F]{8}$/;

const hex6 = v => { const h = C.normHex(v); return h && HEX6.test(h) ? h : null; };
const hex8 = v => (typeof v === 'string' && HEX8.test(v.replace(/^#/, '').toUpperCase()) ? v.replace(/^#/, '').toUpperCase() : null);
const bool = v => (typeof v === 'boolean' ? v : null);
const int32 = n => n | 0;

// Windows keeps colours as 0xAABBGGRR numbers. The registry helper takes them signed.
function abgr(hex, alpha = 255) {
  const { r, g, b } = C.hexToRgb(hex);
  return int32(((alpha & 255) << 24) | (b << 16) | (g << 8) | r);
}
function argb(hex, alpha = 255) {
  const { r, g, b } = C.hexToRgb(hex);
  return int32(((alpha & 255) << 24) | (r << 16) | (g << 8) | b);
}

// The eight shades Windows keeps for an accent colour: three lighter, the colour, three darker,
// and one spare. Windows uses them for Start, the taskbar, buttons and links.
function accentShades(hex) {
  const base = hex6(hex) || '0078D4';
  const hsl = C.rgbToHsl(C.hexToRgb(base));
  const spare = C.rgbToHex(C.hslToRgb({ h: (hsl.h + 180) % 360, s: hsl.s, l: hsl.l }));
  return [
    C.mix(base, 'FFFFFF', 0.6), C.mix(base, 'FFFFFF', 0.4), C.mix(base, 'FFFFFF', 0.2), base,
    C.mix(base, '000000', 0.18), C.mix(base, '000000', 0.38), C.mix(base, '000000', 0.6), spare,
  ];
}
function accentPalette(hex) {
  const bytes = Buffer.alloc(32);
  accentShades(hex).forEach((h, i) => {
    const { r, g, b } = C.hexToRgb(h);
    bytes[i * 4] = r; bytes[i * 4 + 1] = g; bytes[i * 4 + 2] = b; bytes[i * 4 + 3] = 0;
  });
  return bytes;
}

const dword = (path, name, value) => ({ path, name, kind: 'DWord', value: int32(value) });

// Registry changes for Windows' dark or light mode and accent colour.
// `kinds` holds the type each value already has, so Gel writes them back the same way.
function coloursPlan(w, kinds = {}) {
  const out = [];
  if (w.mode) {
    const light = w.mode === 'light' ? 1 : 0;
    out.push(dword(KEY.personalize, 'AppsUseLightTheme', light), dword(KEY.personalize, 'SystemUsesLightTheme', light));
  }
  if (w.accent) {
    const shades = accentShades(w.accent);
    out.push(
      { path: KEY.accent, name: 'AccentPalette', kind: 'Binary', value: accentPalette(w.accent).toString('base64') },
      dword(KEY.accent, 'AccentColorMenu', abgr(shades[3])),
      dword(KEY.accent, 'StartColorMenu', abgr(shades[5])),
      dword(KEY.dwm, 'AccentColor', abgr(shades[3])),
      dword(KEY.dwm, 'ColorizationColor', argb(shades[3], 0xC4)),
      dword(KEY.dwm, 'ColorizationAfterglow', argb(shades[3], 0xC4)),
    );
    // Stop Windows from picking the accent out of the wallpaper again
    const k = kinds.AutoColorization === 'String' ? 'String' : 'DWord';
    out.push(k === 'String' ? { path: KEY.desktop, name: 'AutoColorization', kind: 'String', value: '0' } : dword(KEY.desktop, 'AutoColorization', 0));
  }
  if (w.accentBars != null) out.push(dword(KEY.personalize, 'ColorPrevalence', w.accentBars ? 1 : 0));
  if (w.accentTitles != null) out.push(dword(KEY.dwm, 'ColorPrevalence', w.accentTitles ? 1 : 0));
  if (w.transparency != null) out.push(dword(KEY.personalize, 'EnableTransparency', w.transparency ? 1 : 0));
  return out;
}

function alignPlan(align) {
  return [dword(KEY.advanced, 'TaskbarAl', align === 'left' ? 0 : 1)];
}

// Gel's pictures fill each screen (WallpaperStyle 10 is "Fill").
function wallpaperStylePlan() {
  return [
    { path: KEY.desktop, name: 'WallpaperStyle', kind: 'String', value: '10' },
    { path: KEY.desktop, name: 'TileWallpaper', kind: 'String', value: '0' },
  ];
}

// Values saved before Gel's first change, written back as they were (missing ones are removed).
function restorePlan(saved, skip = []) {
  return (saved || [])
    .filter(v => v && v.path && v.name && !skip.includes(v.name))
    .map(v => ({ path: v.path, name: v.name, kind: v.kind || null, value: v.kind ? v.value : null }));
}
const kindsOf = saved => Object.fromEntries((saved || []).filter(v => v && v.kind).map(v => [v.name, v.kind]));

// ---------- TranslucentTB, the free app that makes the taskbar see-through ----------

// Gel's taskbar look, merged into TranslucentTB's own settings so everything else you set there stays.
function ttbMerge(existing, tb) {
  const out = Object.assign({}, existing && typeof existing === 'object' ? existing : {});
  const prev = k => (out[k] && typeof out[k] === 'object' ? out[k] : {});
  const blur = tb.look === 'blur' ? 14 : 9;
  out.desktop_appearance = Object.assign({}, prev('desktop_appearance'), {
    accent: tb.look, color: '#' + tb.color, show_peek: true, show_line: false, blur_radius: blur,
  });
  // Same look while windows are open; only a window that fills the screen may change it.
  out.visible_window_appearance = Object.assign({}, prev('visible_window_appearance'), { enabled: false });
  out.maximized_window_appearance = tb.maximised === 'solid'
    ? Object.assign({}, prev('maximized_window_appearance'), { enabled: true, accent: 'opaque', color: '#' + tb.solid + 'FF', show_peek: true, show_line: false, blur_radius: 9 })
    : Object.assign({}, prev('maximized_window_appearance'), { enabled: false });
  return out;
}

// Windows' own taskbar look, for when Gel set TranslucentTB up and you go back to normal.
function ttbNormal(existing) {
  const out = Object.assign({}, existing && typeof existing === 'object' ? existing : {});
  out.desktop_appearance = Object.assign({}, out.desktop_appearance || {}, { accent: 'normal', color: '#00000000', show_peek: true, show_line: true });
  for (const k of ['visible_window_appearance', 'maximized_window_appearance']) out[k] = Object.assign({}, out[k] || {}, { enabled: false });
  return out;
}

// ---------- Checking what the window sends ----------

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG = 60 * 1024 * 1024;
function png(bytes, label) {
  if (bytes == null) return null;
  const b = Buffer.from(bytes);
  if (b.length < 64 || !b.subarray(0, 8).equals(PNG_SIG)) throw new Error(`The ${label} isn't a PNG picture.`);
  if (b.length > MAX_PNG) throw new Error(`The ${label} is too big.`);
  return b;
}
const clampNum = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const EFFECTS = ['none', 'petals', 'leaves', 'snow', 'rain', 'bubbles', 'hearts', 'sparkles', 'stars', 'embers', 'fireflies'];

function validateApply(p) {
  if (!p || typeof p !== 'object') throw new Error('Nothing to apply.');
  const out = { name: String(p.name || 'Gel desktop').slice(0, 60), wallpaper: null, windows: null, taskbar: null };
  if (p.wallpaper) {
    const w = p.wallpaper;
    const still = png(w.still, 'wallpaper');
    if (!still) throw new Error('The wallpaper picture is missing.');
    const animated = w.motion === 'animated';
    const live = w.live || {};
    out.wallpaper = {
      still,
      base: animated ? png(w.base || w.still, 'animated wallpaper') : null,
      // Pictures for screens that are a different shape from the main one
      screens: animated ? (Array.isArray(w.screens) ? w.screens : []).slice(0, 6).map(sc => {
        if (!sc || typeof sc !== 'object') return null;
        const ids = (Array.isArray(sc.ids) ? sc.ids : []).map(String).filter(id => /^-?\d{1,20}$/.test(id)).slice(0, 8);
        const base = png(sc.base, 'animated wallpaper');
        return ids.length && base ? { ids, base } : null;
      }).filter(Boolean) : [],
      motion: animated ? 'animated' : 'still',
      live: animated ? {
        effect: EFFECTS.includes(live.effect) ? live.effect : 'none',
        colors: (Array.isArray(live.colors) ? live.colors : []).map(hex6).filter(Boolean).slice(0, 4),
        glow: (Array.isArray(live.glow) ? live.glow : []).map(hex6).filter(Boolean).slice(0, 3),
        amount: clampNum(live.amount, 0.1, 1, 0.5),
        speed: clampNum(live.speed, 0.4, 2.5, 1),
        smooth: live.smooth === true,
        drift: live.drift !== false,
        clock: live.clock === true,
        clockInk: hex6(live.clockInk) || 'FFFFFF',
        clockGlow: hex6(live.clockGlow) || 'FF5FA2',
        bg: hex6(live.bg) || '0C0A1A',
        pauseCovered: live.pauseCovered !== false,
        media: live.media === true,
        mediaScreen: /^(all|-?\d{1,20})$/.test(String(live.mediaScreen)) ? String(live.mediaScreen) : 'all',
        scene: /^[a-z]{2,16}$/.test(String(live.scene)) ? String(live.scene) : null,
        palette: Array.isArray(live.palette) && live.palette.length === 5 && live.palette.every(c => hex6(c)) ? live.palette.map(hex6) : null,
        emblem: /^[a-z]{2,16}$/.test(String(live.emblem)) ? String(live.emblem) : null,
      } : null,
    };
    if (animated && !out.wallpaper.live.colors.length) out.wallpaper.live.colors = ['FFFFFF'];
  }
  if (p.windows) {
    const w = p.windows;
    out.windows = {
      mode: MODES.includes(w.mode) ? w.mode : null,
      accent: hex6(w.accent),
      accentBars: bool(w.accentBars),
      accentTitles: bool(w.accentTitles),
      transparency: bool(w.transparency),
    };
  }
  if (p.taskbar) {
    const t = p.taskbar;
    out.taskbar = {
      glass: t.glass === true,
      look: LOOKS.includes(t.look) ? t.look : 'acrylic',
      color: hex8(t.color) || '0C0A1A66',
      solid: hex6(t.solid) || '0C0A1A',
      maximised: t.maximised === 'solid' ? 'solid' : 'keep',
      align: ALIGNS.includes(t.align) ? t.align : null,
    };
  }
  // The theme's colours, for the glass desktop's "Match my desktop"
  const k = p.colors && typeof p.colors === 'object' ? p.colors : null;
  if (k && ['bg', 'accent'].every(n => hex6(k[n]))) out.colors = { bg: hex6(k.bg), accent: hex6(k.accent) };
  if (!out.wallpaper && !out.windows && !out.taskbar) throw new Error('Pick something to change first.');
  return out;
}

module.exports = {
  KEY, AREAS, itemsOf, abgr, argb, accentShades, accentPalette,
  coloursPlan, alignPlan, wallpaperStylePlan, restorePlan, kindsOf,
  ttbMerge, ttbNormal, validateApply, EFFECTS,
};
