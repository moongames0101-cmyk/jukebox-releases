// Replying to a Discord message from the island. Gel doesn't use Discord's servers or your
// login: it opens the chat in the Discord app, checks Discord's window title shows that chat,
// types your reply into it and presses Enter, then puts you back where you were (the helper's
// discord-reply does the typing). If the title doesn't show the right chat, nothing is sent.

const DISCORD_APP = /discord/i;
const MAX = 2000;

const isDiscord = app => DISCORD_APP.test(String(app || ''));

// Who a Discord notification is from, and where: "Sam" (a direct message),
// "Sam (#general, Pixel Pals)" (a server channel) or "Sam (The Squad)" (a group chat)
function chatFor(note) {
  const title = String((note && note.title) || '').trim();
  if (!title || title.length > 200) return null;
  let m = /^(.+?) \(#([^,()]+), (.+)\)$/.exec(title);
  if (m) return { kind: 'channel', name: m[1].trim(), channel: m[2].trim(), server: m[3].trim() };
  m = /^(.+?) \(([^()]+)\)$/.exec(title);
  if (m) return { kind: 'group', name: m[1].trim(), group: m[2].trim() };
  if (/[()]/.test(title)) return null;
  return { kind: 'dm', name: title };
}

// A notification that says exactly which chat: Discord's own link to it
function channelUrl(launch) {
  const m = /^(?:discord:\/\/-|https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com)\/channels\/(@me|\d{5,25})\/(\d{5,25})(?:[/?#].*)?$/.exec(String(launch || '').trim());
  return m ? `discord://-/channels/${m[1]}/${m[2]}` : '';
}

// What the helper does: what to type in Discord's quick switcher (Ctrl+K), what Discord's title
// must show before anything is typed, and what it must not show
function planFor(note) {
  if (!note || !isDiscord(note.app)) return null;
  const chat = chatFor(note);
  if (!chat || !chat.name) return null;
  const url = channelUrl(note.launch);
  if (chat.kind === 'channel') return { query: `#${chat.channel}`, expect: [chat.channel, chat.server], avoid: [], url };
  if (chat.kind === 'group') return { query: chat.group, expect: [chat.group], avoid: ['#'], url };
  return { query: `@${chat.name}`, expect: [chat.name], avoid: ['#'], url };
}

function cleanText(text) {
  if (typeof text !== 'string') return '';
  const t = text.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').replace(/ {2,}/g, ' ').trim();
  return t && t.length <= MAX ? t : '';
}

module.exports = { isDiscord, chatFor, channelUrl, planFor, cleanText, MAX };
