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

async function serializeWrite<T>(file: string, write: () => Promise<T>): Promise<T> {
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

async function writeRecord(file: string, record: DocumentRecord): Promise<void> {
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
): Promise<DocumentRecord> {
  await ensureDocumentsDir(documentsDir);

  const now = new Date().toISOString();
  const record: DocumentRecord = {
    id: randomUUID(),
    title,
    content: {
      type: "doc",
      content: [{ type: "paragraph" }],
    },
    margins: { ...DEFAULT_MARGINS },
    createdAt: now,
    updatedAt: now,
  };

  await writeRecord(documentPath(documentsDir, record.id), record);
  return record;
}

export async function updateDocument(
  documentsDir: string,
  id: string,
  updates: {
    archived?: boolean;
    title?: string;
    content?: Record<string, unknown>;
    margins?: PageMargins;
  },
): Promise<DocumentRecord> {
  const file = documentPath(documentsDir, id);
  return serializeWrite(file, async () => {
    const existing = await getDocument(documentsDir, id);
    const record: DocumentRecord = {
      ...existing,
      archived: updates.archived ?? existing.archived,
      title: updates.title ?? existing.title,
      content: updates.content ?? existing.content,
      margins: updates.margins ?? existing.margins,
      updatedAt: new Date().toISOString(),
    };

    await writeRecord(`${file}.bak`, existing);
    await writeRecord(file, record);
    return record;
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
