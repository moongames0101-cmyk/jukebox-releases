/* The panels: Search, the control centre, Sound and Share. One page, so opening the next is quick. */
(async function () {
  const { api, $, el, state, icon, tile, report, place, range, gently } = G;
  const views = ['search', 'control', 'sound', 'share', 'settings', 'menu', 'launch'];
  let view = null, turn = 0;
  const text = (b, s) => { const d = el('div'); d.append(el('b', '', b)); if (s != null) d.append(el('small', '', s)); return d; };
  const slider = (name, max = 100) => { const i = el('input'); i.type = 'range'; i.min = 0; i.max = max; i.value = 0; i.setAttribute('aria-label', name); i.addEventListener('input', () => range(i)); range(i); return i; };
  const put = (i, v) => { if (document.activeElement !== i || !i.matches(':active')) { i.value = v; range(i); } };

  // ---------- Search ----------
  let q = $('#q'), out = $('#results'); const ghost = $('#ghost');
  const KINDS = [['all', 'All'], ['apps', 'Apps'], ['settings', 'Settings'], ['files', 'Files'], ['actions', 'Actions'], ['web', 'Web']];
  let kind = 'all', results = [], at = 0, asked = 0;
  const pics = new Map(); // name+note → tile, so typing on doesn't blink
  for (const [id, name] of KINDS) { const b = el('button', '', name); b.dataset.kind = id; b.setAttribute('role', 'radio'); b.addEventListener('click', () => { kind = id; chips(); find(); q.focus(); }); $('#chips').append(b); }
  const chips = () => { for (const b of $('#chips').children) b.setAttribute('aria-checked', String(b.dataset.kind === kind)); };
  async function find() {
    const r = await api.search(q.value, kind);
    if (r && r.ok && r.id >= asked) { asked = r.id; showResults(r); }
  }
  function select(n, scroll = true) {
    at = Math.max(0, Math.min(results.length - 1, n));
    [...out.children].forEach((c, i) => { c.setAttribute('aria-selected', String(i === at)); if (i === at && scroll) c.scrollIntoView({ block: 'nearest' }); });
    const r = results[at]; hint(r);
  }
  // "— Open" after what you typed, as a reminder of what Enter does
  const measure = document.createElement('canvas').getContext('2d');
  function hint(r) {
    if (view === 'settings') return;
    ghost.textContent = r && q.value ? ({ web: '\u2014 Search', actions: '\u2014 Do it' }[r.kind] || '\u2014 Open') : '';
    const s = getComputedStyle(q); measure.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    ghost.style.left = `${q.offsetLeft + Math.min(q.offsetWidth - 110, measure.measureText(q.value).width + 6)}px`;
    if (q.scrollWidth > q.clientWidth) ghost.textContent = '';
  }
  function showResults(r) {
    results = r.results;
    out.replaceChildren(...results.map((x, i) => {
      const b = el('button', 'res'); b.setAttribute('role', 'option'); b.tabIndex = -1;
      const p = el('span', 'pic'), key = `${state.look.id}|${x.kind}|${x.name}|${x.note}`;
      const has = src => { const im = el('img'); im.alt = ''; im.src = src; p.replaceChildren(im); p.classList.add('has'); };
      if (pics.has(key)) has(pics.get(key));
      else {
        p.append(icon({ files: 'file' }[x.kind] || x.kind));
        if (x.kind === 'apps' || x.kind === 'files') api.resultIcon(x.n).then(async v => { if (v && v.icon) { const s = x.kind === 'apps' ? await tile(v.icon) : v.icon; pics.set(key, s); if (pics.size > 200) pics.delete(pics.keys().next().value); has(s); } });
      }
      b.append(p, text(x.name, x.note));
      b.addEventListener('pointermove', () => { if (at !== i) select(i, false); });
      b.addEventListener('click', e => api.result(x.n, e.ctrlKey));
      return b;
    }));
    select(0); settle();
  }
  q.addEventListener('input', () => { hint(null); find(); });
  const searchKeys = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); select(at + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); select(at - 1); }
    else if (e.key === 'Enter' && results[at]) { e.preventDefault(); api.result(results[at].n, e.ctrlKey); }
    else if (e.key === 'Tab') { e.preventDefault(); const n = KINDS.findIndex(k => k[0] === kind); kind = KINDS[(n + (e.shiftKey ? KINDS.length - 1 : 1)) % KINDS.length][0]; chips(); find(); }
  };
  $('#search').addEventListener('keydown', searchKeys);
  // In the settings menu, typing looks everywhere, so apps are still a few letters away
  const mac = G.settingsMenu({ text, slider, put, part, search: () => { if (view === 'settings') { if (!q.value.trim()) { asked++; results = []; out.replaceChildren(); } else find(); } }, settle: () => settle() });
  const grid = G.launchpad();
  $('#sq').addEventListener('keydown', e => { if (e.key !== 'Tab' && q.value.trim()) searchKeys(e); });

  // ---------- Control centre ----------
  const control = $('#control');
  function part(n) { return api.part(n).then(r => (r && r.ok ? r.value : null)).catch(() => null); }
  const sheet = cls => { const s = el('div', `sheet ${cls}`); s.append(el('div', 'pane')); control.append(s); return s; };
  function pill(name, ic, go, more) {
    const s = sheet('pill'), b = el('button', 'go'), r = el('span', 'round'), t = text(name, ''); r.append(icon(ic)); b.append(r, t); s.append(b);
    b.addEventListener('click', () => go(!s.classList.contains('on')));
    if (more) { const m = el('button', 'more'); m.setAttribute('aria-label', `${name} settings`); m.append(icon('chevron')); m.addEventListener('click', more); s.append(m); }
    return { s, set(on, note, title) { s.classList.toggle('on', on); t.lastChild.textContent = note; t.lastChild.hidden = !note; if (title) t.firstChild.textContent = title; b.setAttribute('aria-pressed', String(on)); } };
  }
  const bt = pill('Bluetooth', 'bluetooth', async on => { bt.set(on, on ? 'Turning on' : 'Turning off'); const r = await api.act('bluetooth', on); showBt(r && r.ok ? r : null); }, () => api.act('bluetooth-settings'));
  const showBt = v => (v && v.there ? bt.set(v.on, v.on ? 'On' : 'Off') : bt.set(false, 'Not on this PC'));
  const media = sheet('media'), cover = el('span', 'cover'), song = text('Nothing playing', ''), keys = el('div', 'keys');
  for (const [a, i, n] of [['previous', 'prev', 'Previous song'], ['toggle', 'play', 'Play or pause'], ['next', 'next', 'Next song']]) { const b = el('button'); b.setAttribute('aria-label', n); b.dataset.a = a; b.append(icon(i)); b.addEventListener('click', () => { api.music(a); if (a === 'toggle') { playing = !playing; showKeys(); } }); keys.append(b); }
  media.append(cover, song, keys);
  let playing = false;
  const showKeys = () => keys.children[1].replaceChildren(icon(playing ? 'pause' : 'play'));
  function showMedia(m) {
    const none = !m || m.state === 'none';
    song.firstChild.textContent = none ? 'Nothing playing' : m.title || 'Playing'; song.lastChild.textContent = none ? '' : m.artist || '';
    if (!none && m.cover) { const i = el('img', 'cover'); i.alt = ''; i.src = m.cover; cover.replaceChildren(i); } else cover.replaceChildren(icon('sound'));
    playing = !none && m.state === 'playing'; showKeys();
  }
  const sh = pill('Share', 'share', () => api.act('share'));
  const knob = (name, ic, go) => { const s = sheet('knob'), b = el('button'); b.title = name; b.setAttribute('aria-label', name); b.append(icon(ic)); b.addEventListener('click', () => go(s)); s.append(b); return s; };
  const mode = knob('Dark mode', 'mode', async s => { const on = !s.classList.contains('on'); s.classList.toggle('on', on); const r = await api.act('mode', on); if (!r || !r.ok) s.classList.toggle('on', !on); });
  knob('Screen brightness', 'sun', () => { const v = Number(bright.value) > 60 ? 35 : 100; put(bright, v); setBright(v); });
  knob('Task view', 'windows', () => api.act('taskview'));
  knob('Project to a screen', 'project', () => api.act('project'));
  knob('Screenshot', 'screenshot', () => api.act('screenshot'));
  knob('Record the screen', 'record', () => api.act('record'));
  const focus = pill('Focus', 'moon', async () => { const r = await api.act('quiet'); if (r) showQuiet(r.on); }, () => api.act('quiet-settings'));
  focus.s.classList.add('tall');
  const showQuiet = on => focus.set(on, on ? 'On' : '', on ? 'Do Not Disturb' : 'Focus');
  function wide(name, lowIcon, highIcon, more) { const s = sheet('wide'), r = el('div', 'slide'), i = slider(name); s.append(el('h2', '', name)); const low = icon(lowIcon); low.classList.add('small'); r.append(low, i, icon(highIcon)); if (more) { const b = el('button', 'round'); b.setAttribute('aria-label', 'Sound outputs'); b.append(icon('output')); b.addEventListener('click', more); r.append(b); } s.append(r); return [s, i]; }
  const [brightBox, bright] = wide('Display', 'sun', 'sun'), [, vol] = wide('Sound', 'quietSound', 'sound', () => api.act('sound'));
  const setBright = gently(v => api.act('brightness', v), 180), setVol = gently(v => api.volume({ level: v / 100, mute: false }));
  bright.addEventListener('input', () => setBright(Number(bright.value))); vol.addEventListener('input', () => setVol(Number(vol.value)));
  const edit = sheet('edit'), eb = el('button', '', 'Edit controls'); eb.addEventListener('click', () => api.act('edit')); edit.append(eb);
  function fillControl() {
    const me = turn, got = (n, fn) => part(n).then(v => { if (turn === me) fn(v); });
    got('bluetooth', showBt); got('media', showMedia); got('dark', v => mode.classList.toggle('on', !!(v && v.on))); got('quiet', v => showQuiet(!!(v && v.on)));
    got('share', v => sh.set(!!(v && v.on), v && v.on ? 'Ready for files' : 'From your phone')); got('volume', v => put(vol, v && v.level != null ? Math.round(v.level * 100) : 0));
    got('brightness', v => { brightBox.classList.toggle('off', !(v && v.there)); bright.disabled = !(v && v.there); if (v && v.there) put(bright, v.level); });
  }
  bt.set(false, ''); sh.set(false, 'From your phone'); showMedia(null); showQuiet(false);

  // ---------- Sound ----------
  async function fillSound() {
    const me = turn, body = $('#soundBody'), main = el('div', 'slide'), v = slider('Volume'), set = gently(x => api.volume({ level: x / 100, mute: false }));
    v.addEventListener('input', () => set(Number(v.value))); main.append(icon('quietSound'), v, icon('sound'));
    const outs = el('div'), apps = el('div');
    if (!body.firstChild) { const l = el('button', 'link', 'Sound settings\u2026'); l.addEventListener('click', () => api.act('sound-settings')); body.replaceChildren(el('h2', '', 'Sound'), main, el('hr'), outs, el('hr'), apps, el('hr'), l); }
    else { body.children[1].replaceWith(main); body.children[3].replaceWith(outs); body.children[5].replaceWith(apps); }
    part('volume').then(x => { if (x && x.level != null) put(v, Math.round(x.level * 100)); });
    outs.append(el('h3', '', 'Output'), el('p', 'quietly', 'Looking\u2026'));
    const s = await api.sound();
    if (me !== turn) return;
    if (!s || !s.ok) { outs.lastChild.textContent = "Gel couldn't read the sound outputs just now."; settle(); return; }
    const levels = s.pods ? [['L', s.pods.left], ['R', s.pods.right], ['Case', s.pods.box]].filter(p => p[1] && p[1].level != null).map(p => `${p[0]} ${p[1].level}%`).join('  ') : '';
    outs.replaceChildren(el('h3', '', 'Output'), ...s.outputs.map(o => {
      const b = el('button', `lrow${o.on ? ' on' : ''}`), r = el('span', 'round'); r.append(icon(o.kind)); b.append(r, el('span', '', o.name));
      if (o.on && o.kind === 'pods' && levels) { const l = el('span', 'quietly', levels); l.style.marginLeft = 'auto'; b.append(l); }
      b.setAttribute('aria-pressed', String(o.on));
      b.addEventListener('click', async () => { const was = [...outs.querySelectorAll('.on')]; for (const x of was) x.classList.remove('on'); b.classList.add('on'); const ok = await api.output(o.n); if (!ok || !ok.ok) { b.classList.remove('on'); for (const x of was) x.classList.add('on'); } else part('volume').then(x => { if (x && x.level != null) put(v, Math.round(x.level * 100)); }); });
      return b;
    }));
    if (!s.outputs.length) outs.append(el('p', 'quietly', 'Nothing is plugged in to play sound.'));
    apps.replaceChildren(el('h3', '', 'Apps'), ...(s.apps.length ? [] : [el('p', 'quietly', 'Apps show up here while they play sound.')]), ...s.apps.map(a => {
      const r = el('div', `lrow app${a.muted ? ' muted' : ''}`), p = el('button', 'pic'), i = slider(`${a.name} volume`), send = gently(x => api.appVolume(a.n, { level: x / 100, mute: false }));
      p.setAttribute('aria-label', `Mute ${a.name}`); p.title = 'Mute'; p.append(icon('apps'));
      if (a.icon) tile(a.icon).then(src => { const im = el('img'); im.alt = ''; im.src = src; p.replaceChildren(im); p.classList.add('has'); });
      p.addEventListener('click', () => { const m = !r.classList.contains('muted'); r.classList.toggle('muted', m); api.appVolume(a.n, { mute: m }); });
      i.value = Math.round(a.level * 100); range(i); i.addEventListener('input', () => { r.classList.remove('muted'); send(Number(i.value)); });
      r.append(p, el('b', '', a.name), i); return r;
    }));
    settle();
  }

  // ---------- Share ----------
  function fillShare(s) {
    const body = $('#shareBody'), kids = [el('h2', '', 'Share from your phone')];
    if (s && s.on && s.url) {
      kids.push(el('p', 'quietly', "Point your phone's camera at this, then choose what to send. It arrives in Downloads."));
      const c = Gel.qrPath(s.url), t = document.createElement('template'); t.innerHTML = `<svg class="qr" viewBox="0 0 ${c.size} ${c.size}" shape-rendering="crispEdges" role="img" aria-label="QR code"><path d="${c.d}" fill="#10182c"/></svg>`;
      const stop = el('button', 'stop', 'Stop sharing'); stop.addEventListener('click', async () => { await api.act('share-stop'); await api.act('close'); });
      kids.push(t.content.firstChild, el('p', 'addr', s.url), el('p', 'quietly', 'Your phone needs to be on the same Wi-Fi. If Windows asks about Gel and your network, allow it on private networks. Sharing stops by itself after 10 quiet minutes.'), stop);
    } else kids.push(el('p', 'quietly', s && s.problem ? s.problem : 'Getting ready\u2026'));
    body.replaceChildren(...kids); settle();
  }

  // ---------- Opening and closing ----------
  const settle = () => requestAnimationFrame(() => { place(); report([document.querySelector('.view:not([hidden])')].filter(Boolean)); });
  let going = 0;
  function show(m) {
    const was = view;
    turn++; view = m && m.view;
    clearTimeout(going); document.body.classList.remove('leaving');
    if (!view) {
      // It goes the way it came; Gel hides the window just after
      grid.close(); document.body.classList.add('leaving');
      going = setTimeout(() => { for (const v of views) $(`#${v}`).hidden = true; document.body.classList.remove('leaving'); }, 260);
      return;
    }
    // From one menu on the bar to the next there's nothing to wait for
    document.body.classList.toggle('swap', was === 'menu' && view === 'menu');
    document.body.classList.toggle('from-dock', !!(m && m.from === 'dock' && view !== 'search'));
    for (const v of views) $(`#${v}`).hidden = v !== view;
    if (view === 'search') { q = $('#q'); out = $('#results'); q.value = ''; kind = 'all'; results = []; out.replaceChildren(); ghost.textContent = ''; chips(); q.focus(); find(); }
    const inMenu = view === 'settings';
    q = $(inMenu ? '#sq' : '#q'); out = $(inMenu ? '#sresults' : '#results');
    if (inMenu) { kind = 'all'; results = []; mac.open(m.what); }
    if (view === 'menu') mac.menu(m.what);
    if (view === 'launch') grid.open(); else grid.close();
    if (view === 'control') fillControl();
    if (view === 'sound') fillSound();
    if (view === 'share') fillShare(null);
    settle();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') api.act('close'); });
  document.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.sheet, .lfind, .lapp, .dots') && e.target !== q) api.act('close'); });
  let early = null, ready = false;
  api.onPanel(m => { if (ready) { show(m); if (m.view) G.paintBack(); } else early = m; });
  const r = await G.begin(m => {
    if (m.results && (view === 'search' || (view === 'settings' && q.value.trim())) && m.results.id >= asked) { const keep = at; showResults(m.results); select(keep); }
    if (m.settings) mac.changed();
    if (m.page && view === 'settings') mac.page(m.page);
    if (m.media && view === 'control') showMedia(m.media);
    if (m.shareInfo && view === 'share') fillShare(m.shareInfo);
    if (m.share) sh.set(m.share.on, m.share.on ? 'Ready for files' : 'From your phone');
  });
  ready = true;
  if (early || r.view) show(early || { view: r.view });
})();
