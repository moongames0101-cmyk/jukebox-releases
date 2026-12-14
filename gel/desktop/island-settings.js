// The island's settings, kept by Gel's main process in island.json so the island works at
// login before Gel's window ever opens.
const fs = require('fs');
const path = require('path');

const ISLAND_DEFAULTS = Object.freeze({
  on: false,
  screen: 'main',
  idle: 'line',
  popups: Object.freeze({ song: true, volume: true, gel: true }),
  shortcut: true,
  taskbar: false, // the island does the taskbar's job and Windows' taskbar is hidden
});

const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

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
  };
}

function loadIsland(file) {
  try { return sanitizeIsland(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { return sanitizeIsland(null); }
}

function saveIsland(file, patch) {
  const was = loadIsland(file);
  const p = Object.assign({}, patch && typeof patch === 'object' ? patch : {});
  if (p.taskbar === true) p.on = true;
  const next = sanitizeIsland(Object.assign({}, was, p, { popups: Object.assign({}, was.popups, p.popups && typeof p.popups === 'object' ? p.popups : {}) }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

module.exports = { ISLAND_DEFAULTS, sanitizeIsland, loadIsland, saveIsland };
