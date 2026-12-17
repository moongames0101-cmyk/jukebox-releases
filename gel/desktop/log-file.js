// Gel's own log, in its desktop data folder (gel.log, with gel.log.old for the part before), so
// when something goes wrong on a PC there's a record of it. One line per entry, with the time.
const fs = require('fs');

function stamp(ms) {
  const d = new Date(ms);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.${p(d.getUTCMilliseconds(), 3)}`;
}

function createLogFile({ file, maxBytes = 512 * 1024, now = Date.now } = {}) {
  let size = -1;
  return function log(line) {
    try {
      if (size < 0) { try { size = fs.statSync(file).size; } catch (_) { size = 0; } }
      const text = `${stamp(now())} ${String(line).replace(/[\r\n]+/g, ' ')}\n`;
      if (size + Buffer.byteLength(text) > maxBytes) {
        try { fs.renameSync(file, `${file}.old`); } catch (_) { /* nothing to keep */ }
        size = 0;
      }
      try { fs.appendFileSync(file, text); } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        fs.mkdirSync(require('path').dirname(file), { recursive: true });
        fs.appendFileSync(file, text);
      }
      size += Buffer.byteLength(text);
    } catch (_) { /* a log must never stop Gel */ }
  };
}

module.exports = { createLogFile };
