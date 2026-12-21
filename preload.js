const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('terminus', {
  invoke: (c, ...a) => ipcRenderer.invoke(c, ...a),
  send: (c, ...a) => ipcRenderer.send(c, ...a),
  pathOf: (f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } },
  on: (c, f) => ipcRenderer.on(c, (_e, ...a) => f(...a)),
});
