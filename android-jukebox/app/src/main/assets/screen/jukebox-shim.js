/*
 * The jukebox screen was written for the PC app, where it talks to the PC side through
 * window.jukeboxElectron. On Android the same screen runs in the app's WebView, and this adapter
 * gives it the same window.jukeboxElectron, talking to the app's Java side (com.vybe.jukebox.core.Jukebox)
 * through a small server on the tablet itself:
 *   - calls:    POST {base}/ipc/<name>?k=<key>, the arguments as a JSON array; the answer is {"r": …}
 *   - messages: an EventSource on {base}/ipc/events?k=<key> (a phone request, an update, …)
 * The app hands over {base, key} through window.VybeJukebox.endpoint().
 *
 * It also sizes the screen to the tablet (the PC app does this with its zoom), and draws the QR codes.
 */
(function () {
  'use strict';
  var app = window.VybeJukebox;
  if (!app || window.jukeboxElectron) return;
  var endpoint = JSON.parse(app.endpoint());
  var base = endpoint.base;
  var key = encodeURIComponent(endpoint.key);

  // ── Sizing: the jukebox is designed at 1920 wide and needs about 860 high; fit both, like the PC app
  var DESIGN_WIDTH = 1920;
  var MIN_DESIGN_HEIGHT = 860;
  var scale = clampScale(app.screenScale ? Number(app.screenScale()) : 1);
  var firstSize = { w: window.innerWidth, h: window.innerHeight };
  function clampScale(v) { return v >= 0.6 && v <= 1.5 ? v : 1; }
  function viewSize() {
    try {
      var s = app.viewSize ? JSON.parse(app.viewSize()) : null;
      if (s && s.w > 0 && s.h > 0) return s;
    } catch (e) { /* the tests: the first size seen */ }
    return firstSize;
  }
  function zoomFor(size) {
    var byWidth = Math.min(1.5, Math.max(0.7, size.w / DESIGN_WIDTH));
    var byHeight = size.h / MIN_DESIGN_HEIGHT;
    return Math.round(Math.max(0.5, Math.min(byWidth, byHeight)) * scale * 100) / 100;
  }
  var zoom = 1;
  function fit() {
    var size = viewSize();
    zoom = zoomFor(size);
    // One viewport tag: the page's own (which comes after this script) would otherwise win
    var metas = document.querySelectorAll('meta[name="viewport"]');
    for (var i = 1; i < metas.length; i++) metas[i].parentNode.removeChild(metas[i]);
    var meta = metas[0];
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'viewport';
      document.head.appendChild(meta);
    }
    meta.content = 'width=' + Math.round(size.w / zoom) + ', initial-scale=' + zoom + ', minimum-scale=' + zoom + ', maximum-scale=' + zoom + ', user-scalable=no';
  }
  if (document.head) fit();
  document.addEventListener('DOMContentLoaded', fit);
  window.addEventListener('orientationchange', function () { setTimeout(fit, 300); });
  window.vybeRefit = fit; // the app calls this when the tablet turns or the window changes size

  // ── QR codes (the PC side drew these; here the screen draws them from the addresses)
  var qrCache = {};
  function qrSvg(text) {
    if (qrCache[text]) return qrCache[text];
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var quiet = 4;
    var d = '';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (qr.isDark(r, c)) d += 'M' + (c + quiet) + ' ' + (r + quiet) + 'h1v1h-1z';
      }
    }
    var size = n + quiet * 2;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="' + size + '" height="' + size + '" fill="#ffffff"/><path d="' + d + '" fill="#0d131b"/></svg>';
    qrCache[text] = svg;
    return svg;
  }
  function withQr(info) {
    if (!info || typeof info !== 'object' || !window.qrcode) return info;
    try {
      if (info.url) info.qrSvg = qrSvg(info.url);
      if (info.app) {
        if (info.app.downloadUrl) info.app.downloadQrSvg = qrSvg(info.app.downloadUrl);
        if (info.app.connectUrl) info.app.connectQrSvg = qrSvg(info.app.connectUrl);
      }
    } catch (e) { /* no QR code is better than no screen */ }
    return info;
  }

  // ── Calls
  function revive(v) {
    if (v && typeof v === 'object') {
      if (!Array.isArray(v) && typeof v.__bytes === 'string' && Object.keys(v).length === 1) {
        var s = atob(v.__bytes);
        var a = new Uint8Array(s.length);
        for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
        return a;
      }
      if (Array.isArray(v)) return v.map(revive);
      for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) v[k] = revive(v[k]);
    }
    return v;
  }
  function call(name, args) {
    return fetch(base + '/ipc/' + name + '?k=' + key, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(args || []),
    }).then(function (res) {
      if (!res.ok) throw new Error('The jukebox app answered ' + res.status);
      return res.json();
    }).then(function (j) { return revive(j.r === undefined ? null : j.r); });
  }
  function send(name, args) { call(name, args).catch(function () { /* fire and forget */ }); }

  // ── Messages
  var handlers = {};
  function on(channel, cb) {
    (handlers[channel] = handlers[channel] || []).push(cb);
    return function () { handlers[channel] = (handlers[channel] || []).filter(function (h) { return h !== cb; }); };
  }
  function deliver(channel, data) {
    (handlers[channel] || []).slice().forEach(function (h) {
      try { h(data); } catch (e) { console.error('[jukebox] ' + channel, e); }
    });
  }
  var events = new EventSource(base + '/ipc/events?k=' + key); // reconnects by itself if the app restarts its side
  events.onmessage = function (e) {
    var m;
    try { m = JSON.parse(e.data); } catch (err) { return; }
    var data = revive(m.data);
    if (m.channel === 'remote-info-changed') data = withQr(data);
    deliver(m.channel, data);
  };

  window.jukeboxElectron = {
    isElectron: true,
    isAndroid: true,
    getSettings: function () { return call('get-settings'); },
    saveSettings: function (settings) {
      if (settings && settings.screenScale !== undefined) {
        scale = clampScale(Number(settings.screenScale));
        fit();
      }
      return call('save-settings', [settings]);
    },
    getUpdateLogs: function () { return call('get-update-logs'); },
    saveUpdateLogs: function (logs) { return call('save-update-logs', [logs]); },
    scanLocalTracks: function (dirPath) { return call('scan-local-tracks', [dirPath]); },
    selectDirectory: function () { return call('select-directory'); },
    resolveYouTubeVideo: function (query) { return call('resolve-youtube-video', [query]); },
    getYouTubeAudioUrl: function (videoId) { return call('get-youtube-audio-url', [videoId]); },
    searchYouTubeForSong: function (params) { return call('search-youtube-for-song', [params]); },
    toggleFullscreen: function () { return call('toggle-fullscreen'); },
    isFullscreen: function () { return call('is-fullscreen'); },
    minimizeWindow: function () { return call('minimize-window'); },
    closeWindow: function () { return call('close-window'); },
    relaunchApp: function () { return call('relaunch-app'); },
    downloadAppUpdate: function () { return call('download-app-update'); },
    installAppUpdate: function () { return call('install-app-update'); },
    checkForAppUpdate: function () { return call('check-for-app-update'); },
    onScheduledUpdateTriggered: function (cb) { return on('scheduled-update-triggered', cb); },
    onAppUpdateAvailable: function (cb) { return on('app-update-available', cb); },
    onAppUpdateDownloaded: function (cb) { return on('app-update-downloaded', cb); },
    getSystemInfo: function () { return call('get-system-info'); },
    setScreenScale: function (value) {
      scale = clampScale(Number(value));
      fit();
      return Promise.resolve({ ok: true, zoom: zoom });
    },
    getAppUpdateState: function () { return call('get-app-update-state'); },
    onAppUpdateState: function (cb) { return on('app-update-state', cb); },
    onFullscreenChanged: function (cb) { return on('fullscreen-changed', cb); },
    getRemoteInfo: function () { return call('get-remote-info').then(withQr); },
    resetRemoteLink: function () { return call('reset-remote-link').then(withQr); },
    onRemoteInfoChanged: function (cb) { return on('remote-info-changed', cb); },
    onRemoteRequest: function (cb) { return on('remote-request', cb); },
    sendRemoteResponse: function (id, result) { send('remote-response', [{ id: id, result: result }]); },
    getChannelVideos: function (input) { return call('get-channel-videos', [input]); },
    getLyrics: function (song) { return call('get-lyrics', [song]); },
    robotResearch: function (song) { return call('robot-research', [song]); },
    robotMemoryLoad: function () { return call('robot-memory-load'); },
    robotMemorySave: function (json) { return call('robot-memory-save', [json]); },
    searchYouTube: function (query, limit) { return call('search-youtube', [{ query: query, limit: limit }]); },
    warmYouTubeStream: function (videoId) { return call('warm-youtube-stream', [videoId]); },
    songCandidates: function (params) { return call('song-candidates', [params]); },
    fetchCheckAudio: function (url) { return call('fetch-check-audio', [url]); },
    aiPickVideo: function (params) { return call('ai-pick-video', [params]); },
    aiTestKey: function (params) { return call('ai-test-key', [params]); },
    takeHealthEvents: function () { return call('take-health-events'); },
    watchdogRefresh: function () { return call('watchdog-refresh'); },
    watchdogHeartbeat: function () { send('watchdog-heartbeat'); },
  };
})();
