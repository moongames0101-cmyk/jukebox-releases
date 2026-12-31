/* The dock: your apps, Search, the control centre, the time and the bin. */
(async function () {
  const { api, $, el, state, icon, tile, drawn, report, place, clock } = G;
  const dock = $('#dock'), apps = $('#apps'), fixed = $('#fixed'), end = $('#end'), tip = $('#tip'), menu = $('#menu'), items = menu.querySelector('.items');
  let begun = false, list = [], menuFor = null, drag = null, inside = false, first = true;
  const tiles = new Map();
  const all = () => [...dock.querySelectorAll('.tile')];
  const rects = () => requestAnimationFrame(() => { dock.dataset.grow = '0'; report([dock, ...all().filter(t => t.big).slice(0, 7), menu], dock); });

  function button(cls, name, face, act) {
    const b = el('button', `tile ${cls}`); b.setAttribute('aria-label', name); b.dataset.name = name;
    const f = el('span', 'face'); f.append(face); b.append(f, el('i', 'dot'));
    if (act) b.addEventListener('click', () => { hop(b); act(); });
    return b;
  }
  function hop(b) { if (!state.settings.bounce) return; b.classList.remove('hop'); void b.offsetWidth; b.classList.add('hop'); }
  dock.addEventListener('animationend', e => { const t = e.target.closest('.tile'); if (t) t.classList.remove('hop', 'new'); });

  const BIN = full => `<svg viewBox="0 0 48 52" aria-hidden="true"><defs><linearGradient id="bg" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".78"/><stop offset=".45" stop-color="#dfe6f2" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity=".7"/></linearGradient></defs>${full ? '<path d="M11 12l6-7 7 5 6-6 8 8z" fill="#fff" stroke="#b9c4d8"/>' : ''}<path d="M7 11h34l-4 36a4 4 0 01-4 3.500H15a4 4 0 01-4-3.500z" fill="url(#bg)" stroke="#fff" stroke-opacity=".7"/><rect x="5" y="8" width="38" height="5" rx="2.500" fill="#fff" fill-opacity=".85"/><path d="M16 18l2 27M24 18v27M32 18l-2 27" stroke="#8493ad" stroke-opacity=".45" stroke-width="1.500" fill="none"/></svg>`;
  const binFace = full => { const t = document.createElement('template'); t.innerHTML = BIN(full); return t.content.firstChild; };

  const start = button('start', 'Start', drawn('start'), () => api.act(state.settings.mac ? 'launch' : 'start'));
  const find = button('', 'Search', drawn('search'), () => api.act('search'));
  const control = button('', 'Control centre', drawn('control'), () => api.act('control'));
  const bin = button('bin', 'Recycle Bin', binFace(false), () => api.act('bin'));
  const when = el('button', 'when'); when.setAttribute('aria-label', 'Calendar and notifications');
  const time = el('b'), date = el('span'); when.append(time, date); when.addEventListener('click', () => api.act('notifications'));
  fixed.append(start, find); end.append(control, when, bin);
  async function lookAtBin() { const r = await api.act('bin-look'); if (r && r.ok && r.full !== bin.full) { bin.full = r.full; bin.querySelector('.face').replaceChildren(binFace(r.full)); } }

  // ---------- Apps ----------
  async function face(b, item) {
    const key = `${state.look.id}|${item.icon || ''}|${item.name}`;
    if (b.shown === key) return;
    b.shown = key;
    const f = b.querySelector('.face');
    if (!item.icon) { const p = el('span', 'plate', (item.name || '?').trim().slice(0, 1).toUpperCase()); p.style.fontSize = 'calc(var(--size) * .42)'; f.replaceChildren(p); return; }
    const src = await tile(item.icon);
    if (b.shown !== key) return;
    const img = el('img'); img.alt = ''; img.draggable = false; img.src = src; f.replaceChildren(img);
  }
  function show(next) {
    list = next;
    if (drag) return;
    const keep = new Set(next.map(i => i.id));
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches, how = { duration: 320, easing: 'cubic-bezier(.3, .9, .3, 1)' };
    for (const [id, b] of tiles) if (!keep.has(id)) {
      tiles.delete(id); b.classList.add('gone');
      if (still || !b.offsetWidth) b.remove(); else { apps.append(b); b.animate([{ width: `${b.offsetWidth}px`, opacity: 1, scale: '1' }, { width: '0px', marginLeft: '-7px', opacity: 0, scale: '.3' }], how).finished.catch(() => {}).then(() => { b.remove(); fit(); }); }
    }
    next.forEach((item, n) => {
      let b = tiles.get(item.id); const fresh = !b && !first;
      if (!b) { b = button(first ? '' : 'new', item.name, el('span')); b.dataset.id = item.id; tiles.set(item.id, b); }
      if (apps.children[n] !== b) apps.insertBefore(b, apps.children[n] || null);
      b.dataset.name = item.name; b.setAttribute('aria-label', item.name + (item.running ? ', open' : ''));
      b.classList.toggle('running', item.running); b.classList.toggle('front', item.front); b.classList.toggle('attention', item.attention);
      face(b, item);
      if (fresh && !still) b.animate([{ width: '0px', marginLeft: '-7px' }, { width: getComputedStyle(b).width, marginLeft: '0px' }], how).finished.catch(() => {}).then(fit);
    });
    first = false;
    fit();
  }
  // Smaller when there are a lot of apps, so they all fit
  function fit() {
    const want = state.settings.size || 52, n = list.length + 4 - (state.settings.bar ? 0 : 0), room = window.innerWidth - 60 - (when.hidden ? 0 : 90) - n * 7 - 50;
    document.body.style.setProperty('--size', `${Math.max(24, Math.min(want, Math.floor(room / n)))}px`);
    requestAnimationFrame(() => { place(); rects(); });
  }

  // ---------- The pointer ----------
  // Icons grow towards the pointer and their neighbours make room, as on a Mac. Worked out from where
  // everything sits at rest, so nothing shakes; the glass grows by the same amount at both ends.
  let mouseX = null, asked = 0;
  function spread() {
    asked = 0;
    const kids = [...dock.querySelectorAll('.tile, .sep, .when')].filter(k => !k.hidden), size = parseFloat(getComputedStyle(document.body).getPropertyValue('--size')) || 52;
    const on = mouseX !== null && !drag && menu.hidden;
    const mid = k => { let x = 0; for (let n = k; n; n = n.offsetParent) x += n.offsetLeft; return x + k.offsetWidth / 2; };
    const list = kids.map(k => { const far = on && k.classList.contains('tile') ? Math.abs(mouseX - mid(k)) / (size * 2.3) : 1, s = far < 1 ? 1 + .42 * Math.cos(far * Math.PI / 2) ** 2 : 1; return { k, s, extra: k.offsetWidth * (s - 1) }; });
    const total = list.reduce((n, i) => n + i.extra, 0);
    let left = -total / 2;
    for (const i of list) { const dx = left + i.extra / 2; left += i.extra; i.k.big = i.s > 1.02; i.k.style.transform = on && total ? `translateX(${dx.toFixed(1)}px)${i.s > 1 ? ` scale(${i.s.toFixed(3)})` : ''}` : ''; }
    dock.style.setProperty('--grow', `${(total / 2).toFixed(1)}px`);
  }
  const soon = () => { if (!asked) asked = requestAnimationFrame(spread); };
  dock.addEventListener('pointermove', e => { mouseX = e.clientX; soon(); });
  function lift(t) {
    if (!t && !dock.matches(':hover')) { mouseX = null; soon(); }
    for (const x of all()) x.classList.remove('up');
    if (t && !drag) {
      t.classList.add('up');
      const r = t.getBoundingClientRect(), d = dock.getBoundingClientRect(), size = parseFloat(getComputedStyle(document.body).getPropertyValue('--size'));
      tip.textContent = t.dataset.name; tip.style.left = `${r.left + r.width / 2}px`; tip.style.top = `${d.top - size * .42 - 34}px`;
      tip.classList.toggle('on', menu.hidden);
    } else tip.classList.remove('on');
    rects();
    setTimeout(rects, 240);
  }
  dock.addEventListener('pointerover', e => { const t = e.target.closest('.tile'); if (t && !t.classList.contains('up')) lift(t); else if (!t) lift(null); });
  dock.addEventListener('pointerleave', () => { mouseX = null; soon(); lift(null); });
  api.onHover(on => { inside = on; if (!on) { mouseX = null; soon(); lift(null); closeMenu(); } else lookAtBin(); });

  apps.addEventListener('click', async e => {
    const t = e.target.closest('.tile');
    if (!t || (drag && drag.moved)) return;
    closeMenu(); hop(t);
    api.app(t.dataset.id, 'click');
  });
  apps.addEventListener('auxclick', e => { const t = e.target.closest('.tile'); if (t && e.button === 1) { hop(t); api.app(t.dataset.id, 'new'); } });

  // ---------- The menu ----------
  function closeMenu() { if (!menu.hidden) { menu.hidden = true; menuFor = null; rects(); } }
  function entry(name, fn) { const b = el('button', '', name); b.setAttribute('role', 'menuitem'); b.addEventListener('click', () => { closeMenu(); fn(); }); return b; }
  function openMenu(t, entries) {
    items.replaceChildren(...entries);
    menu.hidden = false; menuFor = t; tip.classList.remove('on');
    const r = t.getBoundingClientRect(), d = dock.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, r.left + r.width / 2 - menu.offsetWidth / 2))}px`;
    menu.style.top = `${Math.max(4, d.top - menu.offsetHeight - 22)}px`;
    place(); rects();
  }
  dock.addEventListener('contextmenu', async e => {
    e.preventDefault();
    const t = e.target.closest('.tile');
    if (menuFor && menuFor === t) { closeMenu(); return; }
    if (t && t.dataset.id) {
      const id = t.dataset.id, item = list.find(i => i.id === id);
      if (!item) return;
      const w = item.running ? await api.windows(id) : null, out = [];
      if (w && w.ok && w.windows.length) { for (const x of w.windows.slice(0, 8)) out.push(entry(x.title || item.name, () => api.app(id, 'focus', x.index))); out.push(el('hr')); }
      out.push(entry(item.running ? 'New window' : 'Open', () => { hop(t); api.app(id, 'new'); }));
      out.push(entry(item.pinned ? 'Remove from dock' : 'Keep in dock', () => api.app(id, item.pinned ? 'unpin' : 'pin')));
      if (item.running) out.push(entry(item.count > 1 ? 'Close all windows' : 'Close', () => api.app(id, 'closeAll')));
      openMenu(t, out);
    } else openMenu(t || dock, [entry('Dock settings', () => api.act('edit')), entry('Task view', () => api.act('taskview')), entry('Show desktop', () => api.act('desktop')), entry('Tray icons', () => api.act('tray'))]);
  });
  document.addEventListener('pointerdown', e => { api.press(true); if (!menu.hidden && !menu.contains(e.target) && e.button === 0) closeMenu(); });
  document.addEventListener('pointerup', () => api.press(false));

  // ---------- Moving pinned apps ----------
  apps.addEventListener('pointerdown', e => {
    const t = e.target.closest('.tile'), item = t && list.find(i => i.id === t.dataset.id);
    if (e.button !== 0 || !item || !item.pinned) return;
    drag = { t, x: e.clientX, moved: false, pinned: list.filter(i => i.pinned).length };
    t.setPointerCapture(e.pointerId);
  });
  apps.addEventListener('pointermove', e => {
    if (!drag || (!drag.moved && Math.abs(e.clientX - drag.x) < 7)) return;
    if (!drag.moved) { drag.moved = true; lift(null); drag.t.classList.add('drag'); }
    const others = [...apps.children].filter(c => c !== drag.t).slice(0, drag.pinned - 1);
    const to = others.findIndex(c => { const r = c.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; });
    const before = to < 0 ? (others[others.length - 1] ? others[others.length - 1].nextElementSibling : null) : others[to];
    if (before !== drag.t && drag.t.nextElementSibling !== before) {
      const were = new Map([...apps.children].map(c => [c, c.offsetLeft]));
      apps.insertBefore(drag.t, before);
      for (const [c, x] of were) if (c !== drag.t && c.offsetLeft !== x) c.animate([{ translate: `${x - c.offsetLeft}px` }, { translate: '0px' }], { duration: 240, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
  });
  const drop = () => {
    if (!drag) return;
    const d = drag;
    d.t.classList.remove('drag');
    if (d.moved) api.move(d.t.dataset.id, [...apps.children].indexOf(d.t));
    setTimeout(() => { drag = null; }, 0); // after the click this press also makes
  };
  apps.addEventListener('pointerup', drop); apps.addEventListener('pointercancel', drop);

  // Headphones coming and going (Gel's main process looks at what it was)
  if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', () => api.devices());

  function restyle() {
    const l = state.look, s = state.settings;
    document.body.classList.toggle('tinted', !!l.icons);
    if (l.icons) { document.body.style.setProperty('--icon-a', `#${l.icons[0]}`); document.body.style.setProperty('--icon-b', `#${l.icons[1]}`); }
    // On a Mac these are up on the bar
    when.hidden = !s.clock || (s.mac && s.bar); find.hidden = control.hidden = s.mac && s.bar;
    start.dataset.name = s.mac ? 'Apps' : 'Start'; start.setAttribute('aria-label', start.dataset.name);
    for (const i of list) { const b = tiles.get(i.id); if (b) face(b, i); }
    fit();
  }
  state.where = 'bottom';
  await G.begin(m => {
    if (m.settings || 'theme' in m) restyle();
    if (m.items) show(m.items);
    if ('tucked' in m) { document.body.classList.toggle('tucked', m.tucked); if (m.tucked) closeMenu(); setTimeout(rects, 380); }
  }, () => { if (begun) restyle(); });
  begun = true;
  clock(d => { time.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); date.textContent = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }); rects(); });
  restyle(); lookAtBin(); setInterval(lookAtBin, 5 * 60 * 1000);
  window.addEventListener('resize', fit);
  void icon; void inside;
})();
