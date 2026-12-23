/* Yui's behaviour: what she does next and how she reacts. No window and no drawing, so it can be
   tested and used anywhere (the desktop, and the preview in Gel).
   Her pictures are one smooth stretch of film: standing, kneeling down, smiling, waving, a wink.
   She only ever moves along it, forwards or backwards, so one thing always flows into the next. */
(function (root) {
  'use strict';
  const LAST = 145;
  // Where things are on the film
  const SPOTS = { stand: [1, 7], wings: [22, 30], kneel: [49, 54], shut: [60, 70], blink: 73, sit: 79, idle: [79, 91], wave: [104, 128], wink: 145 };
  const LINES = {
    hello: ["Hi! I'm Yui. I'll keep you company.", 'There you are!', 'Hey you. Ready for today?', 'Hello hello!'],
    back: ["You're back! I missed you.", 'Welcome back!', 'There you are. I had the best nap.', 'Yay, you came back!'],
    pat: ['Hehe, that tickles.', 'More head pats, please.', "That's nice...", 'Careful with the horns!'],
    poke: ['Eek! Hi!', "Yes? I'm here!", 'Hey, you surprised me!', 'Did you need me?'],
    tease: ["I'm not a button, you know.", 'You really like clicking me, huh?', 'Somebody wants attention.', 'Okay, okay! You win.'],
    compliment: ["S-stop, you're making me blush!", 'You really think so?', 'You always say the sweetest things.', "Hehe... you're not so bad yourself."],
    held: ['Whee!', 'Where are we going?', "I can fly, you know!", "Don't drop me!"],
    sleepy: ['So sleepy...', 'Just a tiny nap...', 'Wake me if you need me.'],
    awake: ['Mm... five more minutes...', "I'm awake, I'm awake!", 'Good morning... is it morning?'],
    happy: ['Yay!', "You're the best!", 'This is fun!'],
    chat: ["You're doing great today.", "Don't forget to drink some water.", "I'll be right here if you need me.", 'What are you working on?', 'Stretch with me for a second?', 'I like it here.', 'Good music today?'],
    night: ["It's getting late. Don't stay up too long.", "I'll go to bed when you do.", 'The stars are out by now.'],
  };
  // What she does by herself now and then, and how often against each other
  const SURPRISES = [['smile', 3], ['wave', 2], ['wink', 3], ['stand', 2], ['wings', 2], ['happy', 1.5]];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function createActor({ random = Math.random, hour = () => new Date().getHours(), onSay = () => {}, onFly = () => {} } = {}) {
    const set = { random: true, walk: true, talk: true, speed: 1 };
    const S = { at: 84, name: 'idle', moves: [], t: 0, clock: 0, met: false, next: null, last: '', saidAt: 0, clicks: [], away: false, why: '', flying: false, hop: 0, hops: 0, squash: 0, wob: 0, lean: 0, leanTo: 0, spark: 0 };
    let bits = [];
    const between = (a, b) => a + (b - a) * random();
    const pick = list => list[Math.min(list.length - 1, Math.floor(random() * list.length))];
    const weighted = list => { let r = random() * list.reduce((s, x) => s + x[1], 0); for (const [n, w] of list) { r -= w; if (r <= 0) return n; } return list[list.length - 1][0]; };

    const lastLine = {};
    function say(kind, chance = 1) {
      if (!set.talk || random() > chance) return;
      const list = LINES[kind]; let line = pick(list); if (line === lastLine[kind]) line = list[(list.indexOf(line) + 1) % list.length];
      lastLine[kind] = line; S.saidAt = S.clock; onSay(line, 2.2 + line.length * 0.055);
    }

    // The steps an animation is made of: go to a frame, stay between two for a while, hold still, do something
    const to = (frame, fps = 24) => ({ to: frame, fps });
    const stay = (range, secs, fps = 9) => ({ range, secs, fps, dir: 1 });
    const hold = secs => ({ secs });
    const now = fn => ({ fn });
    const SIT = 84;
    const hearts = n => now(() => { for (let i = 0; i < n; i++) heartBit(); });
    const PLAY = {
      idle: () => {
        const m = [];
        if (random() < 0.24) m.push(to(52, 22), stay(SPOTS.kneel, between(3, 6), 6), to(SIT, 22));
        else { m.push(to(SIT, 24), stay(SPOTS.idle, between(2.5, 5.5))); }
        m.push(to(SPOTS.blink, 36), to(80, 30), stay(SPOTS.idle, between(1.5, 4)));
        return m;
      },
      smile: () => [to(65), hearts(1), stay(SPOTS.shut, between(1.4, 2.6), 8), to(SIT)],
      wave: () => [to(112, 26), stay(SPOTS.wave, 2.4, 30), to(SIT, 34)],
      wink: () => [to(140, 34), to(SPOTS.wink, 20), hearts(2), hold(0.75), to(SIT, 40)],
      stand: () => [to(4, 34), stay(SPOTS.stand, between(8, 18), 6), to(50, 26), to(SIT, 22)],
      wings: () => [to(26, 34), stay(SPOTS.wings, 1.6, 18), to(50, 26), to(SIT, 22)],
      happy: () => [to(66, 40), now(() => { S.hops = 3; }), hearts(2), stay(SPOTS.shut, 0.5, 14), hearts(2), stay(SPOTS.shut, 0.5, 14), hearts(2), stay(SPOTS.shut, 0.7, 12), to(SIT)],
      pat: () => [now(() => { S.wob = 2.2; }), to(66, 44), hearts(1), stay(SPOTS.shut, 1.1, 10), hearts(1), stay(SPOTS.shut, 0.9, 10), to(SIT)],
      poke: () => [now(() => { S.hops = 1; }), hearts(1), to(SPOTS.blink, 40), to(88, 30), stay(SPOTS.idle, 1.2, 14), to(SIT)],
      tease: () => [to(140, 40), to(SPOTS.wink, 20), hold(0.9), to(SIT, 40)],
      shy: () => [to(66, 40), hearts(2), stay(SPOTS.shut, 1.8, 9), hearts(1), to(52, 20), stay(SPOTS.kneel, 1.4, 6), to(SIT, 20)],
      sleep: () => [to(65, 11), stay(SPOTS.shut, S.why === 'nap' ? between(30, 60) : Infinity, 3)],
      wake: () => [to(SIT, 15), stay(SPOTS.idle, 0.6)],
      held: () => [to(26, 72), stay(SPOTS.wings, Infinity, 15)],
      fly: () => [to(26, 44), now(() => { S.flying = true; onFly(); }), stay(SPOTS.wings, Infinity, 20)],
      land: () => [to(50, 34), to(SIT, 26)],
    };
    function play(name) {
      S.last = S.name; S.name = name; S.t = 0; S.spark = 0; S.flying = false;
      S.moves = PLAY[name]();
    }

    function decide() {
      if (S.next) { const n = S.next; S.next = null; return n(); }
      if (S.name === 'sleep') { say('awake', 0.4); return play('wake'); }
      if (S.away) { S.why = 'away'; say('sleepy', 0.5); return play('sleep'); }
      const h = hour(), night = h >= 23 || h < 6;
      if (S.clock - S.saidAt > between(120, 460) && set.random) say(night && random() < 0.6 ? 'night' : 'chat');
      if (set.random && S.name === 'idle' && random() < 0.4) {
        if (random() < (night ? 0.2 : 0.05)) { S.why = 'nap'; say('sleepy', 0.7); return play('sleep'); }
        if (set.walk && random() < 0.17) return play('fly');
        const name = weighted(SURPRISES.filter(([n]) => n !== S.last));
        if (name === 'happy') say('happy', 0.35);
        return play(name);
      }
      return play('idle');
    }

    // Moves the playhead on by dt; what's left of dt goes to the next step
    function advance(dt) {
      for (let guard = 0; dt > 1e-6 && guard < 20; guard++) {
        const m = S.moves[0];
        if (!m) { decide(); continue; }
        if (m.fn) { S.moves.shift(); m.fn(); continue; }
        if (m.to !== undefined) {
          const far = m.to - S.at, need = Math.abs(far) / m.fps;
          if (need <= dt) { S.at = m.to; dt -= need; S.moves.shift(); } else { S.at += Math.sign(far) * m.fps * dt; dt = 0; }
          continue;
        }
        const step = Math.min(dt, m.secs);
        if (m.range) {
          const [a, b] = m.range;
          if (S.at < a) { S.at = Math.min(a, S.at + 30 * step); m.dir = 1; } else if (S.at > b) { S.at = Math.max(b, S.at - 30 * step); m.dir = -1; } else {
            S.at += m.dir * m.fps * step;
            if (S.at > b) { S.at = 2 * b - S.at; m.dir = -1; } else if (S.at < a) { S.at = 2 * a - S.at; m.dir = 1; }
            S.at = clamp(S.at, a, b);
          }
        }
        m.secs -= step; dt -= step;
        if (m.secs <= 1e-6) S.moves.shift();
      }
    }

    // ---------- Hearts and Zs (in the picture's own units, from the middle of her face) ----------
    function heartBit() {
      const side = random() < 0.5 ? -1 : 1;
      bits.push({ kind: 'heart', x: side * between(70, 150), y: between(-60, 60), vx: side * between(8, 40), vy: -between(80, 140), t: 0, life: between(1.2, 1.9), size: between(12, 21), spin: between(-0.35, 0.35), pale: random() < 0.4 });
      if (bits.length > 30) bits = bits.slice(-30);
    }
    function particles(dt) {
      if (S.name === 'sleep' && S.t > 3) { S.spark += dt * 0.42; if (S.spark >= 1) { S.spark = 0; bits.push({ kind: 'z', x: 105, y: -70, vx: 20, vy: -38, t: 0, life: 3.4, size: between(26, 40), spin: between(-0.2, 0.2) }); } }
      for (const b of bits) { b.t += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy *= Math.exp(-dt * 0.5); }
      if (bits.length) bits = bits.filter(b => b.t < b.life);
    }

    const api = {
      get frame() { return clamp(Math.round(S.at), 1, LAST); }, get name() { return S.name; }, get flying() { return S.flying; }, get bits() { return bits; },
      // How she's moved on top of the picture: hop (units up), squash (0..1), lean (towards the mouse, -1..1)
      get hop() { return S.hop; }, get squash() { return S.squash; }, get lean() { return S.lean + (S.wob > 0 ? Math.sin(S.clock * 7) * 0.5 * Math.min(1, S.wob) : 0); },
      // Moving by more than the film alone: worth 60 pictures a second
      get lively() { return S.hop > 0 || S.squash > 0.004 || S.wob > 0 || bits.some(b => b.kind === 'heart') || Math.abs(S.lean - S.leanTo) > 0.02; },
      // How often it's worth looking at her again, times a second
      get fps() { const m = S.moves[0]; if (api.lively || (m && (m.to !== undefined || (m.range && m.fps > 12)))) return 60; return S.name === 'sleep' && !bits.length ? 10 : 20; },
      // The frames she'll need next, so they're ready in time
      ahead(n = 8) {
        const out = []; let at = S.at;
        const add = f => { f = clamp(Math.round(f), 1, LAST); if (!out.includes(f)) out.push(f); };
        for (const m of S.moves) {
          if (out.length >= n) break;
          if (m.to !== undefined) { const d = Math.sign(m.to - at); for (let f = at; out.length < n && (m.to - f) * d >= 0 && d; f += d) add(f); at = m.to; } else if (m.range) { const [a, b] = m.range; for (let f = a; f <= b; f++) add(f); at = clamp(at, a, b); }
        }
        return out;
      },
      settings(s) {
        for (const k of ['random', 'walk', 'talk']) if (typeof s[k] === 'boolean') set[k] = s[k];
        if (Number.isFinite(s.speed)) set.speed = clamp(s.speed, 0.4, 2);
      },
      // The mouse, -1 (left) to 1 (right) of her; null when it's nowhere near
      mouse(k) { S.leanTo = k === null || S.name === 'sleep' ? 0 : clamp(k, -1, 1); },
      away(on) {
        const was = S.away; S.away = !!on;
        if (S.away && !was && S.name === 'idle') S.moves = S.moves.slice(0, 1);
        if (!S.away && was && S.name === 'sleep' && S.why === 'away') { S.next = () => { say('back'); play('wave'); }; play('wake'); }
      },
      do(what) {
        if (S.name === 'held' || S.flying) return;
        S.met = true; S.next = null;
        if (what === 'compliment') { say('compliment'); return play('shy'); }
        if (what === 'sleep') { if (S.name === 'sleep') return; S.why = 'asked'; say('sleepy', 0.5); return play('sleep'); }
        if (what === 'happy') say('happy', 0.5);
        if (PLAY[what]) play(what);
      },
      click(onHead) {
        if (S.name === 'held' || S.name === 'fly' || S.name === 'land') return;
        S.met = true;
        if (S.name === 'sleep') { say('awake', 0.8); S.next = () => play('wings'); return play('wake'); }
        if (S.name === 'tease' && S.t < 1.8) return;
        S.clicks = S.clicks.filter(t => S.clock - t < 5); S.clicks.push(S.clock); S.next = null;
        if (S.clicks.length >= 5) { S.clicks = []; say('tease'); return play('tease'); }
        if (onHead) { if (S.name === 'pat' && S.t < 1.4) { S.wob = 2.2; return; } say('pat', 0.5); return play('pat'); }
        say('poke', 0.45); play('poke');
      },
      grab() { S.met = true; S.next = null; say('held', 0.4); play('held'); },
      landed() { if (S.name !== 'held' && S.name !== 'fly') return; S.squash = 1; play('land'); },
      step(real) {
        const dt = clamp(real, 0, 0.1) * set.speed;
        if (!S.met) { S.met = true; say('hello'); play('wave'); }
        S.clock += dt; S.t += dt;
        advance(dt); particles(dt);
        if (S.hops > 0) { S.hopT = (S.hopT || 0) + dt / 0.42; if (S.hopT >= 1) { S.hopT = 0; S.hops--; S.squash = Math.max(S.squash, 0.55); } S.hop = S.hops > 0 ? 46 * 4 * S.hopT * (1 - S.hopT) : 0; } else S.hop = 0;
        S.squash *= Math.exp(-dt * 9); if (S.squash < 0.003) S.squash = 0;
        S.wob = Math.max(0, S.wob - dt);
        S.lean += (S.leanTo - S.lean) * (1 - Math.exp(-dt * 5));
      },
    };
    return api;
  }

  const out = { createActor, LINES, SPOTS, LAST };
  (root.Gel = root.Gel || {}).yui = Object.assign(root.Gel.yui || {}, out);
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
})(typeof self !== 'undefined' ? self : globalThis);
