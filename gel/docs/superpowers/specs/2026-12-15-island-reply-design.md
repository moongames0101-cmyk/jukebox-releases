# Replying from the island (short design)

Asked for on 2026-12-15 ("Can you make it so I can reply to messages through it", then "Just
make it happen" without choosing apps). Discord only for now; the user's PC was offline, so
Discord's real notification format couldn't be checked.

- Not done: sending through Discord's servers with the user's login (against Discord's rules,
  risks the account). Gel works the Discord app the way the user would.
- Reply button on Discord notifications in the island's list. The island takes the keyboard
  (focusable while typing), and Gel notes the window to go back to.
- desktop/reply.js works out the chat from the notification title: "Sam" (DM), "Sam (#general,
  Server)" (channel), "Sam (Group)" (group). A discord:// or discord.com/channels link in the
  notification, if any, opens the chat directly.
- The helper's discord-reply focuses Discord, opens the chat (link, or Ctrl+K and the name),
  waits until Discord's window title shows the chat (all expected names, none of the avoided
  ones: a DM's title must not have '#'), types the reply as characters and presses Enter, then
  goes back. Before every step it checks Discord is in front; if the title never shows the
  chat, nothing is typed and the island says so.
- A Windows check builds a stand-in Discord (test/windows/fake-discord.cs) and proves a reply
  lands in the right chat, that nothing is sent when the wrong chat opens, and DMs work.
- Risk if Discord's notification titles differ: replies say "couldn't find that chat" and send
  nothing. To check on the user's PC once it's online.
