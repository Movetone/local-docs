import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { readFile } from "node:fs/promises";
import path from "node:path";
import electronUpdater from "electron-updater";

import { createBackup, currentMacBundle, hasDeveloperSignature, readUpdateState, writeAtomic, type UpdateState } from "./recovery.js";

interface Dependencies {
  window: () => BrowserWindow | null;
  flush: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  validate: () => Promise<unknown>;
  allowClose: (confirmed: boolean) => void;
}

type Phase = "disabled" | "idle" | "checking" | "available" | "downloading" | "ready" | "installing" | "error";
interface Status {
  phase: Phase;
  version?: string;
  notes?: string;
  progress?: number;
  message?: string;
}

export function registerUpdates(dependencies: Dependencies) {
  let status: Status = { phase: "disabled" };
  let state: UpdateState;
  let enabled = false;
  const { autoUpdater } = electronUpdater;
  let busy = false;
  const version = app.getVersion();
  const home = app.getPath("userData");
  const stateFile = path.join(home, "update-state.json");

  const trusted = (event: IpcMainInvokeEvent) => {
    const contents = dependencies.window()?.webContents;
    if (event.sender !== contents || event.senderFrame !== contents?.mainFrame) throw new Error("Недоступно вне редактора");
  };

  function publish(current: Status) {
    status = current;
    const contents = dependencies.window()?.webContents;
    if (contents && !contents.isDestroyed()) contents.send("editorial:update-status", current);
  }

  async function check() {
    if (!enabled || busy || ["checking", "downloading", "ready", "installing"].includes(status.phase)) return;
    publish({ phase: "checking" });
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      publish({ phase: "error", message: "Не удалось проверить обновления" });
    }
  }

  async function backup(retainApp: boolean) {
    await dependencies.flush();
    try {
      await dependencies.pause();
      await dependencies.validate();
      return await createBackup(home, version, retainApp);
    } finally {
      if (!retainApp) await dependencies.resume();
    }
  }

  ipcMain.handle("editorial:update-state", (event) => { trusted(event); return status; });
  ipcMain.handle("editorial:check-update", (event) => { trusted(event); return check(); });
  ipcMain.handle("editorial:download-update", async (event) => {
    trusted(event);
    if (!enabled || status.phase !== "available") return;
    publish({ ...status, phase: "downloading", progress: 0 });
    try {
      await autoUpdater.downloadUpdate();
    } catch {
      publish({ ...status, phase: "error", message: "Не удалось скачать обновление" });
    }
  });

  ipcMain.handle("editorial:backup", async (event) => {
    trusted(event);
    if (busy) throw new Error("Дождитесь завершения операции с данными");
    busy = true;
    try {
      const copy = await backup(false);
      shell.showItemInFolder(copy.path);
      return copy.id;
    } finally {
      busy = false;
    }
  });

  ipcMain.handle("editorial:install-update", async (event) => {
    trusted(event);
    const next = status.version;
    if (!enabled || busy || status.phase !== "ready" || !next || state.failedVersions.includes(next)) return;
    busy = true;
    const prepared = status;
    publish({ ...prepared, phase: "installing" });
    try {
      const copy = await backup(true);
      const candidate = { ...state, pendingVersion: next, backupId: copy.id, attemptCount: 0 };
      await writeAtomic(stateFile, candidate);
      state = candidate;
      dependencies.allowClose(true);
      autoUpdater.quitAndInstall();
    } catch {
      dependencies.allowClose(false);
      await dependencies.resume();
      publish({ ...prepared, message: "Установка остановлена. Не удалось подготовить проверенную копию для восстановления." });
    } finally {
      busy = false;
    }
  });

  ipcMain.handle("editorial:confirm-start", async (event) => {
    trusted(event);
    if (!state || state.pendingVersion !== version || state.failedVersions.includes(version)) return;
    await dependencies.validate();
    const verified = { ...state, lastKnownGood: version, pendingVersion: undefined, attemptCount: 0 };
    await writeAtomic(stateFile, verified);
    state = verified;
  });

  void (async () => {
    state = await readUpdateState(home);
    if (state.pendingVersion === version) {
      state.attemptCount += 1;
      if (state.attemptCount >= 3) state.failedVersions = [...new Set([...state.failedVersions, version])];
      await writeAtomic(stateFile, state);
    } else if (state.pendingVersion && state.attemptCount > 0 && state.lastKnownGood === version) {
      state.failedVersions = [...new Set([...state.failedVersions, state.pendingVersion])];
      await writeAtomic(stateFile, state);
    } else if (!state.lastKnownGood) {
      state.lastKnownGood = version;
      await writeAtomic(stateFile, state);
    }
    if (!app.isPackaged || process.platform !== "darwin") return;
    const config = await readFile(path.join(process.resourcesPath, "app-update.yml"), "utf8").catch(() => "");
    const github = /^provider:\s*github\s*$/m.test(config) && !/^private:\s*true\s*$/m.test(config);
    const generic = /^provider:\s*generic\s*$/m.test(config) && /^url:\s*https:\/\//m.test(config);
    if ((!github && !generic) || !(await hasDeveloperSignature(currentMacBundle()))) return;
    enabled = true;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = version.includes("-beta.");
    autoUpdater.on("update-available", (info) => {
      if (state.failedVersions.includes(info.version)) {
        publish({ phase: "idle", message: "Эта версия уже завершалась с ошибкой" });
        return;
      }
      publish({ phase: "available", version: info.version, notes: typeof info.releaseNotes === "string" ? info.releaseNotes : undefined });
    });
    autoUpdater.on("update-not-available", () => publish({ phase: "idle", message: "Установлена актуальная версия" }));
    autoUpdater.on("download-progress", ({ percent }) => publish({ ...status, phase: "downloading", progress: percent }));
    autoUpdater.on("update-downloaded", () => publish({ ...status, phase: "ready", progress: undefined }));
    autoUpdater.on("error", () => {
      if (status.phase === "installing") {
        dependencies.allowClose(false);
        void dependencies.resume();
        publish({ phase: "error", message: "Обновление не установлено. Проверенная резервная копия сохранена." });
      } else {
        publish({ phase: "error", message: "Сервис обновлений недоступен" });
      }
    });
    publish({ phase: "idle" });
    await check();
    setInterval(() => { void check(); }, 4 * 60 * 60 * 1000).unref();
  })().catch(() => publish({ phase: "error", message: "Не удалось прочитать состояние обновлений" }));
}
