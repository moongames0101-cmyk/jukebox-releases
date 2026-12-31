/* The settings menu the Windows key opens, laid out like the one on a Mac: pages down the side, the
   things you change most right there, and Windows' own page a click away for the rest. Also the
   little menu at the left end of the bar. */
G.settingsMenu = function ({ text, slider, put, part, search, settle }) {
  const { api, $, el, state, icon, range, gently } = G;
  const pages = $('#pages'), page = $('#page'), sq = $('#sq'), found = $('#sresults'), me = $('#me');
  let at = 'look', turn = 0, pc = null;

  // ---------- Pieces ----------
  const group = (...kids) => { const g = el('div', 'group'); g.append(...kids); return g; };
  const row = (name, note, ...end) => { const r = el('div', 'srow'); r.append(text(name, note || null), ...end); return r; };
  function link(name, note, go) { const b = el('button', 'srow'); b.append(text(name, note || null), icon('chevron')); b.addEventListener('click', go); return b; }
  const windows = (name, to, note) => link(name, note, () => api.act('page', to));
  function toggle(name, note, on, change) {
    const b = el('button', 'tog'); b.setAttribute('role', 'switch'); b.setAttribute('aria-label', name); b.append(el('i'));
    b.set = v => b.setAttribute('aria-checked', String(!!v)); b.set(on);
    b.addEventListener('click', async () => { const v = b.getAttribute('aria-checked') !== 'true'; b.set(v); if (await change(v, b) === false) b.set(!v); });
    const r = row(name, note, b); r.tog = b; r.note = t => { const s = r.querySelector('small'); if (s) s.textContent = t; }; return r;
  }
  function choose(name, list, now, pick) {
    const s = el('div', 'seg'), thumb = el('i', 'thumb'); s.setAttribute('role', 'radiogroup');
    const slideTo = () => { const b = s.querySelector('[aria-checked=true]'); if (b) { thumb.style.width = `${b.offsetWidth}px`; thumb.style.transform = `translateX(${b.offsetLeft}px)`; } }; s.setAttribute('aria-label', name);
    for (const [id, label] of list) { const b = el('button', '', label); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(id === now)); b.addEventListener('click', () => { for (const x of s.querySelectorAll('button')) x.setAttribute('aria-checked', String(x === b)); slideTo(); pick(id); }); s.append(b); }
    s.append(thumb); requestAnimationFrame(() => { slideTo(); requestAnimationFrame(() => s.classList.add('ready')); });
    return s;
  }
  function slide(name, low, high, change, min = 0, max = 100) {
    const i = slider(name, max), r = el('div', 'slide'); i.min = min; range(i);
    r.append(icon(low), i, icon(high)); i.addEventListener('input', () => change(Number(i.value)));
    const b = el('div', 'srow tall'); b.append(el('b', '', name), r); b.input = i; return b;
  }
  const change = patch => api.act('change', patch);
  const ok = r => !!(r && r.ok);

  // ---------- Pages ----------
  const PAGES = [
    ['wifi', 'Wi-Fi', 'wifi', '#1f7bff', () => [group(windows('Networks around you', 'network-wifi'), windows('Connection and status', 'network-status', 'Ethernet, VPN and your address'))]],
    ['bluetooth', 'Bluetooth', 'bluetooth', '#1f7bff', live => {
      const t = toggle('Bluetooth', 'Looking\u2026', false, async v => { const r = await api.act('bluetooth', v); if (ok(r)) say(r); return ok(r) && r.there; });
      const say = v => { t.tog.set(v && v.there && v.on); t.tog.disabled = !(v && v.there); t.note(v && v.there ? (v.on ? 'On' : 'Off') : 'Not on this PC'); };
      live('bluetooth', say);
      return [group(t), group(windows('Pair and manage devices', 'bluetooth'))];
    }],
    ['sound', 'Sound', 'sound', '#ff3b6b', live => {
      const v = slide('Volume', 'quietSound', 'sound', gently(x => api.volume({ level: x / 100, mute: false })));
      live('volume', x => { if (x && x.level != null) put(v.input, Math.round(x.level * 100)); });
      return [group(v), group(link('Speakers and app volumes', null, () => api.act('sound')), windows('Windows sound settings', 'sound'))];
    }],
    ['quiet', 'Focus', 'moon', '#6157e8', live => {
      const t = toggle('Do Not Disturb', 'Nothing pops up on the island', false, async () => { const r = await api.act('quiet'); if (r && r.ok) t.tog.set(r.on); return ok(r); });
      live('quiet', v => t.tog.set(v && v.on));
      return [group(t), group(windows('Notifications from apps', 'notifications'))];
    }],
    null,
    ['look', 'Appearance', 'mode', '#2b2f3a', live => {
      const box = el('div', 'modes');
      const paint = dark => { for (const b of box.children) b.setAttribute('aria-checked', String((b.dataset.mode === 'dark') === !!dark)); };
      for (const [id, name] of [['light', 'Light'], ['dark', 'Dark']]) { const b = el('button', `mode ${id}`); b.dataset.mode = id; b.setAttribute('role', 'radio'); const p = el('span', 'mini'); p.append(el('i'), el('i'), el('i')); b.append(p, el('b', '', name)); b.addEventListener('click', async () => { paint(id === 'dark'); if (!ok(await api.act('mode', id === 'dark'))) paint(id !== 'dark'); }); box.append(b); }
      box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', 'Light or dark');
      live('dark', v => paint(v && v.on));
      const looks = el('div', 'swatches'); looks.setAttribute('role', 'radiogroup'); looks.setAttribute('aria-label', 'Glass');
      for (const base of Gel.glassLooks.LOOKS) { const l = Gel.glassLooks.resolve(base.id, state.theme), b = el('button'); b.title = l.name; b.setAttribute('aria-label', l.name); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(base.id === state.settings.look)); b.style.setProperty('--a', `#${l.tint}`); b.style.setProperty('--b', `#${l.accent}`); b.addEventListener('click', () => { for (const x of looks.children) x.setAttribute('aria-checked', String(x === b)); change({ look: base.id }); }); looks.append(b); }
      return [group(box), group(row('Glass', 'The dock, the bar and these menus', looks)), group(windows('Wallpaper', 'personalization-background'), windows('Windows colours', 'colors'))];
    }],
    ['dock', 'Desktop and Dock', 'dock', '#2b2f3a', () => {
      const s = state.settings, size = slide('Size', 'apps', 'apps', gently(v => change({ size: v }), 160), 36, 76);
      put(size.input, s.size || 52);
      return [group(size, row('When a window is over it', null, choose('When a window is over the dock', [['smart', 'Slide away'], ['never', 'Stay'], ['always', 'Hide']], s.hide, v => change({ hide: v })))),
        group(toggle('Bounce when apps open', null, s.bounce, v => change({ bounce: v }).then(ok)), toggle('Time on the dock', null, s.clock, v => change({ clock: v }).then(ok))), group(link('More dock settings in Gel', null, () => api.act('edit')))];
    }],
    ['display', 'Displays', 'sun', '#1f7bff', live => {
      const b = slide('Brightness', 'sun', 'sun', gently(v => api.act('brightness', v), 180)), g = group(b);
      b.input.disabled = true;
      live('brightness', v => { const there = !!(v && v.there); b.input.disabled = !there; b.classList.toggle('off', !there); if (there) put(b.input, v.level); else b.firstChild.textContent = "Brightness (this screen doesn't let Windows change it)"; });
      return [g, group(windows('Resolution, scale and night light', 'display'))];
    }],
    ['keyboard', 'Keyboard', 'keyboard', '#8a8f9c', () => [group(row('The Windows key opens', 'By itself; shortcuts with it still work', choose('The Windows key opens', [['settings', 'This'], ['search', 'Search'], ['launch', 'Apps'], ['start', 'Start']], state.settings.winKey, v => change({ winKey: v })))), group(windows('Languages and keyboards', 'regionlanguage'), windows('Mouse', 'mousetouchpad'))]],
    null,
    ['general', 'General', 'settings', '#8a8f9c', () => {
      const facts = group(), p = pc || {};
      for (const [k, v] of [['Name', p.name], ['Windows', p.windows && `${p.windows} (${p.build})`], ['Processor', p.chip], ['Memory', p.memory && `${p.memory} GB`]]) if (v) facts.append(row(k, null, el('span', 'fact', v)));
      return [facts, group(windows('Windows Update', 'windowsupdate'), windows('Storage', 'storagesense'), windows('Date and time', 'dateandtime'), windows('About your PC', 'about'))];
    }],
    ['apps', 'Apps', 'apps', '#1f7bff', () => [group(windows('Installed apps', 'appsfeatures'), windows('Default apps', 'defaultapps'), windows('Apps that start with Windows', 'startupapps'), windows('Game Mode', 'gaming-gamemode'))]],
    ['power', 'Power', 'battery', '#30b158', () => [group(windows('Sleep and battery', 'powersleep')), group(link('Lock', null, () => api.act('power', 'lock')), link('Sleep', null, () => api.act('power', 'sleep')))]],
    ['account', 'Account', 'person', '#6157e8', () => [group(windows('Your account', 'yourinfo'), windows('Lock screen', 'lockscreen'))]],
  ];
  for (const p of PAGES) {
    if (!p) { pages.append(el('span', 'gap')); continue; }
    const b = el('button', 'pg'), i = el('span', 'chip'); i.style.background = p[3]; i.append(icon(p[2]));
    b.dataset.page = p[0]; b.setAttribute('role', 'tab'); b.append(i, el('span', '', p[1])); b.addEventListener('click', () => go(p[0])); pages.append(b);
  }
  function go(id) {
    const p = PAGES.find(x => x && x[0] === id) || PAGES[0], mine = ++turn;
    at = p[0];
    for (const b of pages.querySelectorAll('.pg')) b.setAttribute('aria-selected', String(b.dataset.page === at));
    if (sq.value) { sq.value = ''; search(); }
    looking(false);
    const live = (name, fn) => part(name).then(v => { if (mine === turn) fn(v); });
    page.replaceChildren(el('h2', '', p[1]), ...p[4](live));
    page.scrollTop = 0; page.classList.remove('turn'); void page.offsetWidth; page.classList.add('turn'); settle();
  }
  function looking(on) { page.hidden = on; found.hidden = !on; }
  sq.addEventListener('input', () => { looking(!!sq.value.trim()); search(); settle(); });
  // Up and down move through the pages while nothing is typed
  sq.addEventListener('keydown', e => {
    if (sq.value.trim() || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const list = PAGES.filter(Boolean), n = list.findIndex(p => p[0] === at) + (e.key === 'ArrowDown' ? 1 : -1);
    if (list[n]) { go(list[n][0]); pages.querySelector('[aria-selected=true]').scrollIntoView({ block: 'nearest' }); }
  });
  function showMe() { const n = (pc && (pc.user || pc.name)) || 'This PC', f = el('span', 'face', n.trim().slice(0, 1).toUpperCase()); me.replaceChildren(f, text(n, pc ? pc.name : '')); }
  showMe();

  for (const b of document.querySelectorAll('[data-light]')) b.addEventListener('click', () => (b.dataset.light === 'more' ? api.act('page', 'about') : api.act('close')));

  // ---------- The menus on the bar ----------
  // Apps don't tell anyone what's in their menus, so these are the shortcuts nearly every app knows,
  // sent to the window in front
  const S = 'Ctrl+', MENUS = {
    app: [['Hide', 'minimize'], ['Full screen', 'full', 'F11'], null, ['Close window', 'close', 'Alt+F4']],
    file: [['New', 'new', `${S}N`], ['New tab', 'tab', `${S}T`], ['Open\u2026', 'open', `${S}O`], null, ['Save', 'save', `${S}S`], ['Print\u2026', 'print', `${S}P`], null, ['Close window', 'close', 'Alt+F4']],
    edit: [['Undo', 'undo', `${S}Z`], ['Redo', 'redo', `${S}Y`], null, ['Cut', 'cut', `${S}X`], ['Copy', 'copy', `${S}C`], ['Paste', 'paste', `${S}V`], ['Select all', 'all', `${S}A`], null, ['Find\u2026', 'find', `${S}F`]],
    view: [['Zoom in', 'bigger', `${S}+`], ['Zoom out', 'smaller', `${S}\u2212`], ['Actual size', 'actual', `${S}0`], null, ['Reload', 'reload', `${S}R`], ['Full screen', 'full', 'F11']],
    window: [['Minimise', 'minimize'], ['Zoom', 'zoom'], null, ['Left half', 'left', 'Win+\u2190'], ['Right half', 'right', 'Win+\u2192'], null, ['All windows', '@taskview'], ['Show desktop', '@desktop']],
  };
  // The one you choose blinks once before the menu goes
  const chosen = (b, fn) => { if (b.classList.contains('blink')) return; b.classList.add('blink'); setTimeout(() => { b.classList.remove('blink'); fn(); }, 130); };
  function menu(what) {
    if (MENUS[what]) {
      $('#menuBody').replaceChildren(...MENUS[what].map(i => {
        if (!i) return el('hr');
        const b = el('button', 'mi'); b.setAttribute('role', 'menuitem'); b.append(el('span', '', i[0]), el('kbd', '', i[2] || ''));
        b.addEventListener('click', () => chosen(b, () => (i[1][0] === '@' ? api.act(i[1].slice(1)) : api.act('shortcut', i[1])))); return b;
      }));
      settle(); return;
    }
    const body = $('#menuBody'), line = () => el('hr');
    const e = (name, go) => { const b = el('button', 'mi', name); b.setAttribute('role', 'menuitem'); b.addEventListener('click', () => chosen(b, go)); return b; };
    // Asked once more: these close everything you have open
    const sure = (name, verb, action) => e(`${name}\u2026`, () => {
      const y = el('button', 'yes', verb), n = el('button', '', 'Cancel'), keys = el('div', 'keys'); keys.append(n, y);
      y.addEventListener('click', () => api.act('power', action)); n.addEventListener('click', () => menu());
      const box = el('div', 'ask'); box.append(el('b', '', `${name} now?`), el('p', 'quietly', 'Save anything you have open first.'), keys); body.replaceChildren(box); n.focus(); settle();
    });
    body.replaceChildren(e('About this PC', () => { at = 'general'; api.act('settings'); }), line(), e('Settings\u2026', () => api.act('settings')), e('Microsoft Store\u2026', () => api.act('store')), e('Open Gel', () => api.act('gel')), line(),
      e('Task Manager\u2026', () => api.act('tasks')), line(), e('Sleep', () => api.act('power', 'sleep')), sure('Restart', 'Restart', 'restart'), sure('Shut down', 'Shut down', 'shutdown'), line(), e('Lock screen', () => api.act('power', 'lock')), sure('Sign out', 'Sign out', 'signout'));
    settle();
  }
  $('#menu').addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...$('#menu').querySelectorAll('button')], n = list.indexOf(document.activeElement);
    list[(n + (e.key === 'ArrowDown' ? 1 : list.length - (n < 0 ? 0 : 1))) % list.length].focus();
  });

  return {
    menu,
    open() {
      sq.value = ''; found.replaceChildren(); go(at); sq.focus();
      part('pc').then(v => { if (!v) return; const first = !pc; pc = v; showMe(); if (first && at === 'general') go(at); });
    },
    // The glass changed colour somewhere: the page's own controls already show it
    changed() {},
  };
};
