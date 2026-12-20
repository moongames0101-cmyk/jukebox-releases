// App notifications for the island. Windows keeps every notification it shows in its own
// database (wpndatabase.db). Windows' official way for an app to read them needs a signed
// app package, so Gel reads that database instead: read-only, with Electron's built-in SQLite,
// looking every 1.5 s for notifications newer than the newest it has seen. It never writes to
// it, and only notifications that arrive while Gel is running pop up.

const path = require('path');

const POLL_MS = 1500;
const FIRST_MS = 50;
// Windows counts in 100 ns steps from 1601; JavaScript in ms from 1970
const EPOCH_GAP_MS = 11644473600000;

function dbPath(env = process.env) {
  return path.join(env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
}

function decode(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => { const n = parseInt(h, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : m; })
    .replace(/&#(\d+);/g, (m, d) => { const n = Number(d); return n <= 0x10ffff ? String.fromCodePoint(n) : m; })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag) || new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`, 'i').exec(tag); return m ? decode(m[1]) : ''; };

// Only a picture that is already on this PC: Gel never fetches one from the internet
function localImage(src) {
  if (!src) return '';
  let p = src;
  if (/^file:\/\//i.test(p)) {
    try { p = decodeURIComponent(p.replace(/^file:\/\/\/?/i, '')).replace(/\//g, '\\'); } catch (_) { return ''; }
  }
  return /^[a-z]:\\/i.test(p) ? p : '';
}

// The parts of a notification (Windows' "toast" XML) the island shows
function parseToast(payload) {
  const empty = { title: '', body: '', image: '', launch: '' };
  if (payload == null) return empty;
  const xml = Buffer.isBuffer(payload) || payload instanceof Uint8Array ? Buffer.from(payload).toString('utf8') : String(payload);
  if (!/<toast[\s>]/i.test(xml)) return empty;
  const texts = [];
  for (const m of xml.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    if (/placement\s*=\s*["']attribution["']/i.test(m[1])) continue;
    const t = decode(m[2].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
    if (t) texts.push(t);
  }
  let image = '';
  for (const m of xml.matchAll(/<image\b[^>]*>/gi)) {
    if (/placement\s*=\s*["']appLogoOverride["']/i.test(m[0])) { image = localImage(attr(m[0], 'src')); break; }
  }
  // The notification's own link: some apps (Discord) may say there which chat it's from
  const top = /<toast\b[^>]*>/i.exec(xml);
  const launch = top ? attr(top[0], 'launch').slice(0, 500) : '';
  return { title: texts[0] || '', body: texts.slice(1).join(' '), image, launch };
}

function filetimeToMs(ft) {
  try {
    const v = typeof ft === 'bigint' ? ft : BigInt(String(ft));
    return Number(v / 10000n) - EPOCH_GAP_MS;
  } catch (_) { return 0; }
}

// A readable name for an app id when Windows' list of apps doesn't have it
function fallbackName(id) {
  const s = String(id || '');
  if (!s) return 'An app';
  let last = s.split('\\').pop().split('!').pop();
  if (/\.exe$/i.test(last)) return last.replace(/\.exe$/i, '');
  const parts = last.split('.').filter(Boolean);
  last = parts.length ? parts[parts.length - 1] : last;
  return last || 'An app';
}

const NEW_SQL = `SELECT n.Id AS id, CAST(n.ArrivalTime AS TEXT) AS at, h.PrimaryId AS app, n.Payload AS payload
  FROM Notification n LEFT JOIN NotificationHandler h ON h.RecordId = n.HandlerId
  WHERE n.Type = 'toast' AND n.Id > ? ORDER BY n.Id LIMIT 30`;
const RECENT_SQL = `SELECT n.Id AS id, CAST(n.ArrivalTime AS TEXT) AS at, h.PrimaryId AS app, n.Payload AS payload
  FROM Notification n LEFT JOIN NotificationHandler h ON h.RecordId = n.HandlerId
  WHERE n.Type = 'toast' ORDER BY n.Id DESC LIMIT ?`;
const APPS_SQL = `SELECT h.PrimaryId AS app, MAX(n.Id) AS last
  FROM Notification n JOIN NotificationHandler h ON h.RecordId = n.HandlerId
  WHERE n.Type = 'toast' GROUP BY h.PrimaryId ORDER BY last DESC LIMIT 40`;
const LAST_SQL = 'SELECT CAST(MAX(Id) AS TEXT) AS last FROM Notification';

function toNote(r) {
  const parsed = parseToast(r.payload);
  return { id: Number(r.id), app: String(r.app || ''), at: filetimeToMs(r.at), title: parsed.title, body: parsed.body, image: parsed.image, launch: parsed.launch };
}

function openSqlite(file) {
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(file, { readOnly: true });
}

function createNotes({
  openDb = () => openSqlite(dbPath()), log = () => {}, onNew = () => {}, isMuted = () => false,
  setTimer = setTimeout, clearTimer = clearTimeout, pollMs = POLL_MS,
}) {
  let db = null;
  let lastId = null;
  let timer = null;
  let on = false;
  let complained = false;

  // Each look's SQL is worked out once per open database
  const statements = new Map();
  function close() {
    statements.clear();
    if (db) { try { db.close(); } catch (_) { /* already closed */ } }
    db = null;
  }
  function ready() {
    if (db) return db;
    db = openDb();
    complained = false;
    return db;
  }
  function query(sql) {
    const d = ready();
    let st = statements.get(sql);
    if (!st) {
      st = d.prepare(sql);
      if (st.setReadBigInts) st.setReadBigInts(true);
      statements.set(sql, st);
    }
    return st;
  }

  async function poll() {
    timer = null;
    if (!on) return;
    try {
      if (lastId === null) {
        const r = query(LAST_SQL).get();
        lastId = r && r.last != null ? Number(r.last) : 0;
      } else {
        for (const r of query(NEW_SQL).all(lastId)) {
          lastId = Math.max(lastId, Number(r.id));
          const note = toNote(r);
          if (!isMuted(note.app)) {
            try { onNew(note); } catch (err) { log(`notification: ${err.message}`); }
          }
        }
      }
    } catch (err) {
      close();
      if (!complained) { complained = true; log(`Gel couldn't read Windows' notifications: ${err.message}`); }
    }
    if (on) timer = setTimer(poll, pollMs);
  }

  function start() {
    if (on) return;
    on = true;
    timer = setTimer(poll, FIRST_MS);
  }
  function stop() {
    on = false;
    if (timer) { clearTimer(timer); timer = null; }
    close();
    lastId = null;
  }
  function recent(limit = 10) {
    try {
      const n = Math.max(1, Math.min(50, Number(limit) || 10));
      return query(RECENT_SQL).all(n * 3).map(toNote).filter(x => !isMuted(x.app)).slice(0, n);
    } catch (err) { close(); return []; }
  }
  function apps() {
    try { return query(APPS_SQL).all().map(r => String(r.app || '')).filter(Boolean); } catch (err) { close(); return []; }
  }

  return { start, stop, recent, apps, running: () => on };
}

module.exports = { createNotes, parseToast, filetimeToMs, fallbackName, dbPath, POLL_MS };
