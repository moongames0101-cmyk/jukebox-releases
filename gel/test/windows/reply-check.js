// Replying from the island, on the Windows build machine, with a stand-in Discord
// (fake-discord.cs): the reply has to land in the right chat, and nothing may be sent when
// the chat Discord opens isn't the one the notification came from.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHelper } = require('../../desktop/helper');

const tmp = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'gel-reply-'));
const exe = path.join(tmp, 'Discord.exe');
const log = path.join(tmp, 'discord.log');
const problems = [];
const notes = [];
const note = t => { notes.push(t); console.log(t); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lines = () => { try { return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean); } catch (_) { return []; } };

(async () => {
  const cs = path.join(__dirname, 'fake-discord.cs');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Add-Type -Path '${cs}' -OutputAssembly '${exe}' -OutputType WindowsApplication -ReferencedAssemblies System.Windows.Forms, System.Drawing`],
  { stdio: 'inherit', timeout: 120000 });
  const fake = spawn(exe, [log], { stdio: 'ignore' });
  await sleep(2500);
  const h = createHelper({ dataDir: tmp });
  const send = async (label, plan, text) => {
    const before = lines().length;
    let res;
    try { res = await h.call('discord-reply', Object.assign({ url: '', back: 0, text }, plan), { timeout: 90000 }); } catch (err) { res = { error: err.message }; }
    const added = lines().slice(before);
    note(`${label}: ${JSON.stringify(res)} | ${added.join(' / ')}`);
    return { res, sent: added.filter(l => l.startsWith('sent\t')) };
  };
  try {
    let r = await send('server channel', { query: '#general', expect: ['general', 'Pixel Pals'], avoid: [] }, 'hello from the island 🍕');
    if (!(r.res && r.res.ok)) problems.push('the reply to #general did not go');
    if (r.sent.length !== 1 || r.sent[0] !== 'sent\tDiscord | #general | Pixel Pals - Discord\thello from the island 🍕') problems.push(`#general got ${JSON.stringify(r.sent)}`);

    r = await send('wrong chat', { query: '#announcements', expect: ['announcements', 'Secret Base'], avoid: [] }, 'this must not be sent');
    if (!r.res || r.res.ok || r.res.reason !== 'chat') problems.push(`a chat that didn't open should say so (${JSON.stringify(r.res)})`);
    if (r.sent.length) problems.push(`something was sent to the wrong chat: ${JSON.stringify(r.sent)}`);

    r = await send('direct message', { query: '@Sam', expect: ['Sam'], avoid: ['#'] }, 'on my way');
    if (r.sent.length !== 1 || r.sent[0] !== 'sent\tDiscord | @Sam - Discord\ton my way') problems.push(`the DM got ${JSON.stringify(r.sent)}`);

    // Already in the right chat: no switching, straight in
    r = await send('already there', { query: '@Sam', expect: ['Sam'], avoid: ['#'] }, 'again');
    if (r.sent.length !== 1 || lines().slice(-2)[0].startsWith('switched')) problems.push('it switched chats it was already in');
  } catch (err) {
    problems.push(`the check itself failed: ${err.message}`);
  } finally {
    h.stop();
    try { fake.kill(); } catch (_) { /* gone */ }
  }
  const summary = JSON.stringify({ ok: !problems.length, problems, notes });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Island replies::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(problems.length ? 1 : 0);
})();
