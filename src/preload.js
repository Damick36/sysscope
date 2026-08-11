'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sysscope', {
  isNative: true,
  onTelemetry: (cb) => {
    const handler = (_e, snap) => cb(snap);
    ipcRenderer.on('telemetry', handler);
    return () => ipcRenderer.removeListener('telemetry', handler);
  },
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (cfg) => ipcRenderer.invoke('config:set', cfg),
  getVersion: () => ipcRenderer.invoke('app:version')
});
