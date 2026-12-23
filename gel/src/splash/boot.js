/* Starts the rest of Gel, in order, once the loading screen's brush is on the screen. Until its
   first frame is showing the page has to stay free, or the painting would only appear once Gel had
   finished loading. It never waits long: half a second at most. */
(function () {
  'use strict';
  const later = [...document.querySelectorAll('script[type="text/gel"]')];
  const ready = (window.Gel && window.Gel.painting && window.Gel.painting.ready) || (() => {});
  const go = () => {
    let left = later.length;
    const one = () => { if (!--left) ready(); };
    for (const tag of later) {
      const s = document.createElement('script');
      s.src = tag.getAttribute('src');
      s.async = false; // in the order they're written
      s.onload = s.onerror = one;
      tag.replaceWith(s);
    }
  };
  const first = window.Gel && window.Gel.painting ? window.Gel.painting.first : Promise.resolve();
  Promise.race([first, new Promise(r => setTimeout(r, 500))]).then(go, go);
})();
