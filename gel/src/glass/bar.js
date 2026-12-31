/* The bar along the top: Gel, the app you're using, and the icons. The island sits between them. */
(async function () {
  const { api, $, state, report, clock } = G;
  const left = $('#left'), right = $('#right');
  $('#gel').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 4c4.800 0 7.800 3.100 7.800 7.600v4.200c0 2.600-2 4.200-4.600 4.200H8.800c-2.600 0-4.600-1.600-4.600-4.200v-4.200C4.200 7.100 7.200 4 12 4z"/><circle cx="9" cy="12" r="1.150" fill="#fff"/><circle cx="15" cy="12" r="1.150" fill="#fff"/><path class="smile" d="M10.300 14.700q1.700 1.500 3.400 0" fill="none" stroke="#fff" stroke-width="1.200" stroke-linecap="round"/></svg>';
  const menus = $('#menus'), named = [...document.querySelectorAll('[data-menu]'), $('#gel')];
  $('#gel').dataset.menu = 'gel';
  let open = '', name = '';
  const drop = b => { if (b.id === 'front' && !state.settings.mac) return; const r = b.getBoundingClientRect(); api.act('menu', { what: b.dataset.menu, x: Math.round(r.left - 10) }); };
  // Once one is open, the next opens as the pointer gets to it
  for (const b of named) { b.addEventListener('click', () => drop(b)); b.addEventListener('pointerenter', () => { if (open && open !== b.dataset.menu) { open = b.dataset.menu; drop(b); } }); }
  const rects = () => requestAnimationFrame(() => report([left, right]));
  for (const b of document.querySelectorAll('[data-act]')) b.addEventListener('click', () => api.act(b.dataset.act));
  document.addEventListener('contextmenu', e => { e.preventDefault(); api.act('edit'); });
  const front = n => { name = n || ''; $('#front').textContent = name || 'Desktop'; menus.hidden = !state.settings.mac || !name; $('#front').disabled = !state.settings.mac || !name; rects(); };
  const ink = b => { const light = b.url ? b.top < .56 : state.look.dark; document.body.classList.toggle('light-text', light); document.body.classList.toggle('dark-text', !light); const e = $('#gel').querySelectorAll('circle'); for (const c of e) c.setAttribute('fill', light ? '#10182c' : '#fff'); $('#gel .smile').setAttribute('stroke', light ? '#10182c' : '#fff'); };
  const r = await G.begin(m => {
    if ('front' in m) front(m.front);
    if ('tucked' in m) document.body.classList.toggle('tucked', m.tucked);
    if ('panel' in m) { for (const b of document.querySelectorAll('[data-act]')) b.classList.toggle('open', b.dataset.act === m.panel); open = m.panel === 'menu' ? m.what || 'gel' : ''; for (const b of named) b.classList.toggle('open', b.dataset.menu === open); }
    if (m.settings) front(name);
  }, ink);
  if (!state.back) ink({});
  front(r.front);
  clock(d => { $('#clock').textContent = `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}  ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; rects(); });
  window.addEventListener('resize', rects);
})();
