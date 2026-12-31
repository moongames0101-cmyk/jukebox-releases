// The glass desktop's settings, kept by Gel's main process in glass.json so the dock is there at
// login before Gel's window ever opens. It's off until you turn it on.
const fs = require('fs');
const path = require('path');
const { IDS: LOOK_IDS } = require('../src/lib/glass-looks.js');

const GLASS_DEFAULTS = Object.freeze({
  on: false,
  dock: true,
  bar: true,          // the clock and icons along the top, either side of the island
  hideTaskbar: true,  // the dock does the taskbar's job
  screens: 'all',     // or 'main'
  size: 52,           // how big the dock's icons are
  hide: 'smart',      // 'smart': out of the way of windows over it; 'never'; 'always'
  bounce: true,
  clock: true,        // the time on the dock (the bar goes when a window is over it)
  look: 'clear',      // src/lib/glass-looks.js
  shortcut: true,     // Ctrl+Alt+Space opens Search
  pods: true,         // a card with how full your AirPods are when they connect
  mac: false,         // as close to a Mac as it gets: menus on the bar, an app grid, a plain dock, a notch
  pointer: false,     // Windows' own black mouse pointer
  winKey: 'start',    // what the Windows key opens by itself: 'start' is Windows' own
  quiet: false,       // Do Not Disturb: nothing pops up on the island
});
const SIZE = Object.freeze({ min: 36, max: 76 });
const HIDES = ['smart', 'never', 'always'];
const WIN_KEYS = ['start', 'settings', 'search', 'control', 'launch'];
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

function sanitizeGlass(input) {
  const s = input && typeof input === 'object' ? input : {}, d = GLASS_DEFAULTS;
  return {
    on: bool(s.on, d.on), dock: bool(s.dock, d.dock), bar: bool(s.bar, d.bar), hideTaskbar: bool(s.hideTaskbar, d.hideTaskbar),
    screens: s.screens === 'main' ? 'main' : 'all',
    size: typeof s.size === 'number' && Number.isFinite(s.size) ? Math.round(Math.max(SIZE.min, Math.min(SIZE.max, s.size))) : d.size,
    hide: HIDES.includes(s.hide) ? s.hide : d.hide,
    bounce: bool(s.bounce, d.bounce), clock: bool(s.clock, d.clock),
    look: LOOK_IDS.includes(s.look) ? s.look : d.look,
    mac: bool(s.mac, d.mac), pointer: bool(s.pointer, d.pointer),
    winKey: WIN_KEYS.includes(s.winKey) ? s.winKey : d.winKey,
    shortcut: bool(s.shortcut, d.shortcut), pods: bool(s.pods, d.pods), quiet: bool(s.quiet, d.quiet),
  };
}
function loadGlass(file) {
  try { return sanitizeGlass(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { return sanitizeGlass(null); }
}
function saveGlass(file, patch) {
  const next = sanitizeGlass(Object.assign({}, loadGlass(file), patch && typeof patch === 'object' ? patch : {}));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}
module.exports = { GLASS_DEFAULTS, SIZE, WIN_KEYS, sanitizeGlass, loadGlass, saveGlass };
