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
  getVersion: () => ipcRenderer.invoke('app:version'),
  winMinimize: () => ipcRenderer.send('win:minimize'),
  winMaximize: () => ipcRenderer.send('win:maximize'),
  winClose: () => ipcRenderer.send('win:close'),
  popoutPanel: (cfg) => ipcRenderer.send('panel:popout', cfg),
  popoutPin: (v) => ipcRenderer.send('popout:pin', v),
  popoutClose: () => ipcRenderer.send('win:close')
});
