// Gel's updates: getting them a day early (beta.yml, which the build publishes first; everyone
// else gets latest.yml a day later), not downloading again a version that went wrong on this
// PC, and keeping installers so Gel can go back to the version before (see guardian.js).

const fs = require('fs');
const path = require('path');

const VERSION = /^\d+\.\d+\.\d+$/;
const installerName = v => `Gel-Setup-${v}.exe`;

function createUpdatePrefs(file) {
  const read = () => {
    let r = {};
    try { r = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (_) { r = {}; }
    return { early: r.early === true, skip: VERSION.test(String(r.skip)) ? String(r.skip) : null };
  };
  let prefs = read();
  return {
    get: () => Object.assign({}, prefs),
    set(patch) {
      const next = Object.assign({}, prefs);
      if (patch && typeof patch.early === 'boolean') next.early = patch.early;
      if (patch && 'skip' in patch) next.skip = VERSION.test(String(patch.skip)) ? String(patch.skip) : null;
      prefs = next;
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(prefs, null, 2)); } catch (_) { /* kept for this run */ }
      return Object.assign({}, prefs);
    },
  };
}

const channelFor = prefs => (prefs && prefs.early ? 'beta' : 'latest');
const shouldDownload = (version, prefs) => !(prefs && prefs.skip && prefs.skip === version);

function keptInstaller(dir, version) {
  if (!VERSION.test(String(version))) return null;
  const f = path.join(dir, installerName(version));
  return fs.existsSync(f) ? f : null;
}

// A copy of the installer just downloaded, next to the running version's; older ones go
function keepInstaller({ dir, downloaded, version, current }) {
  if (!VERSION.test(String(version)) || !downloaded || !fs.existsSync(downloaded)) return null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const to = path.join(dir, installerName(version));
    fs.copyFileSync(downloaded, to);
    const keep = new Set([installerName(version), installerName(current)]);
    for (const f of fs.readdirSync(dir)) {
      if (/^Gel-Setup-\d+\.\d+\.\d+\.exe$/.test(f) && !keep.has(f)) { try { fs.unlinkSync(path.join(dir, f)); } catch (_) { /* in use */ } }
    }
    return to;
  } catch (_) { return null; }
}

module.exports = { createUpdatePrefs, channelFor, shouldDownload, keepInstaller, keptInstaller, installerName };
