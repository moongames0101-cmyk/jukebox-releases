/* Your apps in a grid over the whole screen, a page at a time. Type to find one. */
G.launchpad = function () {
  const { api, $, el, icon, tile } = G;
  const q = $('#lq'), grid = $('#lgrid'), dots = $('#dots'), view = $('#launch');
  const pics = new Map(); // name → picture, so turning back a page doesn't blink
  let list = [], page = 0, at = -1, turn = 0, wheel = 0, open = false;
  const cols = () => (window.innerWidth < 1100 ? 5 : 7), rows = () => (window.innerHeight < 760 ? 4 : 5), each = () => cols() * rows(), pages = () => Math.max(1, Math.ceil(list.length / each()));
  async function pictures(show, mine) {
    // One after another, and not for a page you've already left
    for (const [a, box] of show) {
      if (mine !== turn) return;
      if (!pics.has(a.name)) { const r = await api.resultIcon(a.n).catch(() => null); if (mine !== turn) return; if (!r || !r.icon) continue; pics.set(a.name, await tile(r.icon)); }
      const i = el('img'); i.alt = ''; i.draggable = false; i.src = pics.get(a.name); box.replaceChildren(i); box.classList.add('has');
    }
  }
  // The one you open grows towards you as the rest go
  function start(a, b) { if (b) b.classList.add('go'); api.result(a.n); }
  // The page you leave slides out as the next slides in
  function leave(way) {
    const old = grid.cloneNode(true), w = grid.offsetWidth * 1.1; old.removeAttribute('id'); old.classList.add('old');
    old.style.left = `${grid.offsetLeft}px`; old.style.top = `${grid.offsetTop}px`; old.style.width = `${grid.offsetWidth}px`; old.style.height = `${grid.offsetHeight}px`; old.style.margin = '0';
    view.append(old);
    const how = { duration: 420, easing: 'cubic-bezier(.25, .9, .3, 1)' };
    old.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-way * w}px)`, opacity: 0 }], how).finished.catch(() => {}).then(() => old.remove());
    grid.animate([{ transform: `translateX(${way * w}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], how);
  }
  let shown = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function draw(turned = false) {
    const mine = ++turn, show = [];
    page = Math.max(0, Math.min(pages() - 1, page));
    if (turned && page !== shown && !calm.matches) leave(Math.sign(page - shown));
    shown = page;
    grid.style.setProperty('--cols', cols()); grid.style.setProperty('--rows', rows());
    grid.replaceChildren(...list.slice(page * each(), (page + 1) * each()).map((a, i) => {
      const b = el('button', 'lapp'), p = el('span', 'pic'); p.append(icon('apps')); b.append(p, el('span', '', a.name)); b.title = a.name; b.tabIndex = -1; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(page * each() + i === at));
      b.addEventListener('click', () => start(a, b)); show.push([a, p]); return b;
    }));
    if (!list.length) grid.append(el('p', 'lnone', q.value.trim() ? 'No apps with that name' : 'Looking for your apps\u2026'));
    dots.replaceChildren(...(pages() > 1 ? Array.from({ length: pages() }, (_x, n) => { const d = el('button'); d.setAttribute('aria-label', `Page ${n + 1}`); d.setAttribute('aria-current', String(n === page)); d.addEventListener('click', () => { page = n; at = -1; draw(true); q.focus(); }); return d; }) : []));
    pictures(show, mine);
  }
  let asked = 0;
  async function find() { const me = ++asked, r = await api.search(q.value, 'launch'); if (me !== asked || !open || !r || !r.ok) return; list = r.results; page = 0; at = q.value.trim() && list.length ? 0 : -1; draw(); }
  const pick = n => { at = Math.max(0, Math.min(list.length - 1, n)); page = Math.floor(at / each()); draw(true); };
  q.addEventListener('input', find);
  view.addEventListener('keydown', e => {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols(), ArrowUp: -cols() }[e.key];
    if (by && !(q.value && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && at < 0)) { e.preventDefault(); pick(at < 0 ? page * each() : at + by); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); page += e.key === 'PageDown' ? 1 : -1; at = -1; draw(true); }
    else if (e.key === 'Enter' && list[at]) { e.preventDefault(); start(list[at], grid.children[at % each()]); }
  });
  view.addEventListener('wheel', e => { const t = Date.now(), d = e.deltaY || e.deltaX; if (Math.abs(d) < 8 || t - wheel < 320) return; const to = page + Math.sign(d); if (to < 0 || to >= pages()) return; wheel = t; page = to; at = -1; draw(true); }, { passive: true });
  window.addEventListener('resize', () => { if (open) draw(); });
  const tidy = () => { for (const o of view.querySelectorAll('.old')) o.remove(); };
  return { open() { tidy(); open = true; q.value = ''; list = []; at = -1; page = 0; draw(); q.focus(); find(); }, close() { open = false; turn++; } };
};
