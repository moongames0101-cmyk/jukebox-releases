const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isDiscord, chatFor, planFor, cleanText } = require('../desktop/reply');

const DISCORD = 'com.squirrel.Discord.Discord';
const note = (title, extra) => Object.assign({ id: 1, app: DISCORD, title, body: 'hi', launch: '' }, extra || {});

test('only Discord notifications can be replied to from the island (for now)', () => {
  assert.equal(isDiscord(DISCORD), true);
  assert.equal(isDiscord('com.squirrel.DiscordPTB.DiscordPTB'), true);
  assert.equal(isDiscord('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify'), false);
  assert.equal(planFor(note('Sam', { app: 'Microsoft.YourPhone_8wekyb3d8bbwe!App' })), null);
});

test('a direct message: find the person, and the chat must not be a server channel', () => {
  assert.deepEqual(chatFor(note('Sam')), { kind: 'dm', name: 'Sam' });
  assert.deepEqual(planFor(note('Sam')), { query: '@Sam', expect: ['Sam'], avoid: ['#'], url: '' });
});

test('a server channel: the channel and the server both have to show in Discord', () => {
  assert.deepEqual(chatFor(note('Sam (#general, Pixel Pals)')), { kind: 'channel', name: 'Sam', channel: 'general', server: 'Pixel Pals' });
  assert.deepEqual(planFor(note('Sam (#general, Pixel Pals)')), { query: '#general', expect: ['general', 'Pixel Pals'], avoid: [], url: '' });
});

test('a group chat: the group\'s name', () => {
  assert.deepEqual(chatFor(note('Sam (The Squad)')), { kind: 'group', name: 'Sam', group: 'The Squad' });
  assert.deepEqual(planFor(note('Sam (The Squad)')), { query: 'The Squad', expect: ['The Squad'], avoid: ['#'], url: '' });
});

test("when the notification says exactly which chat, Gel opens that one; the title check stays", () => {
  const p = planFor(note('Sam (#general, Pixel Pals)', { launch: 'discord://-/channels/81384788765712384/381870553235193857?message=1' }));
  assert.equal(p.url, 'discord://-/channels/81384788765712384/381870553235193857');
  assert.deepEqual(p.expect, ['general', 'Pixel Pals']);
  assert.equal(planFor(note('Sam', { launch: 'https://discord.com/channels/@me/381870553235193857' })).url, 'discord://-/channels/@me/381870553235193857');
  assert.equal(planFor(note('Sam', { launch: 'discord://-/channels/../../evil' })).url, '', 'anything else is ignored');
  assert.equal(planFor(note('Sam', { launch: 'ms-settings:privacy' })).url, '');
});

test("no reply when Gel can't tell who it's from", () => {
  for (const t of ['', '   ', 'x'.repeat(201), '(#general, Pixel Pals)']) assert.equal(planFor(note(t)), null, JSON.stringify(t));
});

test('a reply is one line of up to 2000 characters', () => {
  assert.equal(cleanText('  see you\nat 8  '), 'see you at 8');
  assert.equal(cleanText('🍕 yes'), '🍕 yes');
  assert.equal(cleanText(''), '');
  assert.equal(cleanText('   \n '), '');
  assert.equal(cleanText(42), '');
  assert.equal(cleanText('a'.repeat(2001)), '');
  assert.equal(cleanText('a\u0000b\u0007c'), 'abc', 'no control characters');
});
