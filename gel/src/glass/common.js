/* Shared by the glass desktop's pages: colours, the wallpaper behind the glass, app icons, drawings. */
(function () {
  const api = window.glassApi, C = Gel.color, L = Gel.glassLooks, root = document.documentElement;
  const $ = s => document.querySelector(s);
  const state = { settings: null, theme: null, look: null, back: null };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // ---------- Drawings (Gel's own) ----------
  const ICONS = {
    start: '<rect class="f" x="3" y="3" width="8" height="8" rx="2.4"/><rect class="f" x="13" y="3" width="8" height="8" rx="2.4"/><rect class="f" x="3" y="13" width="8" height="8" rx="2.4"/><rect class="f" x="13" y="13" width="8" height="8" rx="2.4"/>',
    search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
    control: '<rect x="3" y="4" width="18" height="7" rx="3.5"/><rect x="3" y="13" width="18" height="7" rx="3.5"/><circle class="f" cx="17" cy="7.5" r="1.9"/><circle class="f" cx="7" cy="16.5" r="1.9"/>',
    bluetooth: '<path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9"/>',
    share: '<path d="M12 14.5V4M8.5 7L12 3.5 15.5 7"/><path d="M7.5 10.5H6A1.5 1.5 0 004.500 12v7A1.500 1.500 0 006 20.500h12a1.500 1.500 0 001.500-1.500v-7a1.500 1.500 0 00-1.500-1.500h-1.500"/>',
    sound: '<path class="f" d="M4 9.500h3.500L12 5.500v13l-4.500-4H4z"/><path d="M15 9.200a4 4 0 010 5.600M17.600 6.600a7.600 7.600 0 010 10.800"/>',
    quietSound: '<path class="f" d="M7 9.500h3.500L15 5.500v13l-4.500-4H7z"/>',
    muted: '<path class="f" d="M4 9.500h3.500L12 5.500v13l-4.500-4H4z"/><path d="M16 9.500l5 5M21 9.500l-5 5"/>',
    sun: '<circle cx="12" cy="12" r="3.600"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M5.600 18.400L7 17M17 7l1.400-1.400"/>',
    mode: '<circle cx="12" cy="12" r="8"/><path class="f" d="M12 4a8 8 0 010 16z"/>',
    windows: '<rect x="3.500" y="8.500" width="12" height="10.500" rx="2.500"/><path d="M7.500 5h10.500A2.500 2.500 0 0120.500 7.500V15"/>',
    project: '<rect x="2.500" y="5" width="13" height="9.500" rx="2"/><path d="M6.500 18.500h5M9 14.500v4"/><rect x="17.500" y="9" width="4.500" height="9.500" rx="1.300"/>',
    screenshot: '<path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2"/><circle cx="12" cy="12" r="3"/>',
    record: '<circle cx="12" cy="12" r="8"/><circle class="f" cx="12" cy="12" r="3.800"/>',
    moon: '<path class="f" d="M19.500 14.300A8 8 0 019.700 4.500a8 8 0 109.800 9.800z"/>',
    chevron: '<path d="M9.500 6l6 6-6 6"/>', up: '<path d="M6 15l6-6 6 6"/>', check: '<path d="M5.500 12.500l4 4 9-9.500"/>',
    output: '<circle cx="12" cy="13" r="4"/><path d="M8.600 18.500a7.500 7.500 0 116.800 0"/>',
    speaker: '<rect x="6.500" y="3.500" width="11" height="17" rx="2.500"/><circle cx="12" cy="14" r="3"/><circle class="f" cx="12" cy="7.300" r="1.200"/>',
    headphones: '<path d="M4.500 14.500V12a7.500 7.500 0 0115 0v2.500"/><rect class="f" x="3.500" y="13.500" width="4.500" height="6.500" rx="2"/><rect class="f" x="16" y="13.500" width="4.500" height="6.500" rx="2"/>',
    pods: '<path class="f" d="M5 5.500a3.200 3.200 0 016.200 1V18a1.300 1.300 0 01-2.600 0v-6.500A4 4 0 015 5.500zM19 5.500a3.200 3.200 0 00-6.200 1V18a1.300 1.300 0 002.600 0v-6.500A4 4 0 0019 5.500z"/>',
    screen: '<rect x="3" y="4.500" width="18" height="12" rx="2.200"/><path d="M9 20h6M12 16.500V20"/>', digital: '<rect x="4" y="7" width="16" height="10" rx="3"/><path d="M8 12h.01M12 12h.01M16 12h.01"/>',
    file: '<path d="M7 3.500h6.500L18.500 8.500V19a1.500 1.500 0 01-1.500 1.500H7A1.500 1.500 0 015.500 19V5A1.500 1.500 0 017 3.500z"/><path d="M13.500 3.500v5h5"/>',
    pointer: '<path class="f" d="M6 3.5l12 9.500-5.300.8 3 5.700-2.600 1.300-2.900-5.800L6 18.500z"/>',
    drive: '<rect x="3" y="7" width="18" height="10" rx="2.500"/><path d="M6.500 12h7"/><circle class="f" cx="17.500" cy="12" r="1.200"/>',
    slow: '<path d="M5 12h7M9 8.500L12.500 12 9 15.500"/>', fast: '<path d="M4 8.500L7.500 12 4 15.500M10 8.500l3.500 3.500-3.500 3.500M16 8.500l3.500 3.500-3.500 3.500"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3.500v2.200M12 18.300v2.200M3.500 12h2.200M18.300 12h2.200M6 6l1.600 1.600M16.400 16.400L18 18M6 18l1.600-1.600M16.400 7.600L18 6"/>',
    actions: '<path class="f" d="M13.500 3L5.500 13.500H11L10 21l8.500-11H13z"/>', web: '<circle cx="12" cy="12" r="8.200"/><path d="M3.800 12h16.400M12 3.800c5 5 5 11.400 0 16.400-5-5-5-11.400 0-16.400z"/>',
    wifi: '<path d="M3.500 9.500a12.500 12.500 0 0117 0M6.500 13a8 8 0 0111 0M9.500 16.300a3.800 3.800 0 015 0"/><circle class="f" cx="12" cy="19" r="1.300"/>',
    bell: '<path class="f" d="M6 16v-5a6 6 0 0112 0v5l1.500 2h-15z"/><path d="M10.200 20.800a2 2 0 003.600 0"/>',
    dock: '<rect x="3" y="4.500" width="18" height="15" rx="3"/><path class="f" d="M7 14.500h10v2.500H7z"/>', picture: '<rect x="3.500" y="4.500" width="17" height="15" rx="2.500"/><circle class="f" cx="9" cy="9.500" r="1.600"/><path d="M4 17l5-4.500 3.500 3 3-2.500 4.500 4"/>',
    battery: '<rect x="2.500" y="8" width="16" height="8.500" rx="2.500"/><path d="M21 11v2.500"/><rect class="f" x="4.500" y="10" width="9" height="4.500" rx="1"/>', lock: '<rect class="f" x="5.500" y="10.500" width="13" height="9.500" rx="2.500"/><path d="M8.500 10.500V8a3.500 3.500 0 017 0v2.500"/>',
    keyboard: '<rect x="2.500" y="6.500" width="19" height="11.500" rx="2.500"/><path d="M6.500 10.300h.01M10 10.300h.01M13.500 10.300h.01M17 10.300h.01M8 14.300h8"/>', update: '<path d="M19 12a7 7 0 11-2.200-5.100"/><path d="M19.500 3.500v4h-4"/>', person: '<circle class="f" cx="12" cy="8.500" r="3.800"/><path class="f" d="M4.500 20a7.500 7.500 0 0115 0z"/>',
    apps: '<circle class="f" cx="7" cy="7" r="2.600"/><circle class="f" cx="17" cy="7" r="2.600"/><circle class="f" cx="7" cy="17" r="2.600"/><circle class="f" cx="17" cy="17" r="2.600"/>',
    prev: '<path class="f" d="M12.500 6v12L4 12zM21 6v12l-8.500-6z"/>', next: '<path class="f" d="M11.500 6v12L20 12zM3 6v12l8.500-6z"/>', play: '<path class="f" d="M7.500 5v14L19 12z"/>', pause: '<path class="f" d="M7 5h3.600v14H7zM13.400 5H17v14h-3.600z"/>',
  };
  const icon = name => { const t = document.createElement('template'); t.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.apps}</svg>`; return t.content.firstChild; };
  const drawAll = (from = document) => { for (const e of from.querySelectorAll('[data-i]')) if (!e.firstChild || !e.querySelector('svg')) e.prepend(icon(e.dataset.i)); };

  // ---------- Colours ----------
  function paintLook() {
    const l = state.look = L.resolve(state.settings && state.settings.look, state.theme, state.back ? state.back[state.where || 'middle'] : null), s = root.style;
    root.classList.toggle('dark', l.dark); root.classList.toggle('mac', !!(state.settings && state.settings.mac));
    s.setProperty('--ink', `#${l.ink}`); s.setProperty('--tint', C.rgbString(l.tint)); s.setProperty('--accent', `#${l.accent}`);
    s.setProperty('--on-accent', C.contrast('FFFFFF', l.accent) >= 3 ? '#fff' : '#10182c');
    s.setProperty('--veil', l.dark ? '.42' : '.34'); s.setProperty('--veil-panel', l.dark ? '.72' : '.7');
  }

  // ---------- The wallpaper behind the glass ----------
  // Blurred here once, at the screen's shape, the way Windows fills a screen with it
  async function paintBack() {
    const b = await api.backdrop();
    if (!b || !b.ok) return;
    state.back = b;
    paintLook();
    const sc = b.screen;
    if (sc) { root.style.setProperty('--sw', `${sc.width}px`); root.style.setProperty('--sh', `${sc.height}px`); }
    if (b.url && sc) {
      const img = new Image();
      img.src = b.url;
      try { await img.decode(); } catch (_) { return; }
      const w = 420, h = Math.round(w * sc.height / sc.width), cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const x = cv.getContext('2d'), k = Math.max(w / img.width, h / img.height), iw = img.width * k, ih = img.height * k;
      x.imageSmoothingQuality = 'high';
      x.filter = 'blur(7px) saturate(1.35)';
      x.drawImage(img, (w - iw) / 2 - 10, (h - ih) / 2 - 10, iw + 20, ih + 20);
      root.style.setProperty('--back', `url(${cv.toDataURL('image/jpeg', .9)})`);
    } else root.style.setProperty('--back', 'none');
    place();
    if (state.onBack) state.onBack(b);
  }
  // Each sheet shows the part of the wallpaper it's in front of
  function place() {
    const sc = state.back && state.back.screen;
    if (!sc) return;
    for (const p of document.querySelectorAll('.sheet > .pane')) {
      const s = p.parentElement; let x = 0, y = 0;
      for (let e = s; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
      p.style.setProperty('--sx', `${window.screenX - sc.x + x}px`);
      p.style.setProperty('--sy', `${window.screenY - sc.y + y}px`);
    }
  }

  // ---------- App icons ----------
  // Every icon as a rounded tile of the same size: the empty edge is cut off, icons that already
  // fill a square keep their own colour to the edge, the rest get a plate. Done once per picture.
  const made = new Map();
  const TILE = 128;
  function squircle(x, r) { x.beginPath(); x.roundRect(0, 0, TILE, TILE, r); }
  async function tile(url) {
    const key = `${state.look.id}:${state.look.icons || ''}:${url}`;
    if (made.has(key)) return made.get(key);
    const job = (async () => {
      const img = new Image(); img.src = url; await img.decode();
      const s = document.createElement('canvas'); s.width = s.height = TILE;
      const sx = s.getContext('2d', { willReadFrequently: true });
      const k = TILE / Math.max(img.width, img.height); sx.imageSmoothingQuality = 'high';
      sx.drawImage(img, (TILE - img.width * k) / 2, (TILE - img.height * k) / 2, img.width * k, img.height * k);
      const px = sx.getImageData(0, 0, TILE, TILE).data;
      let x0 = TILE, y0 = TILE, x1 = 0, y1 = 0, solid = 0, r = 0, g = 0, bl = 0, light = 0;
      for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
        const i = (y * TILE + x) * 4, a = px[i + 3];
        if (a < 40) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        solid++; r += px[i]; g += px[i + 1]; bl += px[i + 2]; if (px[i] + px[i + 1] + px[i + 2] > 690) light++;
      }
      const c = document.createElement('canvas'); c.width = c.height = TILE;
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      if (!solid) return url;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1, full = solid / (bw * bh) > .86 && Math.abs(bw - bh) < 10, tint = state.look.icons;
      x.save(); squircle(x, 30); x.clip();
      if (full) x.drawImage(s, x0 + 1, y0 + 1, bw - 2, bh - 2, 0, 0, TILE, TILE);
      else {
        const white = light / solid > .8, gr = x.createLinearGradient(0, 0, 0, TILE);
        gr.addColorStop(0, white ? '#3a4152' : '#ffffff'); gr.addColorStop(1, white ? '#1c212d' : '#e9edf6');
        x.fillStyle = gr; x.fillRect(0, 0, TILE, TILE);
        const m = 88 / Math.max(bw, bh);
        x.drawImage(s, x0, y0, bw, bh, (TILE - bw * m) / 2, (TILE - bh * m) / 2, bw * m, bh * m);
      }
      if (tint) recolour(x, tint);
      x.restore();
      // Light along the top edge, as if the tile were glass
      const e = x.createLinearGradient(0, 0, 0, TILE);
      e.addColorStop(0, 'rgba(255,255,255,.75)'); e.addColorStop(.35, 'rgba(255,255,255,.08)'); e.addColorStop(1, 'rgba(255,255,255,.3)');
      x.strokeStyle = e; x.lineWidth = 3; x.beginPath(); x.roundRect(1.5, 1.5, TILE - 3, TILE - 3, 29); x.stroke();
      return c.toDataURL();
    })().catch(() => url);
    made.set(key, job);
    if (made.size > 220) made.delete(made.keys().next().value);
    return job;
  }
  // Two colours: the tile's own background becomes the first, what's drawn on it the second
  function recolour(x, [a, b]) {
    const d = x.getImageData(0, 0, TILE, TILE), p = d.data, A = C.hexToRgb(a), B = C.hexToRgb(b);
    const lum = i => (p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11) / 255;
    // (the background: what's along the edges)
    let n = 0, br = 0, bg = 0, bb = 0;
    for (let i = 20; i < TILE - 20; i += 3) for (const [u, v] of [[i, 5], [i, TILE - 6], [5, i], [TILE - 6, i]]) { const q = (v * TILE + u) * 4; if (p[q + 3] < 200) continue; n++; br += p[q]; bg += p[q + 1]; bb += p[q + 2]; }
    if (!n) return;
    br /= n; bg /= n; bb /= n;
    let far = 1;
    const dist = new Float32Array(TILE * TILE);
    for (let i = 0, q = 0; i < p.length; i += 4, q++) { dist[q] = p[i + 3] ? Math.hypot(p[i] - br, p[i + 1] - bg, p[i + 2] - bb) : 0; }
    const sorted = Float32Array.from(dist).sort(); far = Math.max(60, sorted[Math.floor(sorted.length * .97)]);
    for (let i = 0, q = 0; i < p.length; i += 4, q++) {
      const t = Math.min(1, Math.max(0, (dist[q] / far - .12) / .7)), s = 1.12 - .24 * (Math.floor(q / TILE) / TILE);
      p[i] = Math.min(255, (A.r * (1 - t) + B.r * t) * (t > .5 ? 1 : s)); p[i + 1] = Math.min(255, (A.g * (1 - t) + B.g * t) * (t > .5 ? 1 : s)); p[i + 2] = Math.min(255, (A.b * (1 - t) + B.b * t) * (t > .5 ? 1 : s));
      void lum;
    }
    x.putImageData(d, 0, 0);
  }
  // A tile with one of Gel's own drawings
  function drawn(name) { const t = el('span', 'plate'); t.append(icon(name)); return t; }

  // ---------- What can be clicked ----------
  let told = '';
  function report(list, dock) {
    const box = (e, grow = 0) => { const r = e.getBoundingClientRect(); return { x: Math.floor(r.left - grow), y: Math.floor(r.top - grow), width: Math.ceil(r.width + grow * 2), height: Math.ceil(r.height + grow * 2) }; };
    // Where the dock lives, even while it has slid away: Gel compares windows with this, and a dock
    // that said it was below the screen would look free again, come back, and slide away for ever
    const home = e => { let x = 0, y = 0; for (let n = e; n; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; } return { x, y, width: e.offsetWidth, height: e.offsetHeight }; };
    const rects = list.filter(e => e && !e.hidden && e.offsetWidth).map(e => box(e, Number(e.dataset.grow) || 0)), main = dock ? home(dock) : null, key = JSON.stringify([rects, main]);
    if (key !== told) { told = key; api.rects(rects, main); }
  }
  const range = i => i.style.setProperty('--val', `${((i.value - i.min) / (i.max - i.min)) * 100}%`);
  // Sends the newest value at most every so often while a slider moves
  function gently(fn, ms = 70) { let t = null, v, busy = false; const go = async () => { t = null; if (busy) { t = setTimeout(go, ms); return; } busy = true; try { await fn(v); } catch (_) { /* the next one */ } busy = false; }; return x => { v = x; if (!t) t = setTimeout(go, ms); }; }
  const clock = (fn) => { let t = null; const tick = () => { fn(new Date()); clearTimeout(t); t = setTimeout(tick, 60500 - (Date.now() % 60000)); }; tick(); return tick; };

  async function begin(update, back) {
    state.onBack = back;
    const r = await api.ready();
    state.settings = (r && r.settings) || {}; state.theme = r && r.theme;
    paintLook(); drawAll();
    await paintBack();
    api.onUpdate(m => {
      if (!m) return;
      if (m.settings) { state.settings = m.settings; paintLook(); }
      if ('theme' in m) { state.theme = m.theme; paintLook(); }
      if (m.backdrop) paintBack();
      update(m);
    });
    window.addEventListener('resize', () => { place(); });
    return r || {};
  }
  window.G = { api, $, el, state, icon, drawAll, tile, drawn, report, place, paintBack, range, gently, clock, begin };
})();
