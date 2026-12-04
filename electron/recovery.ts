import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, constants } from "node:fs";
import { access, cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const omitted = (name: string) => name.endsWith(".tmp") || name === ".DS_Store";

export interface UpdateState {
  schemaVersion: 1;
  lastKnownGood?: string;
  pendingVersion?: string;
  failedVersions: string[];
  attemptCount: number;
  backupId?: string;
}

export async function writeAtomic(file: string, data: unknown) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600, flush: true });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function readUpdateState(home: string): Promise<UpdateState> {
  try {
    const data = JSON.parse(await readFile(path.join(home, "update-state.json"), "utf8")) as UpdateState;
    if (data.schemaVersion !== 1 || !Array.isArray(data.failedVersions)) throw new Error("Неизвестный формат состояния обновлений");
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { schemaVersion: 1, failedVersions: [], attemptCount: 0 };
  }
}

async function manifest(root: string, prefix = ""): Promise<[string, string][]> {
  const entries = await readdir(path.join(root, prefix), { withFileTypes: true });
  const result: [string, string][] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (omitted(entry.name)) continue;
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) {
      result.push(...await manifest(root, relative));
    } else if (entry.isFile()) {
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(path.join(root, relative))) hash.update(chunk);
      result.push([relative, hash.digest("hex")]);
    } else {
      throw new Error("В хранилище обнаружен неподдерживаемый тип файла");
    }
  }
  return result;
}

export function currentMacBundle() {
  return path.resolve(process.execPath, "../../..");
}

export async function hasDeveloperSignature(bundle: string) {
  if (!bundle.endsWith(".app")) return false;
  try {
    const { stderr } = await run("/usr/bin/codesign", ["-dv", "--verbose=4", bundle], { timeout: 15_000 });
    return /^Authority=Developer ID Application:/m.test(stderr) && /^TeamIdentifier=[A-Z0-9]{10}$/m.test(stderr);
  } catch {
    return false;
  }
}

export async function createBackup(home: string, version: string, retainApp: boolean) {
  const documents = path.join(home, "documents");
  const root = path.join(home, "recovery");
  const id = `${new Date().toISOString().replaceAll(":", "-")}-${randomUUID().slice(0, 8)}`;
  const stage = path.join(root, `.${id}.tmp`);
  await mkdir(stage, { recursive: true, mode: 0o700 });
  await mkdir(documents, { recursive: true, mode: 0o700 });

  try {
    const copy = path.join(stage, "documents");
    const expected = await manifest(documents);
    await cp(documents, copy, {
      recursive: true, errorOnExist: true, force: false,
      filter: (entry) => !omitted(path.basename(entry)),
    });
    if (JSON.stringify(expected) !== JSON.stringify(await manifest(copy))) {
      throw new Error("Контрольные суммы резервной копии не совпадают");
    }
    if (retainApp) {
      const source = currentMacBundle();
      if (!(await hasDeveloperSignature(source))) throw new Error("Предыдущая сборка не найдена");
      const previous = path.join(stage, "Previous Editorial Studio.app");
      await run("/usr/bin/ditto", [source, previous], { timeout: 90_000 });
      await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", previous], { timeout: 30_000 });
    }
    await writeAtomic(path.join(stage, "manifest.json"), { schemaVersion: 1, version, files: expected });
    const output = path.join(root, id);
    await rename(stage, output);
    await access(path.join(output, "manifest.json"), constants.R_OK);
    return { id, path: output };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
