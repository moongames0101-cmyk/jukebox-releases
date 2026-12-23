// Yui's settings, kept by Gel's main process in companion.json so she's there at login before
// Gel's window ever opens. She's off until you turn her on.
const fs = require('fs');
const path = require('path');

const COMPANION_DEFAULTS = Object.freeze({
  on: false,
  screen: 'main',  // the screen she's on
  spot: 0.82,      // where along the bottom of it (0 left, 1 right)
  size: 300,       // how tall she is sitting down, in pixels
  speed: 1,
  random: true,    // little surprises by herself
  walk: true,      // flies to another spot now and then
  talk: true,
  through: false,  // clicks always go through her
});
const SIZE = Object.freeze({ min: 160, max: 520 });
const SPEED = Object.freeze({ min: 0.5, max: 1.75 });

const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);
const num = (v, { min, max }, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback);

function sanitizeCompanion(input) {
  const s = input && typeof input === 'object' ? input : {};
  const d = COMPANION_DEFAULTS;
  const screen = String(s.screen == null ? '' : s.screen);
  return {
    on: bool(s.on, d.on),
    screen: screen === 'main' || /^-?\d{1,20}$/.test(screen) ? screen : d.screen,
    spot: num(s.spot, { min: 0, max: 1 }, d.spot),
    size: Math.round(num(s.size, SIZE, d.size)),
    speed: num(s.speed, SPEED, d.speed),
    random: bool(s.random, d.random),
    walk: bool(s.walk, d.walk),
    talk: bool(s.talk, d.talk),
    through: bool(s.through, d.through),
  };
}

function loadCompanion(file) {
  try { return sanitizeCompanion(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { return sanitizeCompanion(null); }
}

function saveCompanion(file, patch) {
  const next = sanitizeCompanion(Object.assign({}, loadCompanion(file), patch && typeof patch === 'object' ? patch : {}));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

module.exports = { COMPANION_DEFAULTS, SIZE, SPEED, sanitizeCompanion, loadCompanion, saveCompanion };
