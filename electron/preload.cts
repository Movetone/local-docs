import { contextBridge, ipcRenderer } from "electron";

const apiBaseArg = process.argv.find((arg) => arg.startsWith("--api-base="));
const apiBaseUrl = apiBaseArg?.slice("--api-base=".length) ?? "http://127.0.0.1:3847";

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,
  apiBaseUrl,
  sessionToken: process.argv.find((arg) => arg.startsWith("--editorial-token="))?.slice("--editorial-token=".length),
  updateStatus: () => ipcRenderer.invoke("editorial:update-state"),
  checkUpdate: () => ipcRenderer.invoke("editorial:check-update"),
  downloadUpdate: () => ipcRenderer.invoke("editorial:download-update"),
  installUpdate: () => ipcRenderer.invoke("editorial:install-update"),
  backup: () => ipcRenderer.invoke("editorial:backup"),
  confirmStart: () => ipcRenderer.invoke("editorial:confirm-start"),
  onUpdateStatus: (callback: (status: unknown) => void) => {
    const listener = (_event: unknown, status: unknown) => callback(status);
    ipcRenderer.on("editorial:update-status", listener);
    return () => ipcRenderer.removeListener("editorial:update-status", listener);
  },
  readDraft: (id: string) => ipcRenderer.sendSync("editorial:read-draft", id),
  writeDraft: (id: string, data: string | null) => ipcRenderer.sendSync("editorial:write-draft", id, data),
  ready: () => ipcRenderer.send("editorial:ready"),
  onFlush: (callback: () => Promise<void>) => {
    const listener = (_event: unknown, id: string) => {
      void callback().then(
        () => ipcRenderer.send("editorial:flushed", id, true),
        () => ipcRenderer.send("editorial:flushed", id, false),
      );
    };
    ipcRenderer.on("editorial:flush", listener);
    return () => ipcRenderer.removeListener("editorial:flush", listener);
  },
  storeKey: (key: string) => ipcRenderer.invoke("editorial:key", key),
  openSource: (url: string) => ipcRenderer.invoke("editorial:open-url", url),
  ask: (request: unknown) => ipcRenderer.invoke("editorial:ask", request),
  cancelAsk: (id: string) => ipcRenderer.invoke("editorial:cancel", id),
  onAnswerDelta: (callback: (id: string, delta: string) => void) => {
    const listener = (_event: unknown, id: string, delta: string) => callback(id, delta);
    ipcRenderer.on("editorial:delta", listener);
    return () => ipcRenderer.removeListener("editorial:delta", listener);
  },
  saveFile: (payload: {
    data: number[];
    defaultName: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => ipcRenderer.invoke("save-file", payload),
  downloadFile: (payload: { data: number[]; defaultName: string }) =>
    ipcRenderer.invoke("download-file", payload),
  openFile: (payload: { filters?: Array<{ name: string; extensions: string[] }> }) =>
    ipcRenderer.invoke("open-file", payload),
  printHtml: (html: string) => ipcRenderer.invoke("print-html", html),
  generatePdf: (payload: { html: string }) => ipcRenderer.invoke("generate-pdf", payload),
});
