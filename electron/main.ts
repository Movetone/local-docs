import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { unlink, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { registerDraftJournal } from "./draftJournal.js";
import { registerUpdates } from "./updates.js";
import { registerEditorialAi } from "./editorialAi.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PORT = 3847;
const VITE_DEV_URL = "http://127.0.0.1:5173";
const sessionToken = randomUUID();
const isDev = !app.isPackaged && process.env.NODE_ENV === "development";
let backendUrl: Promise<string> | undefined;

let mainWindow: BrowserWindow | null = null;
let closeConfirmed = false;
let rendererReady = false;
let awaitingClose = false;
let flushRequest: { id: string; finish: (successful: boolean) => void; promise: Promise<void> } | undefined;

function flushRenderer(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady) return Promise.resolve();
  if (flushRequest) return flushRequest.promise;
  const id = randomUUID();
  let finish!: (successful: boolean) => void;
  const promise = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => finish(false), 12_000);
    finish = (successful) => {
      clearTimeout(timeout);
      flushRequest = undefined;
      if (successful) resolve();
      else reject(new Error("Не удалось сохранить открытый документ"));
    };
  });
  flushRequest = { id, finish, promise };
  mainWindow.webContents.send("editorial:flush", id);
  return promise;
}

interface StartedServer {
  port: number;
  url: string;
}

interface StartServerOptions {
  port?: number;
  host?: string;
  documentsDir?: string;
}

interface ServerModule {
  startServer: (options?: StartServerOptions) => Promise<StartedServer>;
}

interface SaveFilePayload {
  data: number[];
  defaultName: string;
  filters?: Array<{ name: string; extensions: string[] }>;
}

interface OpenFilePayload {
  filters?: Array<{ name: string; extensions: string[] }>;
}

async function loadHtmlInHiddenWindow(html: string): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    show: false,
    width: 816,
    height: 1056,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:">';
  html = html.replace(/<head>/i, `<head>${policy}`);
  if (!html.includes(policy)) html = policy + html;

  const tempPath = path.join(tmpdir(), `local-docs-${randomUUID()}.html`);
  await writeFile(tempPath, html, { encoding: "utf8", mode: 0o600, flag: "wx" });

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("Timed out loading document for PDF export"));
      }, 15000);

      window.webContents.once("did-finish-load", () => {
        clearTimeout(timeout);
        resolve();
      });

      window.webContents.once("did-fail-load", (_event, _code, description) => {
        clearTimeout(timeout);
        reject(new Error(description || "Failed to load document for PDF export"));
      });

      void window.loadFile(tempPath);
    });

    await window.webContents.executeJavaScript(`
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      })
    `);
  } catch (error) {
    window.destroy();
    throw error;
  } finally {
    void unlink(tempPath).catch(() => undefined);
  }

  return window;
}

async function startBackend(): Promise<string> {
  process.env.EDITORIAL_DESKTOP_TOKEN = sessionToken;
  process.env.NODE_ENV = isDev ? "development" : "production";
  process.env.PORT ??= String(SERVER_PORT);
  process.env.DOCUMENTS_DIR = path.join(app.getPath("userData"), "documents");
  process.env.CORS_ORIGIN =
    "http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:3847,http://localhost:3847";

  const serverPath = path.join(app.getAppPath(), "dist", "server.js");
  const serverModuleUrl = pathToFileURL(serverPath).href;
  const { startServer } = (await import(serverModuleUrl)) as ServerModule;
  const started = await startServer({
    host: "127.0.0.1",
    port: SERVER_PORT,
    documentsDir: process.env.DOCUMENTS_DIR,
  });

  return started.url;
}

async function createMainWindow() {
  backendUrl ??= startBackend();
  const serverUrl = await backendUrl;
  closeConfirmed = false;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: "Editorial Studio",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [`--api-base=${serverUrl}`, `--editorial-token=${sessionToken}`],
    },
  });

  mainWindow.on("close", (event) => {
    const window = mainWindow;
    if (!window || closeConfirmed || window.webContents.isCrashed() || !rendererReady) return;
    event.preventDefault();
    if (awaitingClose) return;
    awaitingClose = true;
    void flushRenderer().then(() => {
      closeConfirmed = true;
      window.close();
    }).catch(() => {
      if (!window.isDestroyed()) {
        void dialog.showMessageBox(window, {
          type: "warning", message: "Последние изменения не сохранены",
          detail: "Попробуйте сохранить статью вручную и закройте окно ещё раз.",
        });
      }
    }).finally(() => { awaitingClose = false; });
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    rendererReady = false;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  if (isDev) {
    await mainWindow.loadURL(VITE_DEV_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    await mainWindow.loadURL(serverUrl);
  }
}

function registerFileHandlers() {
  ipcMain.handle("save-file", async (_event, payload: SaveFilePayload) => {
    const result = await dialog.showSaveDialog({
      defaultPath: payload.defaultName,
      filters: payload.filters ?? [{ name: "All files", extensions: ["*"] }],
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    await writeFile(result.filePath, Buffer.from(payload.data));
    return { canceled: false, filePath: result.filePath };
  });

  ipcMain.handle("open-file", async (_event, payload: OpenFilePayload) => {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: payload.filters ?? [
        { name: "Documents", extensions: ["docx", "json"] },
        { name: "All files", extensions: ["*"] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const filePath = result.filePaths[0];
    if (!filePath) {
      return { canceled: true };
    }

    const data = await readFile(filePath);
    return {
      canceled: false,
      filePath,
      data: Array.from(data),
    };
  });

  ipcMain.handle("print-html", async (_event, html: string) => {
    const window = await loadHtmlInHiddenWindow(html);

    await new Promise<void>((resolve, reject) => {
      window.webContents.print({ printBackground: true, silent: false }, (success, failureReason) => {
        window.destroy();

        if (!success) {
          reject(new Error(failureReason));
          return;
        }

        resolve();
      });
    });
  });

  ipcMain.handle("download-file", async (_event, payload: SaveFilePayload) => {
    const downloadsDir = app.getPath("downloads");
    const { name, ext } = path.parse(path.basename(payload.defaultName));
    const data = Buffer.from(payload.data);
    for (let index = 0; index < 1000; index += 1) {
      const filename = index ? `${name} (${index + 1})${ext}` : `${name}${ext}`;
      const filePath = path.join(downloadsDir, filename);
      try {
        await writeFile(filePath, data, { flag: "wx", mode: 0o600 });
        return { canceled: false, filePath };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    throw new Error("Выберите другое имя для экспорта");
  });

  ipcMain.handle("generate-pdf", async (_event, payload: { html: string }) => {
    const window = await loadHtmlInHiddenWindow(payload.html);

    try {
      const pdfBuffer = await window.webContents.printToPDF({
        printBackground: true,
        pageSize: "Letter",
        margins: {
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
        },
      });

      return { data: Array.from(pdfBuffer) };
    } finally {
      window.destroy();
    }
  });
}

if (app.isPackaged && !process.argv.some((value) => value.startsWith("--user-data-dir"))) {
  const legacy = path.join(app.getPath("appData"), "Local Docs");
  if (existsSync(path.join(legacy, "documents"))) app.setPath("userData", legacy);
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
}

app.on("second-instance", () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    void createMainWindow().catch(() => undefined);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  registerFileHandlers();
  registerEditorialAi(() => mainWindow);
  registerDraftJournal(() => mainWindow, app.getPath("userData"));
  const store = () => import(pathToFileURL(path.join(app.getAppPath(), "dist", "services", "documentStore.js")).href);
  registerUpdates({
    window: () => mainWindow,
    flush: flushRenderer,
    pause: async () => { await (await store()).pauseDocumentWrites(); },
    resume: async () => { (await store()).resumeDocumentWrites(); },
    validate: async () => {
      const documents = path.join(app.getPath("userData"), "documents");
      await (await store()).listDocuments(documents);
      const settingsPath = path.join(app.getAppPath(), "dist", "services", "editorialSettings.js");
      await (await import(pathToFileURL(settingsPath).href)).readSettings(documents);
    },
    allowClose: (confirmed) => { closeConfirmed = confirmed; },
  });
  ipcMain.on("editorial:ready", (event) => {
    if (event.sender === mainWindow?.webContents) rendererReady = true;
  });
  ipcMain.on("editorial:flushed", (event, request: string, successful: boolean) => {
    if (event.sender === mainWindow?.webContents && flushRequest?.id === request) {
      flushRequest.finish(successful);
    }
  });

  void createMainWindow().catch((error: unknown) => {
    console.error("Failed to start Local Docs:", error);
    app.quit();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow().catch((error: unknown) => {
        console.error("Failed to start Local Docs:", error);
        app.quit();
      });
    }
  });
});

app.on("before-quit", (event) => {
  if (closeConfirmed || !rendererReady || !mainWindow || mainWindow.webContents.isCrashed()) return;
  event.preventDefault();
  if (awaitingClose) return;
  awaitingClose = true;
  void flushRenderer().then(() => {
    closeConfirmed = true;
    app.quit();
  }).catch(() => {
    if (mainWindow) void dialog.showMessageBox(mainWindow, {
      type: "warning", message: "Последние изменения не сохранены",
      detail: "Попробуйте сохранить статью вручную и выйдите из приложения ещё раз.",
    });
  }).finally(() => { awaitingClose = false; });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
