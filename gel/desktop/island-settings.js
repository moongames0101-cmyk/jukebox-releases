// The island's settings, kept by Gel's main process in island.json so the island works at
// login before Gel's window ever opens.
const C = require('../src/lib/color.js');
const { IDS: SKIN_IDS } = require('../src/lib/island-skins.js');
const fs = require('fs');
const path = require('path');

const ISLAND_DEFAULTS = Object.freeze({
  on: false,
  screen: 'main',
  idle: 'line',
  popups: Object.freeze({ song: true, volume: true, gel: true }),
  shortcut: true,
  taskbar: false, // the island does the taskbar's job and Windows' taskbar is hidden
  motion: 'bouncy', // or 'calm': no overshoot, blur or cascade
  notes: Object.freeze({ on: true, off: Object.freeze([]) }), // app notifications; off: app ids not to show
  oled: false, // OLED care: nothing bright stays still (island and animated wallpaper)
  skin: 'midnight', // the island's theme (src/lib/island-skins.js)
  notch: false, // joined to the top edge of the screen, like the notch on a MacBook
  custom: Object.freeze({ bg: '1A1033', glow: 'FF2E88' }), // colours for the "My own colours" theme
});

const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

function sanitizeNotes(n) {
  const v = n && typeof n === 'object' ? n : {};
  const off = [];
  for (const id of Array.isArray(v.off) ? v.off : []) {
    if (typeof id === 'string' && id && id.length <= 300 && !off.includes(id)) off.push(id);
    if (off.length >= 200) break;
  }
  return { on: bool(v.on, ISLAND_DEFAULTS.notes.on), off };
}

function sanitizeIsland(input) {
  const s = input && typeof input === 'object' ? input : {};
  const screen = String(s.screen == null ? '' : s.screen);
  const p = s.popups && typeof s.popups === 'object' ? s.popups : {};
  const d = ISLAND_DEFAULTS;
  return {
    on: bool(s.on, d.on),
    screen: screen === 'main' || /^-?\d{1,20}$/.test(screen) ? screen : d.screen,
    idle: s.idle === 'line' || s.idle === 'hide' ? s.idle : d.idle,
    popups: { song: bool(p.song, d.popups.song), volume: bool(p.volume, d.popups.volume), gel: bool(p.gel, d.popups.gel) },
    shortcut: bool(s.shortcut, d.shortcut),
    taskbar: bool(s.on, d.on) && bool(s.taskbar, d.taskbar),
    motion: s.motion === 'calm' ? 'calm' : 'bouncy',
    notes: sanitizeNotes(s.notes),
    notch: bool(s.notch, d.notch),
    oled: bool(s.oled, d.oled),
    skin: SKIN_IDS.includes(s.skin) ? s.skin : d.skin,
    custom: {
      bg: C.normHex(s.custom && s.custom.bg) || d.custom.bg,
      glow: C.normHex(s.custom && s.custom.glow) || d.custom.glow,
    },
  };
}

function loadIsland(file) {
  try { return sanitizeIsland(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { return sanitizeIsland(null); }
}

function saveIsland(file, patch) {
  const was = loadIsland(file);
  const p = Object.assign({}, patch && typeof patch === 'object' ? patch : {});
  if (p.taskbar === true) p.on = true;
  const next = sanitizeIsland(Object.assign({}, was, p, {
    popups: Object.assign({}, was.popups, p.popups && typeof p.popups === 'object' ? p.popups : {}),
    notes: Object.assign({}, was.notes, p.notes && typeof p.notes === 'object' ? p.notes : {}),
    custom: Object.assign({}, was.custom, p.custom && typeof p.custom === 'object' ? p.custom : {}),
  }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

module.exports = { ISLAND_DEFAULTS, sanitizeIsland, loadIsland, saveIsland };
