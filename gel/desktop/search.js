// What the glass Search finds: apps, Windows' settings pages, your files, things Gel can do, and
// the web. The page only gets a number for each result; opening one comes back through glass-ipc.js.
const SETTINGS = [
  ['Display', 'Brightness, scale, night light', 'display', 'screen monitor resolution hdr'], ['Sound', 'Outputs, inputs, volume', 'sound', 'audio speakers microphone headphones'],
  ['Notifications', 'Alerts from apps', 'notifications', 'do not disturb focus'], ['Power and battery', 'Sleep, battery, power mode', 'powersleep', 'energy'],
  ['Storage', 'What is using your drive', 'storagesense', 'disk space drive'], ['Bluetooth and devices', 'Pair and manage devices', 'bluetooth', 'headphones controller airpods'],
  ['Mouse', 'Speed, buttons, scrolling', 'mousetouchpad', 'pointer cursor'], ['Wi-Fi', 'Networks around you', 'network-wifi', 'internet wireless'],
  ['Network and internet', 'Connections and status', 'network-status', 'ethernet ip vpn'], ['Background', 'Your wallpaper', 'personalization-background', 'wallpaper desktop'],
  ['Colours', 'Dark mode and accent colour', 'colors', 'colors theme light dark'], ['Lock screen', 'What shows when locked', 'lockscreen', ''],
  ['Taskbar', 'Taskbar items and behaviour', 'taskbar', ''], ['Installed apps', 'Remove or change apps', 'appsfeatures', 'uninstall programs'],
  ['Default apps', 'What opens your files and links', 'defaultapps', 'browser'], ['Startup apps', 'What starts with Windows', 'startupapps', 'boot login'],
  ['Your account', 'Your sign-in and info', 'yourinfo', 'user profile'], ['Date and time', 'Clock and time zone', 'dateandtime', 'clock'],
  ['Language and region', 'Languages and formats', 'regionlanguage', 'keyboard'], ['Game Mode', 'Settings for gaming', 'gaming-gamemode', 'fps xbox'],
  ['Windows Update', 'Check for updates', 'windowsupdate', 'upgrade'], ['About your PC', 'Name and specifications', 'about', 'system specs ram cpu'],
].map(([name, note, page, words]) => ({ kind: 'settings', name, note: `Settings \u00b7 ${note}`, page, words }));
const ACTIONS = [
  ['Open Gel', 'Themes, island and everything else', 'gel', 'settings app'], ['Control centre', 'Bluetooth, sound, brightness', 'control', 'panel'],
  ['Sound', 'Outputs and app volumes', 'sound', 'volume mixer audio'], ['Receive from your phone', 'Show the QR code', 'share', 'share airdrop send iphone android file'],
  ['Do Not Disturb', 'Keep the island quiet, or let it talk again', 'quiet', 'focus notifications mute'], ['Dark or light mode', 'Switch Windows over', 'mode', 'dark light theme night'],
  ['Take a screenshot', 'Pick part of the screen', 'screenshot', 'snip capture'], ['Record the screen', 'With the Snipping Tool', 'record', 'video capture'],
  ['Show the desktop', 'Everything out of the way', 'desktop', 'minimise minimize'], ['Recycle Bin', 'See what is in it', 'bin', 'trash deleted'],
].map(([name, note, act, words]) => ({ kind: 'actions', name, note, act, words }));
const KINDS = ['apps', 'settings', 'files', 'actions', 'web'];

const plain = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// How well a name fits what was typed: 0 is not at all
function score(name, query, words = '') {
  const n = plain(name), q = plain(query).trim();
  if (!q) return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 90 - Math.min(20, n.length - q.length) * 0.5;
  const parts = n.split(/[^a-z0-9]+/).filter(Boolean);
  if (parts.some(p => p.startsWith(q))) return 70;
  if (parts.length > 1 && q.length > 1 && parts.map(p => p[0]).join('').startsWith(q)) return 62;
  const all = q.split(/\s+/);
  if (all.length > 1 && all.every(w => parts.some(p => p.startsWith(w)))) return 60;
  if (q.length > 2 && n.includes(q)) return 45;
  if (q.length > 2 && plain(words).split(' ').some(w => w.startsWith(q))) return 40;
  return 0;
}
const JUNK = /^(uninstall|readme|read me|release notes|help|documentation|license|website)\b|\b(uninstall(er)?|help|manual|documentation|website)$/i;
function rank(list, query, most) {
  return list.map(x => ({ x, s: score(x.name, query, x.words) - (JUNK.test(x.name) ? 30 : 0) })).filter(r => r.s > 0)
    .sort((a, b) => b.s - a.s || a.x.name.length - b.x.name.length || a.x.name.localeCompare(b.x.name)).slice(0, most).map(r => Object.assign({}, r.x, { score: r.s }));
}
const sizeOf = n => { if (!Number.isFinite(n)) return ''; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`; };
const fileEntry = f => {
  const parts = String(f.path).split(/[\\/]/), name = parts.pop();
  return { kind: 'files', name, path: f.path, note: [f.type || 'File', sizeOf(f.size), parts[parts.length - 1]].filter(Boolean).join(' \u00b7 ') };
};
// Everything found at once, best first; one kind only when a filter is picked
function gather({ query, kind = 'all', apps = [], files = [] }) {
  const q = String(query || '').trim();
  if (!q) return [];
  const want = k => kind === 'all' || kind === k;
  const out = [];
  if (want('apps')) out.push(...rank(apps.map(a => ({ kind: 'apps', name: a.name, note: 'App', id: a.id })), q, kind === 'all' ? 5 : 20));
  if (want('actions')) out.push(...rank(ACTIONS, q, kind === 'all' ? 2 : 20));
  if (want('settings')) out.push(...rank(SETTINGS, q, kind === 'all' ? 3 : 20));
  out.sort((a, b) => b.score - a.score || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  if (want('files')) out.push(...files.slice(0, kind === 'all' ? 5 : 20).map(fileEntry));
  if (want('web')) out.push({ kind: 'web', name: `Search "${q}" on the web`, note: 'Opens your browser', url: `https://www.google.com/search?q=${encodeURIComponent(q)}` });
  return out;
}
module.exports = { gather, score, rank, sizeOf, fileEntry, SETTINGS, ACTIONS, KINDS };
