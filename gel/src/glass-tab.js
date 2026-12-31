/* Desktop > Glass: the dock, the bar and their looks. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const OFF = { on: false, dock: true, bar: true, hideTaskbar: true, screens: 'all', size: 52, hide: 'smart', bounce: true, clock: true, look: 'clear', winKey: 'start', mac: false, pointer: false, shortcut: true, pods: true, quiet: false };
  const SWITCHES = { glsMacOn: 'mac', glsPointer: 'pointer', glsDock: 'dock', glsBar: 'bar', glsHide: 'hideTaskbar', glsClock: 'clock', glsBounce: 'bounce', glsPods: 'pods', glsQuiet: 'quiet', glsShortcut: 'shortcut' };

  window.Gel = window.Gel || {};
  // wallpaper(theme): puts that theme's wallpaper and Windows colours on, and says how it went
  window.Gel.glassTab = function ({ api, toast, react, theme, wallpaper }) {
    if (!api.glass || !$('#glsOn')) return null;
    const L = window.Gel.glassLooks, D = window.Gel.desktop, S = window.Gel.scenes;
    let s = OFF, drawn = '';

    async function set(patch) {
      try {
        const r = await api.glass({ action: 'set', patch });
        if (r && r.settings) s = r.settings;
        if (r && r.ok === false) toast(r.message || "That didn't work.", true);
        else if (patch.on === true) { toast('The glass desktop is on. Your dock is at the bottom of the screen.'); react('happy'); } else if (patch.on === false) toast('The glass desktop is off.');
      } catch (err) { toast(`Something went wrong: ${err.message}`, true); }
      render();
    }
    // Each look on its own wallpaper, with a little dock in its colours
    function drawLooks() {
      const now = theme(), key = JSON.stringify(now.colors);
      if (key === drawn) return;
      drawn = key;
      $('#glsLooks').replaceChildren(...L.LOOKS.map(base => {
        const l = L.resolve(base.id, now), b = document.createElement('button'), c = document.createElement('canvas'), dock = document.createElement('span'), name = document.createElement('b'), note = document.createElement('small');
        b.className = 'gls-look'; b.setAttribute('role', 'radio'); b.dataset.glsLook = l.id;
        c.width = 320; c.height = 180;
        try { S.paint(c, l.theme ? D.fromPreset(D.presetOf(l.theme)) : now, { particles: false, amount: 0.5 }); } catch (_) { /* the name still says it */ }
        dock.className = 'gls-mini'; dock.style.background = `#${l.tint}99`;
        for (const own of ['3B82F6', 'F59E0B', '7C3AED', '10B981']) { const i = document.createElement('i'); i.style.background = `#${l.icons ? l.icons[0] : own}`; i.style.color = `#${l.icons ? l.icons[1] : 'FFFFFF'}`; dock.append(i); }
        const pic = document.createElement('span'); pic.className = 'gls-pic'; pic.append(c, dock);
        name.textContent = l.name; note.textContent = l.note; b.append(pic, name, note);
        return b;
      }));
    }
    function render() {
      document.documentElement.classList.toggle('mac', !!(s.on && s.mac));
      drawLooks();
      $('#glsOn').checked = s.on;
      $('#glsBits').classList.toggle('dimmed', !s.on);
      for (const [id, key] of Object.entries(SWITCHES)) $(`#${id}`).checked = !!s[key];
      const size = $('#glsSize');
      if (document.activeElement !== size) size.value = s.size;
      size.style.setProperty('--val', `${(size.value - size.min) / (size.max - size.min) * 100}%`);
      for (const b of document.querySelectorAll('[data-gls-look]')) b.setAttribute('aria-checked', String(b.dataset.glsLook === s.look));
      for (const b of document.querySelectorAll('[data-gls-hide]')) b.setAttribute('aria-checked', String(b.dataset.glsHide === s.hide));
      for (const b of document.querySelectorAll('[data-gls-win]')) b.setAttribute('aria-checked', String(b.dataset.glsWin === s.winKey));
      for (const b of document.querySelectorAll('[data-gls-screens]')) b.setAttribute('aria-checked', String(b.dataset.glsScreens === s.screens));
      $('#glsWallHelp').hidden = !(L.LOOKS.find(l => l.id === s.look) || {}).theme;
    }
    $('#glsOn').addEventListener('change', e => set({ on: e.target.checked }));
    for (const [id, key] of Object.entries(SWITCHES)) $(`#${id}`).addEventListener('change', e => set({ [key]: e.target.checked }));
    $('#glsLooks').addEventListener('click', e => { const b = e.target.closest('[data-gls-look]'); if (b) set({ look: b.dataset.glsLook }); });
    $('#glsHides').addEventListener('click', e => { const b = e.target.closest('[data-gls-hide]'); if (b) set({ hide: b.dataset.glsHide }); });
    $('#glsWins').addEventListener('click', e => { const b = e.target.closest('[data-gls-win]'); if (b) set({ winKey: b.dataset.glsWin }); });
    $('#glsMac').addEventListener('click', async e => {
      e.currentTarget.disabled = true;
      const b = e.currentTarget;
      try { await set({ on: true, dock: true, bar: true, hideTaskbar: true, look: 'clear', hide: 'smart', bounce: true, mac: true, pointer: true, winKey: 'settings' }); await wallpaper(D.fromPreset(D.presetOf('dt-glass-ring'))); } finally { b.disabled = false; }
    });
    $('#glsScreens').addEventListener('click', e => { const b = e.target.closest('[data-gls-screens]'); if (b) set({ screens: b.dataset.glsScreens }); });
    let soon = 0;
    $('#glsSize').addEventListener('input', e => { clearTimeout(soon); const v = Number(e.target.value); e.target.style.setProperty('--val', `${(v - 36) / 40 * 100}%`); soon = setTimeout(() => set({ size: v }), 120); });
    $('.gls-try').addEventListener('click', e => { const b = e.target.closest('[data-gls-try]'); if (b) api.glass({ action: 'try', name: b.dataset.glsTry }).catch(() => {}); });
    $('#glsWall').addEventListener('click', async e => {
      const l = L.LOOKS.find(x => x.id === s.look);
      if (!l || !l.theme) return;
      e.target.disabled = true;
      try { await wallpaper(D.fromPreset(D.presetOf(l.theme))); } finally { e.target.disabled = false; }
    });
    const load = () => api.glass({ action: 'get' }).then(r => { if (r && r.settings) s = r.settings; render(); }).catch(render);
    return { load, update(next) { if (next) { s = next; if ($('#glsLooks').firstChild) render(); } } };
  };
}());
