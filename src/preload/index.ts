import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { AppState, LogLine, LokalApi } from "../shared/types";

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api: LokalApi = {
  getState: () => ipcRenderer.invoke("state:get"),
  onState: (listener) => subscribe<AppState>("state", listener),
  onLog: (listener) => subscribe<LogLine>("log", listener),
  getLogs: (id) => ipcRenderer.invoke("logs:get", id),
  clearLogs: (id) => ipcRenderer.invoke("logs:clear", id),
  saveProject: (input) => ipcRenderer.invoke("project:save", input),
  deleteProject: (id) => ipcRenderer.invoke("project:delete", id),
  startProject: (id) => ipcRenderer.invoke("project:start", id),
  stopProject: (id) => ipcRenderer.invoke("project:stop", id),
  restartProject: (id) => ipcRenderer.invoke("project:restart", id),
  updateSettings: (patch) => ipcRenderer.invoke("settings:update", patch),
  restartProxy: () => ipcRenderer.invoke("proxy:restart"),
  trustCa: () => ipcRenderer.invoke("system:trust"),
  syncHosts: () => ipcRenderer.invoke("system:syncHosts"),
  allowLowPorts: () => ipcRenderer.invoke("system:allowLowPorts"),
  refreshSystem: () => ipcRenderer.invoke("system:refresh"),
  scanPorts: () => ipcRenderer.invoke("ports:scan"),
  pickFolder: () => ipcRenderer.invoke("dialog:folder"),
  detectProject: (dir) => ipcRenderer.invoke("project:detect", dir),
  suggestPort: () => ipcRenderer.invoke("ports:suggest"),
  openUrl: (url) => ipcRenderer.invoke("shell:openUrl", url),
  openPath: (p) => ipcRenderer.invoke("shell:openPath", p),
};

contextBridge.exposeInMainWorld("lokal", api);
