# Island: better motion, scroll for volume, and app notifications (short design)

Approved by the user on 2026-12-15 ("do it") from the proposal in chat.

## Why
The island should feel like the iPhone's: springy to open, snappy to close, and useful beyond
music. The user also wants their app notifications (Discord and others) on it.

## Goals
- Opening: a real spring (overshoot, then settle). Content arrives after the shape, in order
  (art, text, buttons), from a soft blur.
- Closing: faster than opening, no wobble: content fades first, then it shrinks, with a small
  squish as it lands.
- Pop-ups drop from the top edge and bounce once.
- Dock: icons cascade in left to right; the hovered icon lifts.
- Scroll on the open island to change the volume.
- Motion setting: Bouncy (default) or Calm. Windows' "Animation effects" off means Calm with no
  blur or cascade.
- Notifications: a new one opens the island for 5 s with the app's icon, name, title and first
  line; click opens the app. More than one shows "+N"; hovering lists the recent ones. A bell in
  the dock and a tab in the Gel face list the last 10. On/off for all, and per app.

## Non-goals
- No changes to Windows' notification settings by Gel. The Island tab explains how to turn
  Windows' own banners off and opens that page.
- No replying from the island, and no acting on the notification's own buttons.
- Images from the internet are never fetched; only local images in a notification are shown.

## Approaches (notifications)
1. Windows' official notification listener: needs package identity (signed package or admin
   install). Rejected.
2. Watch Windows' pop-up windows through UI Automation: the spike on Windows Server 2025 saw
   no window and no event. Rejected.
3. Read Windows' own notification database (%LOCALAPPDATA%\Microsoft\Windows\Notifications\
   wpndatabase.db) read-only with Electron's built-in node:sqlite (Node 24.22 in Electron
   45.3.4). The spike opened it while Windows had it open and found the test notification.
   Chosen: it also works with Windows' banners turned off, so the island can replace them.
   Cost: undocumented; if Windows changes it, notifications on the island stop (Gel logs it
   and the rest of the island carries on).

## Decided
- Poll every 1.5 s while the island is on and notifications are on; only rows newer than the
  newest one seen at start (nothing old is replayed). Type 'toast' only.
- Text from the payload's <text> elements (first is the title). App name from Windows' list
  of apps (Get-StartApps), icon from Store logos, a local appLogoOverride image, or a letter.
- Clicking opens the app through shell:AppsFolder, only for app ids Windows lists.
- island.json gains motion ('bouncy'|'calm') and notes { on: true, off: [app ids] }.

## Left to the builder
Exact spring constants, sizes of the notification faces, wording within the copy rules.
