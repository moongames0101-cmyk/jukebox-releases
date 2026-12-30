const { contextBridge, ipcRenderer } = require('electron');

// While it's in front, Gel's window is asked every 10 seconds whether it still gets new pictures
// (see desktop/pulse.js)
ipcRenderer.on('gel:ping', () => {
  if (document.visibilityState !== 'visible') return;
  let drew = false;
  const ask = requestAnimationFrame(() => { drew = true; });
  setTimeout(() => { cancelAnimationFrame(ask); if (document.visibilityState === 'visible') ipcRenderer.send('gel:drew', drew); }, 2500);
});

contextBridge.exposeInMainWorld('gelApi', {
  status: () => ipcRenderer.invoke('gel:status'),
  win: action => ipcRenderer.send('gel:win', action),
  apply: payload => ipcRenderer.invoke('gel:apply', payload),
  restore: () => ipcRenderer.invoke('gel:restore'),
  launch: () => ipcRenderer.invoke('gel:launch'),
  shortcut: () => ipcRenderer.invoke('gel:shortcut'),
  installSpicetify: () => ipcRenderer.invoke('gel:install-spicetify'),
  upgradeSpicetify: () => ipcRenderer.invoke('gel:upgrade-spicetify'),
  open: key => ipcRenderer.invoke('gel:open', key),
  exportTheme: theme => ipcRenderer.invoke('gel:export', theme),
  importTheme: () => ipcRenderer.invoke('gel:import'),
  updateState: () => ipcRenderer.invoke('gel:update-state'),
  checkUpdates: () => ipcRenderer.invoke('gel:update-check'),
  installUpdate: () => ipcRenderer.invoke('gel:update-install'),
  updatePrefs: patch => ipcRenderer.invoke('gel:update-prefs', patch || {}),
  onUpdate: cb => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on('gel:update', handler);
    return () => ipcRenderer.removeListener('gel:update', handler);
  },
  onLog: cb => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on('gel:log', handler);
    return () => ipcRenderer.removeListener('gel:log', handler);
  },
});

contextBridge.exposeInMainWorld('youtubeApi', {
  status: () => ipcRenderer.invoke('youtube:status'),
  apply: payload => ipcRenderer.invoke('youtube:apply', payload),
  off: () => ipcRenderer.invoke('youtube:off'),
  openFolder: () => ipcRenderer.invoke('youtube:open-folder'),
  openYoutube: () => ipcRenderer.invoke('youtube:open-youtube'),
  savePicture: payload => ipcRenderer.invoke('youtube:save-picture', payload),
  pictureData: kind => ipcRenderer.invoke('youtube:picture-data', kind),
  clearPicture: kind => ipcRenderer.invoke('youtube:clear-picture', kind),
  ackReload: () => ipcRenderer.invoke('youtube:ack-reload'),
  setAdblock: on => ipcRenderer.invoke('youtube:set-adblock', on),
  setBoost: on => ipcRenderer.invoke('youtube:set-boost', on),
});

contextBridge.exposeInMainWorld('robloxApi', {
  status: () => ipcRenderer.invoke('roblox:status'),
  apply: payload => ipcRenderer.invoke('roblox:apply', payload),
  restore: () => ipcRenderer.invoke('roblox:restore'),
  assets: () => ipcRenderer.invoke('roblox:assets'),
  saveAsset: payload => ipcRenderer.invoke('roblox:save-asset', payload),
  assetData: id => ipcRenderer.invoke('roblox:asset-data', id),
  deleteAsset: id => ipcRenderer.invoke('roblox:delete-asset', id),
  openFolder: () => ipcRenderer.invoke('roblox:open-folder'),
  onEvent: cb => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on('roblox:event', handler);
    return () => ipcRenderer.removeListener('roblox:event', handler);
  },
});

contextBridge.exposeInMainWorld('desktopApi', {
  status: () => ipcRenderer.invoke('desktop:status'),
  displays: () => ipcRenderer.invoke('desktop:displays'),
  screenNow: id => ipcRenderer.invoke('desktop:screen-now', id),
  identify: () => ipcRenderer.invoke('desktop:identify'),
  media: () => ipcRenderer.invoke('desktop:media'),
  apply: payload => ipcRenderer.invoke('desktop:apply', payload),
  restore: () => ipcRenderer.invoke('desktop:restore'),
  ttb: action => ipcRenderer.invoke('desktop:ttb', action),
  live: action => ipcRenderer.invoke('desktop:live', action),
  setStartup: on => ipcRenderer.invoke('desktop:startup', on),
  openSettings: page => ipcRenderer.invoke('desktop:open-settings', page),
  savePhoto: payload => ipcRenderer.invoke('desktop:save-photo', payload),
  health: () => ipcRenderer.invoke('gel:health'),
  healthFix: () => ipcRenderer.invoke('gel:health-fix'),
  healthLeaveSafe: () => ipcRenderer.invoke('gel:health-safe'),
  healthLog: () => ipcRenderer.invoke('gel:health-log'),
  photoData: id => ipcRenderer.invoke('desktop:photo-data', id),
  island: (action, patch) => ipcRenderer.invoke('island:settings', { action, patch }),
  glass: req => ipcRenderer.invoke('glass:settings', req),
  companion: req => ipcRenderer.invoke('companion:settings', req),
  tabWanted: () => ipcRenderer.invoke('gel:tab-wanted'),
  islandApps: () => ipcRenderer.invoke('island:notes', { action: 'apps' }),
  islandMute: (key, on) => ipcRenderer.invoke('island:notes', { action: 'mute', key, on }),
  islandPinsReset: () => ipcRenderer.invoke('island:pins-reset'),
  onEvent: cb => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on('desktop:event', handler);
    return () => ipcRenderer.removeListener('desktop:event', handler);
  },
});
