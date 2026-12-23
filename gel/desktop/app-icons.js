// Apps Gel has its own picture for. It's used wherever Gel shows the app: the dock, "wants your
// attention", messages and replies, whatever icon Windows has or a message brings along.
const path = require('path');

const OWN = [
  { name: 'VYRO', file: path.join(__dirname, 'icons', 'vyro.png'), id: 'app.vyro.desktop', program: /(^|\\)vyro\.(exe|lnk)$/i },
];

// known: what's known about the app, any of its Windows id, its program and its shortcut
function ownIcon(...known) {
  for (const k of known) {
    if (typeof k !== 'string' || !k) continue;
    const own = OWN.find(o => k.toLowerCase() === o.id || o.program.test(k));
    if (own) return own;
  }
  return null;
}

module.exports = { ownIcon };
