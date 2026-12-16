const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('terminus', {
  invoke: (c, ...a) => ipcRenderer.invoke(c, ...a),
  send: (c, ...a) => ipcRenderer.send(c, ...a),
  on: (c, f) => ipcRenderer.on(c, (_e, ...a) => f(...a)),
});
