# Island themes (short design)

Asked for on 2026-12-15 ("Can you add themes to the island"), approved from the proposal in
chat ("Add it"). Midnight (the black look) stays the default.

- Themes (src/lib/island-skins.js, shared by the island page, Gel's window and the settings
  check): Midnight, Match my desktop, Glass, Neon, Sakura, Aurora, Pastel, Gold, Manga, Retro,
  My own colours. Each gives CSS variables (island colour, text, rim, chip, heading font), a
  glow source (album art or fixed) and, for Sakura and Match my desktop, particles inside the
  open island (src/lib/fx.js). Aurora's moving light, Neon's edge, Manga's outline and dots and
  Retro's scan lines are in island.css under [data-skin].
- Text contrast is at least 4.5:1 on every theme (tested); Match my desktop and My own
  colours pick black or white text when the colours given don't read.
- Glass is tinted, not frosted: Windows can't blur what's behind a shaped transparent window.
- With OLED care on, every theme goes black at rest and shows its colours when it opens.
- Saved in island.json as skin and custom { bg, glow }. Gallery in Desktop → Island → Look.
