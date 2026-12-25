// The island's page: its music buttons, volume and Gel controls, the dock when it's the taskbar,
// plus what it needs to paint and apply desktop themes (the same as Gel's Desktop section).
const { contextBridge, ipcRenderer } = require('electron');

const listen = channel => cb => {
  const handler = (_e, msg) => cb(msg);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

// Gel asks every 10 seconds whether this page is still there (see desktop/island.js). It answers
// at once, and a moment later says whether it also got a new picture: a page can be perfectly
// well while nothing it draws reaches the screen (see desktop/pulse.js).
ipcRenderer.on('island:ping', () => {
  ipcRenderer.send('island:pong');
  if (document.visibilityState !== 'visible') return; // nothing has to be drawn while the screens are off
  let drew = false;
  const ask = requestAnimationFrame(() => { drew = true; });
  setTimeout(() => { cancelAnimationFrame(ask); if (document.visibilityState === 'visible') ipcRenderer.send('island:drew', drew); }, 2500);
});

contextBridge.exposeInMainWorld('islandApi', {
  ready: () => ipcRenderer.invoke('island:ready'),
  hit: rect => ipcRenderer.send('island:hit', rect),
  press: on => ipcRenderer.send('island:press', !!on),
  control: (action, position) => ipcRenderer.invoke('island:control', { action, position }),
  volume: req => ipcRenderer.invoke('island:volume', req || {}),
  gel: action => ipcRenderer.invoke('island:gel', { action }),
  // As the taskbar: dock ids and four key names only; Gel's main process does the rest
  dock: () => ipcRenderer.invoke('island:dock'),
  app: (id, action, index) => ipcRenderer.invoke('island:app', { id, action, index }),
  previews: (id, pictures = true) => ipcRenderer.invoke('island:previews', { id, pictures }),
  move: (id, to) => ipcRenderer.invoke('island:move', { id, to }),
  tray: () => ipcRenderer.invoke('island:tray'),
  key: name => ipcRenderer.invoke('island:key', { name }),
  peek: () => ipcRenderer.invoke('island:peek'),
  // Notifications: the list, and opening one by its number (Gel's main process knows the app)
  notes: () => ipcRenderer.invoke('island:notes', { action: 'list' }),
  openNote: id => ipcRenderer.invoke('island:notes', { action: 'open', id }),
  // Replying: the island takes the keyboard while you type; Gel works out where the reply goes
  typing: on => ipcRenderer.invoke('island:typing', { on: !!on }),
  reply: (id, text) => ipcRenderer.invoke('island:reply', { id, text }),
  onUpdate: listen('island:update'),
  onHover: listen('island:hover'),
  onPopup: listen('island:popup'),
});

contextBridge.exposeInMainWorld('desktopApi', {
  displays: () => ipcRenderer.invoke('desktop:displays'),
  apply: payload => ipcRenderer.invoke('desktop:apply', payload),
  photoData: id => ipcRenderer.invoke('desktop:photo-data', id),
  setStartup: on => ipcRenderer.invoke('desktop:startup', on),
  live: action => ipcRenderer.invoke('desktop:live', action),
});
