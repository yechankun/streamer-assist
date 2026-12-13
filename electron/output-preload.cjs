const { contextBridge, ipcRenderer } = require('electron');

// This renderer cannot operate the app or subscribe to its private state.
contextBridge.exposeInMainWorld('output', {
  subscribe(callback) {
    const listener = (_event, frame) => callback(frame);
    ipcRenderer.on('output:frame', listener);
    ipcRenderer.send('output:ready');
    return () => ipcRenderer.removeListener('output:frame', listener);
  },
  names: (sequence, offset) => ipcRenderer.invoke('output:names', sequence, offset),
});
