/* The cards: headphones connecting, and a file arriving from your phone. */
(async function () {
  const { api, $, el, icon, report, place } = G;
  const card = $('#card'), body = $('#body');
  const svg = t => { const x = document.createElement('template'); x.innerHTML = t; return x.content.firstChild; };
  const GR = '<defs><linearGradient id="w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#cfd6e4"/></linearGradient></defs>';
  const BUDS = `<svg viewBox="0 0 110 100" aria-hidden="true">${GR}<g id="b"><path d="M14 26c0-14 12-20 22-17 8 2.500 11 10 10 19v55a6 6 0 01-12 0V54C22 53 14 41 14 26z" fill="url(#w)" stroke="#b7c0d2" stroke-width=".8"/><ellipse cx="21" cy="27" rx="7.500" ry="11" transform="rotate(18 21 27)" fill="#e9edf5" stroke="#b7c0d2" stroke-width=".8"/><ellipse cx="19" cy="27" rx="3.500" ry="6" transform="rotate(18 19 27)" fill="#3a4255"/><rect x="38" y="17" width="4" height="13" rx="2" fill="#3a4255"/><path d="M34 81h12" stroke="#aeb7c9" stroke-width="2"/></g><use href="#b" transform="matrix(-1 0 0 1 110 0)"/></svg>`;
  const CASE = `<svg viewBox="0 0 110 100" aria-hidden="true">${GR}<rect x="8" y="14" width="94" height="72" rx="28" fill="url(#w)" stroke="#b7c0d2" stroke-width=".8"/><path d="M8 40h94" stroke="#b3bccd" stroke-width="1.400"/><circle cx="55" cy="54" r="2.200" fill="#36d058"/><rect x="42" y="37.500" width="26" height="5" rx="2.500" fill="#dfe4ee" stroke="#b7c0d2" stroke-width=".6"/></svg>`;
  const OVER = `<svg viewBox="0 0 110 100" aria-hidden="true">${GR}<path d="M20 62V48a35 35 0 0170 0v14" fill="none" stroke="#c4ccdb" stroke-width="7" stroke-linecap="round"/><rect x="9" y="50" width="25" height="42" rx="12" fill="url(#w)" stroke="#b7c0d2"/><rect x="76" y="50" width="25" height="42" rx="12" fill="url(#w)" stroke="#b7c0d2"/></svg>`;
  function ring(name, p) {
    const d = el('div'), v = p.level, len = 2 * Math.PI * 14, colour = v <= 20 && !p.charging ? '#ff453a' : '#34c759';
    d.append(svg(`<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="14" stroke="currentColor" opacity=".18"/><circle cx="17" cy="17" r="14" stroke="${colour}" stroke-dasharray="${(len * v) / 100} ${len}"/></svg>`), el('strong', '', `${v}%`), document.createTextNode(p.charging ? `${name}, charging` : name));
    return d;
  }
  const size = n => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  function show(m) {
    if (!m) { card.classList.remove('on'); return; }
    if (m.kind === 'file') {
      const top = el('div', 'top'), who = el('span', 'who'), ok = el('i'), t = el('div', 't'), line = el('span'); who.append(icon('web')); ok.append(icon('check')); who.append(ok);
      line.append(el('b', '', m.device || 'Phone'), document.createTextNode(` \u00b7 ${m.via || 'Browser'}`)); t.append(el('small', '', 'Received'), line, el('span', '', `${m.name} \u00b7 ${size(m.size)}`)); top.append(who, t);
      if (m.thumb) { const i = el('img'); i.alt = ''; i.src = m.thumb; top.append(i); }
      const keys = el('div', 'keys'), a = el('button', '', 'Show in folder'), b = el('button', '', 'Open'); a.addEventListener('click', () => api.file(m.key)); b.addEventListener('click', () => api.file(m.key, true)); keys.append(a, b);
      body.className = 'file'; body.replaceChildren(top, keys);
    } else {
      const p = m.pods, art = el('div', 'art'), over = m.kind === 'headphones' || (p && p.single); if (over) art.append(svg(OVER)); else art.append(svg(BUDS), svg(CASE));
      const kids = [art, el('b', '', m.name), el('p', '', 'Connected')];
      if (p) { const r = el('div', 'rings'), parts = (p.single ? [['Battery', p.left.level != null ? p.left : p.right]] : [['Left', p.left], ['Right', p.right], ['Case', p.box]]).filter(x => x[1].level != null); r.append(...parts.map(x => ring(...x))); if (parts.length) kids.push(r); }
      body.className = 'pods'; body.replaceChildren(...kids);
    }
    place(); requestAnimationFrame(() => { card.classList.add('on'); setTimeout(() => report([card]), 420); });
    report([card]);
  }
  card.addEventListener('click', e => { if (!e.target.closest('button')) api.dismiss(); });
  let early, ready = false;
  api.onCard(m => { if (ready) show(m); else early = m; });
  await G.begin(() => {});
  ready = true;
  if (early) show(early);
})();
