import { ipcMain, type BrowserWindow, type IpcMainEvent } from "electron";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const articleId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerDraftJournal(getWindow: () => BrowserWindow | null, home: string) {
  const directory = path.join(home, "documents", ".drafts");
  const location = (event: IpcMainEvent, id: unknown) =>
    typeof id === "string" && articleId.test(id) && event.sender === getWindow()?.webContents &&
      event.senderFrame === getWindow()?.webContents.mainFrame
      ? path.join(directory, `${id}.json`)
      : undefined;

  ipcMain.on("editorial:read-draft", (event, id: unknown) => {
    const file = location(event, id);
    let saved: string | null = null;
    try {
      if (file) saved = readFileSync(file, "utf8");
    } catch {
      // An absent or unreadable journal leaves the canonical document available.
    }
    event.returnValue = saved;
  });

  ipcMain.on("editorial:write-draft", (event, id: unknown, data: unknown) => {
    const file = location(event, id);
    if (!file || (data !== null && (typeof data !== "string" || Buffer.byteLength(data) > 11_000_000))) {
      event.returnValue = false;
      return;
    }

    const temporary = `${file}.${randomUUID()}.tmp`;
    let saved = false;
    try {
      if (data === null) {
        rmSync(file, { force: true });
      } else {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(temporary, data, { flag: "wx", mode: 0o600 });
        renameSync(temporary, file);
      }
      saved = true;
    } catch {
      // The renderer can still attempt normal autosave and browser-local journaling.
    } finally {
      try { rmSync(temporary, { force: true }); } catch { /* staged writes are never read */ }
      event.returnValue = saved;
    }
  });
}
