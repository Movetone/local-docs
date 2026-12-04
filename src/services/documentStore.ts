import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";

import { AppError } from "../middleware/errorHandler.js";
import {
  DEFAULT_MARGINS,
  type DocumentRecord,
  type DocumentSummary,
  type PageMargins,
} from "../types/document.js";

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function documentPath(documentsDir: string, id: string): string {
  if (!ID_PATTERN.test(id)) {
    throw new AppError(400, "Invalid document id");
  }

  return path.join(documentsDir, `${id}.json`);
}

const pendingWrites = new Map<string, Promise<unknown>>();

export async function serializeWrite<T>(file: string, write: () => Promise<T>): Promise<T> {
  if (writesPaused) throw new AppError(503, "Выполняется резервное копирование");
  const previous = pendingWrites.get(file);
  const pending = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(write);
  pendingWrites.set(file, pending);
  try {
    return await pending;
  } finally {
    if (pendingWrites.get(file) === pending) {
      pendingWrites.delete(file);
    }
  }
}

export async function writeRecord(file: string, record: unknown): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(record, null, 2), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function readRecord(file: string, id: string): Promise<DocumentRecord> {
  const record = JSON.parse(await readFile(file, "utf8")) as DocumentRecord | null;
  if (!record || record.id !== id || typeof record.title !== "string" ||
      typeof record.createdAt !== "string" || typeof record.updatedAt !== "string" ||
      record.content?.type !== "doc") {
    throw new SyntaxError("Invalid document record");
  }
  if (record.schemaVersion !== undefined && record.schemaVersion !== 1) {
    throw new AppError(409, "Статья сохранена более новой версией Editorial Studio");
  }
  return normalizeRecord(record);
}

async function ensureDocumentsDir(documentsDir: string): Promise<void> {
  await mkdir(documentsDir, { recursive: true });
}

function normalizeMargins(margins?: Partial<PageMargins>): PageMargins {
  return {
    top: margins?.top ?? DEFAULT_MARGINS.top,
    right: margins?.right ?? DEFAULT_MARGINS.right,
    bottom: margins?.bottom ?? DEFAULT_MARGINS.bottom,
    left: margins?.left ?? DEFAULT_MARGINS.left,
  };
}

function normalizeRecord(raw: DocumentRecord): DocumentRecord {
  return {
    ...raw,
    margins: normalizeMargins(raw.margins),
  };
}

function toSummary(record: DocumentRecord): DocumentSummary {
  return {
    id: record.id,
    title: record.title,
    archived: record.archived,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export async function listDocuments(documentsDir: string): Promise<DocumentSummary[]> {
  await ensureDocumentsDir(documentsDir);

  const entries = await readdir(documentsDir, { withFileTypes: true });
  const documents = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json") &&
        ID_PATTERN.test(entry.name.slice(0, -5)))
      .map(async (entry) => {
        try {
          return toSummary(await getDocument(documentsDir, entry.name.slice(0, -5)));
        } catch (error) {
          if (error instanceof AppError && error.statusCode === 404) {
            return null;
          }
          throw error;
        }
      }),
  );

  return documents.filter((document) => document !== null).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

export async function getDocument(
  documentsDir: string,
  id: string,
): Promise<DocumentRecord> {
  await ensureDocumentsDir(documentsDir);

  const file = documentPath(documentsDir, id);
  try {
    return await readRecord(file, id);
  } catch (error) {
    if (error instanceof SyntaxError) {
      try {
        return await readRecord(`${file}.bak`, id);
      } catch {
        throw new AppError(500, "Document and recovery copy could not be read");
      }
    }

    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new AppError(404, "Document not found");
    }

    throw error;
  }
}

export async function createDocument(
  documentsDir: string,
  title = "Untitled document",
  imported?: Partial<Pick<DocumentRecord, "archived" | "content" | "margins" | "details" | "sources" | "messages" | "revisions">>,
): Promise<DocumentRecord> {
  await ensureDocumentsDir(documentsDir);

  const now = new Date().toISOString();
  const record: DocumentRecord = {
    content: {
      type: "doc",
      content: [{ type: "paragraph" }],
    },
    margins: { ...DEFAULT_MARGINS },
    ...imported,
    id: randomUUID(),
    title,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  };

  const file = documentPath(documentsDir, record.id);
  await serializeWrite(file, () => writeRecord(file, record));
  return record;
}

type DocumentUpdates = Partial<Pick<DocumentRecord, "archived" | "title" | "content" | "margins" | "details" | "sources">>;

export async function mutateDocument(
  documentsDir: string,
  id: string,
  mutate: (existing: DocumentRecord) => DocumentRecord,
): Promise<DocumentRecord> {
  const file = documentPath(documentsDir, id);
  return serializeWrite(file, async () => {
    const existing = await getDocument(documentsDir, id);
    const updated = mutate(existing);
    if (updated === existing) return existing;
    const record: DocumentRecord = { ...updated, schemaVersion: 1, updatedAt: new Date().toISOString() };
    await writeRecord(`${file}.bak`, existing);
    await writeRecord(file, record);
    return record;
  });
}

function retainRevisions(record: DocumentRecord, force: boolean) {
  const existing = record.revisions ?? [];
  const last = existing[0];
  if (!force && last && Date.now() - Date.parse(last.createdAt) < 300_000) {
    return existing;
  }

  const snapshot = {
    id: randomUUID(), createdAt: record.updatedAt, title: record.title,
    content: record.content, margins: record.margins,
  };
  if (last && last.title === snapshot.title && JSON.stringify(last.content) === JSON.stringify(snapshot.content) &&
    JSON.stringify(last.margins) === JSON.stringify(snapshot.margins)) return existing;
  const versions = [snapshot, ...existing].slice(0, 30);
  let bytes = 0;
  return versions.filter((version, index) => {
    bytes += Buffer.byteLength(JSON.stringify(version));
    return index === 0 || bytes <= 16_000_000;
  });
}

export function updateDocument(documentsDir: string, id: string, updates: DocumentUpdates) {
  return mutateDocument(documentsDir, id, (document) => {
    const changed = Object.entries(updates).some(([key, value]) =>
      JSON.stringify(document[key as keyof DocumentRecord]) !== JSON.stringify(value));
    if (!changed) return document;
    const snapshot = ["title", "content", "margins"].some((key) =>
      key in updates && JSON.stringify(document[key as keyof DocumentRecord]) !==
        JSON.stringify(updates[key as keyof DocumentUpdates]));
    return { ...document, ...updates, revisions: snapshot ? retainRevisions(document, false) : document.revisions };
  });
}

export function checkpointDocument(documentsDir: string, id: string, revisionId?: string) {
  return mutateDocument(documentsDir, id, (document) => {
    const revisions = retainRevisions(document, true);
    if (!revisionId) return { ...document, revisions };
    const revision = document.revisions?.find(({ id }) => id === revisionId);
    if (!revision) throw new AppError(404, "Версия не найдена");
    const { title, content, margins } = revision;
    return { ...document, title, content, margins, revisions };
  });
}

export async function deleteDocument(documentsDir: string, id: string): Promise<void> {
  const file = documentPath(documentsDir, id);
  return serializeWrite(file, async () => {
    try {
      await unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new AppError(404, "Document not found");
      }
      throw error;
    }

    try {
      await unlink(`${file}.bak`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  });
}

let writesPaused = false;

export async function pauseDocumentWrites() {
  writesPaused = true;
  await Promise.allSettled(pendingWrites.values());
}

export function resumeDocumentWrites() {
  writesPaused = false;
}
