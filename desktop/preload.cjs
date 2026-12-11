const { contextBridge, ipcRenderer } = require('electron');
if (location.protocol === 'file:') contextBridge.exposeInMainWorld('bf', { setup: (v) => ipcRenderer.invoke('setup', v) });
