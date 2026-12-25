// What Yui's window can ask of Gel: only where she's clicked, that she's picked up or put down,
// that she'd like to fly somewhere, and two choices from her menu.
const { contextBridge, ipcRenderer } = require('electron');

const listen = channel => cb => { ipcRenderer.on(channel, (_e, msg) => cb(msg)); };
// Gel asks every 10 seconds whether this page is still there (see desktop/companion.js). It answers
// at once, and a moment later says whether it also got a new picture: a page can be perfectly
// well while nothing it draws reaches the screen (see desktop/pulse.js).
ipcRenderer.on('companion:ping', () => {
  ipcRenderer.send('companion:pong');
  if (document.visibilityState !== 'visible') return; // nothing has to be drawn while the screens are off
  let drew = false;
  const ask = requestAnimationFrame(() => { drew = true; });
  setTimeout(() => { cancelAnimationFrame(ask); if (document.visibilityState === 'visible') ipcRenderer.send('companion:drew', drew); }, 2500);
});

contextBridge.exposeInMainWorld('companionApi', {
  over: on => ipcRenderer.send('companion:over', !!on),
  press: on => ipcRenderer.send('companion:press', !!on),
  grab: on => ipcRenderer.send('companion:grab', !!on),
  fly: () => ipcRenderer.send('companion:fly'),
  menu: what => ipcRenderer.send('companion:menu', String(what)),
  onTell: listen('companion:tell'),
  onMouse: listen('companion:mouse'),
});
