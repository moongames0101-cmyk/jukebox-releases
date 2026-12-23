// What Yui's window can ask of Gel: only where she's clicked, that she's picked up or put down,
// that she'd like to fly somewhere, and two choices from her menu.
const { contextBridge, ipcRenderer } = require('electron');

const listen = channel => cb => { ipcRenderer.on(channel, (_e, msg) => cb(msg)); };
// Gel asks every 10 seconds whether her page is still there (see desktop/companion.js)
ipcRenderer.on('companion:ping', () => ipcRenderer.send('companion:pong'));

contextBridge.exposeInMainWorld('companionApi', {
  over: on => ipcRenderer.send('companion:over', !!on),
  grab: on => ipcRenderer.send('companion:grab', !!on),
  fly: () => ipcRenderer.send('companion:fly'),
  menu: what => ipcRenderer.send('companion:menu', String(what)),
  onTell: listen('companion:tell'),
  onMouse: listen('companion:mouse'),
});
