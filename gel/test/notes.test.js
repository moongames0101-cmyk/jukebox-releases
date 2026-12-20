const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseToast, filetimeToMs, fallbackName, createNotes } = require('../desktop/notes');

const DISCORD = 'com.squirrel.Discord.Discord';
const discordToast = '<toast launch="discord://-/channels/1/2" activationType="protocol"><visual><binding template="ToastGeneric">'
  + '<image placement="appLogoOverride" src="C:\\Users\\moong\\AppData\\Local\\Temp\\avatar.png" hint-crop="circle"/>'
  + '<text>Sam</text><text>are you on tonight? &amp; bring snacks &#x1F355;</text><text placement="attribution">via #general</text>'
  + '</binding></visual></toast>';

test('a notification gives its title, text and a picture on this PC', () => {
  assert.deepEqual(parseToast(discordToast), {
    title: 'Sam', body: 'are you on tonight? & bring snacks 🍕', image: 'C:\\Users\\moong\\AppData\\Local\\Temp\\avatar.png',
    launch: 'discord://-/channels/1/2',
  });
  assert.equal(parseToast('<toast><visual><binding template="ToastGeneric"><image placement="appLogoOverride" src="file:///C:/Users/moong/Pictures/a%20b.png"/><text>Hi</text></binding></visual></toast>').image,
    'C:\\Users\\moong\\Pictures\\a b.png');
  assert.equal(parseToast('<toast><visual><binding template="ToastGeneric"><image placement="appLogoOverride" src="https://example.com/track.png"/><text>Hi</text></binding></visual></toast>').image, '',
    'pictures from the internet are never fetched');
  assert.equal(parseToast(Buffer.from(discordToast)).title, 'Sam', 'Windows keeps it as bytes');
  assert.deepEqual(parseToast('not xml at all'), { title: '', body: '', image: '', launch: '' });
  assert.deepEqual(parseToast(null), { title: '', body: '', image: '', launch: '' });
  assert.equal(parseToast('<toast><visual><binding><text>A &lt;b&gt; &quot;c&quot; &apos;d&apos;</text></binding></visual></toast>').title, 'A <b> "c" \'d\'');
});

test("Windows' times become ordinary times", () => {
  assert.equal(new Date(filetimeToMs('134418145376786854')).toISOString(), '2026-12-15T13:22:17.678Z');
  assert.equal(filetimeToMs(134418145376786854n), filetimeToMs('134418145376786854'));
  assert.equal(filetimeToMs('junk'), 0);
});

test('an app Windows has no name for still gets a readable one', () => {
  assert.equal(fallbackName(DISCORD), 'Discord');
  assert.equal(fallbackName('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'), 'powershell');
  assert.equal(fallbackName('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify'), 'Spotify');
  assert.equal(fallbackName(''), 'An app');
});

// A stand-in for Windows' notification database
function fakeDb(rows) {
  const db = {
    rows, opened: 0, closed: 0, fail: false, prepared: 0,
    open() {
      if (db.fail) throw new Error('database is locked');
      db.opened++;
      return {
        prepare(sql) {
          db.prepared++;
          return {
            setReadBigInts() {},
            get() { return { last: db.rows.length ? String(Math.max(...db.rows.map(r => r.id))) : null }; },
            all(...args) {
              const toasts = db.rows.filter(r => r.type === 'toast');
              const shape = r => ({ id: BigInt(r.id), at: String(r.at), app: r.app, payload: Buffer.from(r.payload) });
              if (/n\.Id > \?/.test(sql)) return toasts.filter(r => r.id > Number(args[0])).sort((a, b) => a.id - b.id).map(shape);
              if (/GROUP BY/.test(sql)) return [...new Set(toasts.slice().reverse().map(r => r.app))].map(app => ({ app }));
              return toasts.slice().sort((a, b) => b.id - a.id).slice(0, Number(args[0])).map(shape);
            },
          };
        },
        close() { db.closed++; },
      };
    },
  };
  return db;
}
const row = (id, app, title, body = '') => ({ id, type: 'toast', at: '134418145376786854', app, payload: `<toast><visual><binding template="ToastGeneric"><text>${title}</text><text>${body}</text></binding></visual></toast>` });

function setup(rows, extra = {}) {
  const db = fakeDb(rows);
  const timers = [];
  const got = [];
  const logs = [];
  const notes = createNotes({
    openDb: () => db.open(), log: m => logs.push(m), onNew: n => got.push(n),
    isMuted: extra.isMuted || (() => false),
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.live = false; },
  });
  const tick = async () => { const t = timers.filter(x => x.live).at(-1); t.live = false; await t.fn(); };
  return { db, notes, got, logs, timers, tick };
}

test('only notifications that arrive after Gel starts pop up, one each, oldest first', async () => {
  const s = setup([row(1, DISCORD, 'Old one'), row(2, DISCORD, 'Older')]);
  s.notes.start();
  await s.tick();
  assert.deepEqual(s.got, [], 'nothing from before is replayed');
  s.db.rows.push(row(3, DISCORD, 'Sam', 'hi'), row(4, 'Microsoft.WindowsStore_8wekyb3d8bbwe!App', 'Update ready'), { id: 5, type: 'tile', app: DISCORD, payload: '<tile/>' });
  await s.tick();
  assert.deepEqual(s.got.map(n => [n.id, n.app, n.title, n.body]), [[3, DISCORD, 'Sam', 'hi'], [4, 'Microsoft.WindowsStore_8wekyb3d8bbwe!App', 'Update ready', '']]);
  assert.equal(s.got[0].launch, '');
  assert.equal(s.got[0].at, filetimeToMs('134418145376786854'));
  await s.tick();
  assert.equal(s.got.length, 2, 'and never twice');
  assert.equal(s.timers.filter(t => t.live)[0].ms, 1500);
});

test('the look for new notifications is worked out once, not every 1.5 seconds', async () => {
  const s = setup([row(1, DISCORD, 'a')]);
  s.notes.start();
  await s.tick();
  const after = s.db.prepared;
  for (let i = 0; i < 5; i++) await s.tick();
  assert.equal(s.db.prepared, after + 1, 'once for all five looks');
  s.db.fail = true;
  s.notes.stop();
  s.db.fail = false;
  s.notes.start();
  await s.tick();
  await s.tick();
  assert.equal(s.db.opened, 2, 'opened afresh after stopping');
});

test('apps switched off never pop up, and the recent list leaves them out too', async () => {
  const s = setup([row(1, DISCORD, 'a')], { isMuted: app => app === DISCORD });
  s.notes.start();
  await s.tick();
  s.db.rows.push(row(2, DISCORD, 'Sam'), row(3, 'Other!App', 'Hi'));
  await s.tick();
  assert.deepEqual(s.got.map(n => n.id), [3]);
  assert.deepEqual(s.notes.recent(10).map(n => n.id), [3]);
});

test('the recent list is newest first, and the apps list has each app once', async () => {
  const s = setup([row(1, DISCORD, 'a'), row(2, 'Other!App', 'b'), row(3, DISCORD, 'c')]);
  assert.deepEqual(s.notes.recent(2).map(n => n.title), ['c', 'b']);
  assert.deepEqual(s.notes.apps(), [DISCORD, 'Other!App']);
});

test("if Windows' list can't be read, Gel says so once and keeps trying quietly", async () => {
  const s = setup([row(1, DISCORD, 'a')]);
  s.db.fail = true;
  s.notes.start();
  await s.tick();
  await s.tick();
  assert.equal(s.logs.length, 1);
  assert.match(s.logs[0], /notifications/i);
  s.db.fail = false;
  await s.tick();
  s.db.rows.push(row(2, DISCORD, 'b'));
  await s.tick();
  assert.deepEqual(s.got.map(n => n.id), [2], 'once it can, it starts from what is there then');
  assert.deepEqual(s.notes.recent(5).map(n => n.id), [2, 1]);
});

test('stopping closes Windows\' list and stops looking', async () => {
  const s = setup([]);
  s.notes.start();
  await s.tick();
  s.notes.stop();
  assert.equal(s.db.closed, 1);
  assert.equal(s.timers.filter(t => t.live).length, 0);
  assert.equal(s.notes.running(), false);
});
