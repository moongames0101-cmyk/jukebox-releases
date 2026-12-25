// Yui's window on the desktop: plays her, passes on clicks and dragging, and shows what she says.
// Where she is on the screen is up to Gel (desktop/companion.js).
(function () {
  'use strict';
  const api = window.companionApi, { createActor, createPlayer } = window.Gel.yui;
  const canvas = document.getElementById('yui'), bubble = document.getElementById('bubble'), menu = document.getElementById('menu');
  let player = null, scale = 0.4, mouse = null, over = false, paused = false, press = null, held = false, quiet = 0, menuOff = 0, again = false;

  const actor = createActor({ onSay: say, onFly: () => api.fly() });

  // ---------- What she says ----------
  function say(text, seconds) {
    clearTimeout(quiet); bubble.classList.remove('bye'); bubble.textContent = text; bubble.hidden = false;
    bubble.style.animation = 'none'; void bubble.offsetWidth; bubble.style.animation = '';
    placeBubble();
    quiet = setTimeout(() => { bubble.classList.add('bye'); quiet = setTimeout(() => { bubble.hidden = true; }, 180); }, seconds * 1000);
  }
  function placeBubble() {
    if (bubble.hidden || !player) return;
    const f = player.face(), up = window.innerHeight - canvas.offsetHeight, w = bubble.offsetWidth, h = bubble.offsetHeight;
    const x = Math.max(4, Math.min(window.innerWidth - w - 4, f.x - w / 2)), y = Math.max(3, up + f.top - h - 9);
    bubble.style.left = `${Math.round(x)}px`; bubble.style.top = `${Math.round(y)}px`; bubble.style.setProperty('--tip', `${Math.round(Math.max(16, Math.min(w - 16, f.x - x)))}px`);
  }

  // ---------- The mouse ----------
  // Gel says where the pointer is; this says whether that's on her, so every other click goes through
  const inMenu = m => { if (menu.hidden) return false; const r = menu.getBoundingClientRect(); return m.x >= r.left - 4 && m.x <= r.right + 4 && m.y >= r.top - 4 && m.y <= r.bottom + 4; };
  const onHer = m => !!player && player.touches(m.x - canvas.offsetLeft, m.y - canvas.offsetTop);
  function check() {
    const on = held || !!(mouse && mouse.over && (onHer(mouse) || inMenu(mouse)));
    if (on !== over || (on && again)) { over = on; api.over(on); }
    again = false;
    if (!menu.hidden) { if (mouse && inMenu(mouse)) menuOff = 0; else if (!menuOff) menuOff = performance.now(); else if (performance.now() - menuOff > 1800) closeMenu(); }
  }
  api.onMouse(m => {
    // Gel is told again with every word about the mouse, so the two can't get out of step for long
    mouse = m; again = true; check();
    if (!player) return;
    const f = player.face(); actor.mouse(m ? (m.x - f.x) / 260 : null);
  });

  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    closeMenu(); try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* the button is already up */ }
    api.press(true);
    press = { x: e.screenX, y: e.screenY, id: e.pointerId, head: e.offsetY < player.face().y + player.face().r };
  });
  canvas.addEventListener('pointermove', e => {
    // The button came up without this page hearing of it: she's let go of, not dragged around
    if (press && !(e.buttons & 1)) { letGo(); return; }
    if (!press || held || Math.hypot(e.screenX - press.x, e.screenY - press.y) < 7) return;
    held = true; over = true; canvas.classList.add('held'); api.grab(true); actor.grab(); player.nudge();
  });
  const letGo = () => {
    if (!press) return;
    const p = press; press = null; api.press(false);
    if (held) { held = false; canvas.classList.remove('held'); player.swing(0); api.grab(false); return; }
    actor.click(p.head); player.nudge();
  };
  canvas.addEventListener('pointerup', letGo);
  canvas.addEventListener('pointercancel', letGo);
  canvas.addEventListener('lostpointercapture', letGo);
  window.addEventListener('blur', letGo);

  // ---------- Her little menu (right-click) ----------
  function closeMenu() { menu.hidden = true; menuOff = 0; }
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (held) return;
    document.getElementById('mSleep').textContent = actor.name === 'sleep' ? 'Wake up' : 'Take a nap';
    menu.hidden = false; menuOff = 0; clearTimeout(quiet); bubble.hidden = true;
    menu.style.left = `${Math.max(4, Math.min(window.innerWidth - menu.offsetWidth - 4, e.clientX + 6))}px`;
    menu.style.top = `${Math.max(4, Math.min(window.innerHeight - menu.offsetHeight - 4, e.clientY - 20))}px`;
  });
  menu.addEventListener('contextmenu', e => e.preventDefault());
  menu.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    closeMenu(); check();
    if (b.dataset.set) api.menu(b.dataset.set); else act(b.dataset.act);
  });
  function act(what) { if (what === 'sleep' && actor.name === 'sleep') actor.click(false); else actor.do(what); if (player) player.nudge(); }

  // ---------- What Gel tells her ----------
  api.onTell(t => {
    if (!t || typeof t !== 'object') return;
    if (t.settings) actor.settings(t.settings);
    if (typeof t.scale === 'number') {
      scale = t.scale;
      if (!player) { player = createPlayer({ canvas, actor, base: 'frames/', scale, dpr: window.devicePixelRatio, onDraw: () => { placeBubble(); if (mouse) check(); } }); window.gelYui = { actor, player }; if (!paused) player.start(); } else player.size(scale, window.devicePixelRatio);
    }
    if (t.redraw && player) player.size(scale, window.devicePixelRatio);
    if (typeof t.paused === 'boolean') { if (t.paused) { mouse = null; over = false; closeMenu(); } paused = t.paused; if (player) { if (paused) player.stop(); else player.start(); } }
    if (typeof t.away === 'boolean') actor.away(t.away);
    if (typeof t.swing === 'number' && player) player.swing(held ? t.swing : 0);
    if (t.landed) { actor.landed(); if (player) player.swing(0); }
    if (typeof t.act === 'string') act(t.act);
    if (player) player.nudge();
  });
  // Moved to a screen with a different scale: sharp again
  let ratio = window.devicePixelRatio;
  window.addEventListener('resize', () => { if (window.devicePixelRatio !== ratio && player) { ratio = window.devicePixelRatio; player.size(scale, ratio); player.nudge(); } });
}());
