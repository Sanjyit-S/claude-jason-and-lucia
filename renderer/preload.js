const { contextBridge, ipcRenderer } = require("electron");

const on = (channel) => (callback) => ipcRenderer.on(channel, (_, data) => callback(data));

contextBridge.exposeInMainWorld("lucia", {
  send: (message) => ipcRenderer.invoke("lucia", message),
  onView: on("view"),
  onStream: on("stream"),
  onToast: on("toast"),
  onLevel: on("level"),
  onSpeech: on("speech"),
});
