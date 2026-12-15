// Throwaway: can Gel's own Node (inside Electron) read Windows' notification database?
const fs = require('fs');
const path = require('path');
const notes = [`node ${process.versions.node}, electron ${process.versions.electron}`];
const marker = fs.readFileSync(path.join(process.env.RUNNER_TEMP, 'marker.txt'), 'utf8');
const db = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
try {
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(db, { readOnly: true });
  notes.push(`tables: ${d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name).join(', ')}`);
  const cols = d.prepare('PRAGMA table_info(Notification)').all().map(r => r.name);
  notes.push(`Notification columns: ${cols.join(', ')}`);
  for (const t of ['NotificationHandler', 'HandlerAssets', 'HandlerSettings']) notes.push(`${t} columns: ${d.prepare(`PRAGMA table_info(${t})`).all().map(r => r.name).join(', ')}`);
  const hs = d.prepare('SELECT * FROM NotificationHandler LIMIT 6');
  hs.setReadBigInts(true);
  for (const h of hs.all()) notes.push(`handler ${JSON.stringify(h, (k, v) => (typeof v === 'bigint' ? String(v) : (v && v.type === 'Buffer') || v instanceof Uint8Array ? `<${v.length} bytes>` : v))}`);
  const st = d.prepare('SELECT n.Id, n.Type, CAST(n.ArrivalTime AS TEXT) AS arrived, CAST(n.ExpiryTime AS TEXT) AS expires, h.PrimaryId AS app, n.Payload FROM Notification n LEFT JOIN NotificationHandler h ON h.RecordId = n.HandlerId ORDER BY n.Id DESC LIMIT 4');
  st.setReadBigInts(true);
  const rows = st.all();
  for (const r of rows) {
    const payload = Buffer.isBuffer(r.Payload) || r.Payload instanceof Uint8Array ? Buffer.from(r.Payload).toString('utf8') : String(r.Payload);
    notes.push(`row ${r.Id} ${r.Type} arrived ${r.arrived} expires ${r.expires} ${r.app} has-test-text=${payload.includes(marker)} ${payload.slice(0, 220)}`);
  }
  d.close();
} catch (err) { notes.push(`sqlite: ${err.message}`); }
const msg = notes.join('\n').replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
console.log(`::notice title=Notification database from Gel's Node::${msg}`);
