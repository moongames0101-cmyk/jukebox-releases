// The glass desktop's pages (src/glass): the dock, the bar, the panels and the cards. They can ask
// for what's listed here and nothing else; Gel's main process checks every one (desktop/glass-ipc.js).
const { contextBridge, ipcRenderer } = require('electron');

const listen = ch => cb => { ipcRenderer.on(ch, (_e, msg) => cb(msg)); };
const ask = ch => r => ipcRenderer.invoke(ch, r || {});

// The same as the island's: still there, and still being drawn (see preload-island.js)
ipcRenderer.on('glass:ping', () => {
  ipcRenderer.send('glass:pong');
  if (document.visibilityState !== 'visible') return;
  let drew = false;
  const f = requestAnimationFrame(() => { drew = true; });
  setTimeout(() => { cancelAnimationFrame(f); if (document.visibilityState === 'visible') ipcRenderer.send('glass:drew', drew); }, 2500);
});

contextBridge.exposeInMainWorld('glassApi', {
  ready: ask('glass:ready'),
  backdrop: ask('glass:backdrop'),
  rects: (list, dock) => ipcRenderer.send('glass:rects', { list, dock }),
  press: on => ipcRenderer.send('glass:press', !!on),
  devices: () => ipcRenderer.send('glass:devices'),
  act: (name, value) => ipcRenderer.invoke('glass:act', { name, value }),
  part: name => ipcRenderer.invoke('glass:part', { name }),
  app: (id, action, index) => ipcRenderer.invoke('glass:app', { id, action, index }),
  windows: id => ipcRenderer.invoke('glass:windows', { id }),
  move: (id, to) => ipcRenderer.invoke('glass:move', { id, to }),
  sound: ask('glass:sound'),
  output: n => ipcRenderer.invoke('glass:output', { n }),
  appVolume: (n, v) => ipcRenderer.invoke('glass:app-volume', Object.assign({ n }, v)),
  volume: v => ipcRenderer.invoke('island:volume', v),
  music: action => ipcRenderer.invoke('island:control', { action }),
  search: (query, kind) => ipcRenderer.invoke('glass:search', { query, kind }),
  resultIcon: n => ipcRenderer.invoke('glass:result-icon', { n }),
  result: (n, folder) => ipcRenderer.invoke('glass:result', { n, folder: !!folder }),
  file: (key, open) => ipcRenderer.invoke('glass:file', { key, open: !!open }),
  dismiss: ask('glass:dismiss'),
  onUpdate: listen('glass:update'),
  onHover: listen('glass:hover'),
  onPanel: listen('glass:panel'),
  onCard: listen('glass:card'),
});
