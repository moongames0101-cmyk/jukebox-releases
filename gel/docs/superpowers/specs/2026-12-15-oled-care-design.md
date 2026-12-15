# OLED care (short design)

Asked for on 2026-12-15 ("Can you make it fully Oled friendly"), after Gel's OLED risks were
listed in chat. One switch, in the Island tab and the Wallpaper tab (same setting, island.json
`oled`, off by default), applied at once.

- Island: no glow at rest; the idle line, the clock and the art at rest are dimmer; the island
  moves up to 3 px sideways and 2 px down every 3 minutes; after 5 minutes without keyboard or
  mouse (Electron powerMonitor.getSystemIdleTime, checked every 20 s) it fades out at rest.
  Pop-ups and hovering still show it.
- Animated wallpaper: the picture drifts (scale 1.025, under 0.6% over 20 minutes) and is 14%
  darker; the clock and Now playing card move up to 0.8 vmin every 3 minutes. It gets `oled`
  with its settings (not saved into them) and starts again when the switch changes.
- Not covered: a still wallpaper (Windows shows it; it can't move) and Windows' own taskbar. The
  copy points to Animated and to the island as the taskbar.
