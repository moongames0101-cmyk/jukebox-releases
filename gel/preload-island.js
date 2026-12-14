// The island's page: its music buttons, volume and Gel controls, plus what it needs to paint and
// apply desktop themes (the same as Gel's Desktop section).
const { contextBridge, ipcRenderer } = require('electron');

const listen = channel => cb => {
  const handler = (_e, msg) => cb(msg);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('islandApi', {
  ready: () => ipcRenderer.invoke('island:ready'),
  hit: rect => ipcRenderer.send('island:hit', rect),
  control: (action, position) => ipcRenderer.invoke('island:control', { action, position }),
  volume: req => ipcRenderer.invoke('island:volume', req || {}),
  gel: action => ipcRenderer.invoke('island:gel', { action }),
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
