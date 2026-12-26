/* Desktop > Yui: her settings, and a preview where you can try what she does. Her pictures and
   code (src/companion) are only loaded once you open the tab, and she only moves while it's open. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const OFF = { on: false, screen: 'main', size: 300, speed: 1, random: true, walk: true, talk: true, through: false };
  const SWITCHES = { yuiRandom: 'random', yuiWalk: 'walk', yuiTalk: 'talk', yuiThrough: 'through' };

  window.Gel = window.Gel || {};
  window.Gel.yuiTab = function ({ api, toast, react, escapeHtml, screenName }) {
    const pane = document.querySelector('[data-pane="dt-yui"]');
    if (!pane || !api.companion) return null;
    let s = OFF, displays = [], show = null, loading = null;

    async function set(patch) {
      try {
        const r = await api.companion({ action: 'set', patch });
        if (r && r.settings) s = r.settings;
        if (r && r.ok === false) toast(r.message || "That didn't work.", true);
        else if (patch.on === true) { toast('Yui is on your desktop.'); react('happy'); } else if (patch.on === false) toast('Yui is off.');
      } catch (err) { toast(`Something went wrong: ${err.message}`, true); }
      render();
    }
    const fill = r => r.style.setProperty('--val', `${(r.value - r.min) / (r.max - r.min) * 100}%`);
    function render() {
      $('#yuiOn').checked = s.on;
      $('#yuiBits').classList.toggle('dimmed', !s.on);
      if (document.activeElement !== $('#yuiSize')) $('#yuiSize').value = s.size;
      if (document.activeElement !== $('#yuiSpeed')) $('#yuiSpeed').value = s.speed;
      for (const r of [$('#yuiSize'), $('#yuiSpeed')]) fill(r);
      for (const [id, key] of Object.entries(SWITCHES)) $(`#${id}`).checked = !!s[key];
      const known = s.screen === 'main' || displays.some(d => d.id === s.screen);
      $('#yuiScreens').innerHTML = [`<button role="radio" data-yui-screen="main" aria-checked="${s.screen === 'main' || !known}">Main screen</button>`]
        .concat(displays.map((d, i) => `<button role="radio" data-yui-screen="${escapeHtml(d.id)}" aria-checked="${s.screen === d.id}">${i + 1}. ${escapeHtml(screenName(d, i))}<small>${d.primary ? 'Main screen' : `${d.width}×${d.height}`}</small></button>`)).join('');
      if (show) show.actor.settings({ speed: s.speed });
    }

    // ---------- The preview ----------
    const script = src => new Promise((done, bad) => { const e = document.createElement('script'); e.src = src; e.onload = done; e.onerror = () => bad(new Error(`${src} is missing`)); document.head.append(e); });
    function load() {
      if (!loading) {
        loading = (async () => {
          for (const f of ['frames', 'actor', 'player']) await script(`companion/${f}.js`);
          const Y = window.Gel.yui, canvas = $('#yuiPreview');
          const actor = Y.createActor({ onFly: () => setTimeout(() => actor.landed(), 900) });
          actor.settings({ random: false, walk: false, talk: false, speed: s.speed });
          const player = Y.createPlayer({ canvas, actor, base: 'companion/frames/', scale: ($('#yuiStage').clientHeight - 14) / Y.VIEW.h, dpr: window.devicePixelRatio });
          show = { actor, player };
        })();
        loading.catch(() => { loading = null; });
      }
      return loading;
    }
    async function check() {
      const open = !pane.hidden && document.visibilityState === 'visible';
      if (!open) { if (show) show.player.stop(); return; }
      try { await load(); } catch (_) { return; }
      if (!pane.hidden) show.player.start();
    }
    new MutationObserver(check).observe(pane, { attributes: true, attributeFilter: ['hidden'] });
    document.addEventListener('visibilitychange', check);
    const canvas = $('#yuiPreview');
    window.addEventListener('gel:rest', e => { if (show) { if (e.detail) show.player.stop(); else if (!pane.hidden) show.player.start(); } });
    canvas.addEventListener('click', e => { if (!show || !show.player.touches(e.offsetX, e.offsetY)) return; const f = show.player.face(); show.actor.click(e.offsetY < f.y + f.r); show.player.nudge(); });
    $('#yuiStage').addEventListener('mousemove', e => { if (!show) return; const r = canvas.getBoundingClientRect(); show.actor.mouse((e.clientX - r.left - show.player.face().x) / 180); });
    $('#yuiStage').addEventListener('mouseleave', () => { if (show) show.actor.mouse(null); });
    $('#yuiActs').addEventListener('click', async e => {
      const b = e.target.closest('[data-yui-act]'); if (!b) return;
      const act = b.dataset.yuiAct;
      if (show) { show.actor.do(act); show.player.nudge(); }
      if (s.on) api.companion({ action: 'act', act }).catch(() => {});
    });

    // ---------- Settings ----------
    $('#yuiOn').addEventListener('change', e => set({ on: e.target.checked }));
    $('#yuiScreens').addEventListener('click', e => { const b = e.target.closest('[data-yui-screen]'); if (b) set({ screen: b.dataset.yuiScreen }); });
    let soon = 0;
    const slide = (id, key) => $(id).addEventListener('input', e => { clearTimeout(soon); fill(e.target); const v = Number(e.target.value); soon = setTimeout(() => set({ [key]: v }), 120); });
    slide('#yuiSize', 'size'); slide('#yuiSpeed', 'speed');
    for (const [id, key] of Object.entries(SWITCHES)) $(`#${id}`).addEventListener('change', e => set({ [key]: e.target.checked }));

    api.companion({ action: 'get' }).then(r => { if (r && r.settings) s = r.settings; render(); }).catch(render);
    return { update(next) { if (next) { s = next; render(); } }, screens(list) { displays = list || []; render(); }, check };
  };
}());
