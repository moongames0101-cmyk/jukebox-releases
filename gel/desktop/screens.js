// Which screen is which. Windows can number the screens afresh every time the PC starts, so "Yui
// on screen 1791709148" would point at nothing the next day. Gel keeps a note of what each number
// was (its name, size and place) and finds the same screen again under its new one.
const fs = require('fs');
const path = require('path');

const FILE = 'gel-screens.json';
const KEEP = 60;

function createScreens({ dataDir, screen }) {
  const file = path.join(dataDir, FILE);
  let known = null; // { id: { label, w, h, x, y, n } }, n: how recent
  function load() {
    if (known) return known;
    try { const k = JSON.parse(fs.readFileSync(file, 'utf8')); known = k && typeof k === 'object' && !Array.isArray(k) ? k : {}; } catch (_) { known = {}; }
    return known;
  }
  function facts(d) {
    const s = d.scaleFactor || 1, size = d.size || d.bounds;
    return { label: String(d.label || '').trim().slice(0, 60), w: Math.round(size.width * s), h: Math.round(size.height * s), x: d.bounds.x, y: d.bounds.y };
  }
  // The screens there are now go in the note
  function remember() {
    const k = load(), all = screen.getAllDisplays();
    const same = (a, b) => a && ['label', 'w', 'h', 'x', 'y'].every(p => a[p] === b[p]);
    if (all.every(d => same(k[String(d.id)], facts(d)))) return;
    let n = Object.values(k).reduce((m, v) => Math.max(m, Number(v && v.n) || 0), 0);
    for (const d of all) k[String(d.id)] = Object.assign(facts(d), { n: ++n });
    for (const id of Object.keys(k).sort((a, b) => (Number(k[b].n) || 0) - (Number(k[a].n) || 0)).slice(KEEP)) delete k[id];
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(k)); } catch (_) { /* best effort */ }
  }
  // The number that screen has now. One that isn't there (or was never seen) keeps its old one.
  function now(id) {
    const want = String(id), all = screen.getAllDisplays();
    if (all.some(d => String(d.id) === want)) return want;
    const was = load()[want];
    if (!was) return want;
    let best = null, top = 0, tie = false;
    for (const d of all) {
      const f = facts(d), size = f.w === was.w && f.h === was.h, place = f.x === was.x && f.y === was.y, name = !!f.label && f.label === was.label;
      // Its name and its size, or (for one without a name) its size and its place
      if (!(size && (name || (place && !f.label && !was.label)))) continue;
      const score = 1 + (place ? 1 : 0);
      if (score > top) { best = d; top = score; tie = false; } else if (score === top) tie = true;
    }
    return best && !tie ? String(best.id) : want;
  }
  return { remember, now };
}

module.exports = { createScreens };
