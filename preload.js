'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (callback) => {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('api', {
  start: (url, options) => ipcRenderer.invoke('transcribe:start', { url, options }),
  cancel: (id) => ipcRenderer.invoke('transcribe:cancel', id),
  listJobs: () => ipcRenderer.invoke('jobs:list'),
  getJob: (id) => ipcRenderer.invoke('jobs:get', id),
  getSegments: (id) => ipcRenderer.invoke('jobs:segments', id),
  updateJob: (id, segments) => ipcRenderer.invoke('jobs:update', { id, segments }),
  deleteJob: (id) => ipcRenderer.invoke('jobs:delete', id),
  openFolder: (id) => ipcRenderer.invoke('jobs:openFolder', id),
  download: (id, kind) => ipcRenderer.invoke('jobs:download', { id, kind }),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (settings) => ipcRenderer.invoke('settings:set', settings),
  getInfo: () => ipcRenderer.invoke('app:info'),
  checkTools: () => ipcRenderer.invoke('app:check'),
  checkUpdates: () => ipcRenderer.invoke('updater:check'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  onProgress: listen('transcribe:progress'),
  onDone: listen('transcribe:done'),
  onError: listen('transcribe:error'),
  onUpdaterStatus: listen('updater:status'),
});
