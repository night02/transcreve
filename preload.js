'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const listen = (channel) => (callback) => {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('api', {
  start: (source, options) => ipcRenderer.invoke('transcribe:start', {
    source: typeof source === 'string' ? { type: 'url', value: source } : source,
    options,
  }),
  selectFile: () => ipcRenderer.invoke('file:select'),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  cancel: (id) => ipcRenderer.invoke('transcribe:cancel', id),
  listJobs: () => ipcRenderer.invoke('jobs:list'),
  getJob: (id) => ipcRenderer.invoke('jobs:get', id),
  getSegments: (id) => ipcRenderer.invoke('jobs:segments', id),
  getOriginalSegments: (id) => ipcRenderer.invoke('jobs:original', id),
  audioUrl: (id) => `transcreve-media://job/${id}`,
  updateJob: (id, segments) => ipcRenderer.invoke('jobs:update', { id, segments }),
  deleteJob: (id) => ipcRenderer.invoke('jobs:delete', id),
  openFolder: (id) => ipcRenderer.invoke('jobs:openFolder', id),
  download: (id, kind) => ipcRenderer.invoke('jobs:download', { id, kind }),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (settings) => ipcRenderer.invoke('settings:set', settings),
  getInfo: () => ipcRenderer.invoke('app:info'),
  checkTools: (force = false) => ipcRenderer.invoke('app:check', { force }),
  cleanup: () => ipcRenderer.invoke('app:cleanup'),
  getDiagnostics: () => ipcRenderer.invoke('app:diagnostics'),
  checkUpdates: () => ipcRenderer.invoke('updater:check'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  onProgress: listen('transcribe:progress'),
  onDone: listen('transcribe:done'),
  onError: listen('transcribe:error'),
  onUpdaterStatus: listen('updater:status'),
});
