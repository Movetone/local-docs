import { Router } from "express";
import { z } from "zod";

import { env } from "../config/env.js";
import { presets } from "../types/editorial.js";
import { AppError } from "../middleware/errorHandler.js";
import {
  checkpointDocument,
  mutateDocument,
  createDocument,
  deleteDocument,
  getDocument,
  listDocuments,
  updateDocument,
} from "../services/documentStore.js";

const marginsSchema = z.object({
  top: z.number().min(0).max(4),
  right: z.number().min(0).max(4),
  bottom: z.number().min(0).max(4),
  left: z.number().min(0).max(4),
});

const createDocumentSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
});

const sourceSchema = z.object({
  id: z.string().uuid(), title: z.string().trim().min(1).max(200),
  url: z.string().max(2000).refine((url) => url === "" || /^https?:\/\//i.test(url)),
  publishedAt: z.string().max(40), accessedAt: z.string().max(40),
  excerpt: z.string().max(25_000),
  kind: z.enum(["Факт", "Заявление бренда", "Цитата", "Интерпретация"]),
  status: z.enum(["Не проверен", "Подтверждён", "Требует проверки"]),
  attachment: z.object({ name: z.string().max(255), data: z.string().max(1_400_000)
    .regex(/^(?:[a-zA-Z0-9+/]{4})*(?:[a-zA-Z0-9+/]{2}==|[a-zA-Z0-9+/]{3}=)?$/) }).optional(),
});

const editorContent = z.record(z.string(), z.unknown()).refine((content) =>
  content.type === "doc" && Buffer.byteLength(JSON.stringify(content)) <= 10_000_000);
const messagesSchema = z.object({
  role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(40_000),
});
const revisionSchema = z.object({
  id: z.string().uuid(), createdAt: z.iso.datetime(), title: z.string().trim().min(1).max(200),
  content: editorContent, margins: marginsSchema,
});

const updateDocumentSchema = z.object({
  archived: z.boolean().optional(),
  details: z.object({ topic: z.string().max(300), genre: z.string().max(100), preset: z.enum(presets) }).optional(),
  sources: z.array(sourceSchema).max(50).refine((sources) =>
    sources.reduce((size, source) => size + (source.attachment?.data.length ?? 0), 0) <= 7_000_000,
  ).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  content: editorContent.optional(),
  margins: marginsSchema.optional(),
});

function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body ?? {});

  if (!parsed.success) {
    throw new AppError(400, "Invalid document payload");
  }

  return parsed.data;
}

const importedDocumentSchema = updateDocumentSchema.extend({
  schemaVersion: z.literal(1).optional(),
  title: z.string().trim().min(1).max(200),
  content: editorContent,
  margins: marginsSchema,
  revisions: z.array(revisionSchema).max(30)
    .refine((revisions) => Buffer.byteLength(JSON.stringify(revisions)) <= 16_100_000).optional(),
  messages: z.array(messagesSchema.extend({ createdAt: z.iso.datetime() })).max(1000)
    .refine((messages) => JSON.stringify(messages).length <= 1_000_000).optional(),
});

export const documentsRouter = Router();

documentsRouter.post("/import", async (req, res) => {
  const imported = parseBody(importedDocumentSchema, req.body);
  const document = await createDocument(env.DOCUMENTS_DIR, imported.title, imported);
  res.status(201).json({ document });
});

documentsRouter.get("/", async (_req, res) => {
  const documents = await listDocuments(env.DOCUMENTS_DIR);
  res.json({ documents });
});

documentsRouter.post("/", async (req, res) => {
  const { title } = parseBody(createDocumentSchema, req.body);
  const document = await createDocument(env.DOCUMENTS_DIR, title);
  res.status(201).json({ document });
});

documentsRouter.get("/:id", async (req, res) => {
  const document = await getDocument(env.DOCUMENTS_DIR, req.params.id);
  res.json({ document });
});

documentsRouter.patch("/:id", async (req, res) => {
  const updates = parseBody(updateDocumentSchema, req.body);

  if (!Object.keys(updates).length) {
    throw new AppError(400, "Nothing to update");
  }

  const document = await updateDocument(env.DOCUMENTS_DIR, req.params.id, updates);
  res.json({ document });
});

documentsRouter.post("/:id/revisions", async (req, res) => {
  const { revisionId } = parseBody(z.object({ revisionId: z.string().uuid().optional() }), req.body);
  const document = await checkpointDocument(env.DOCUMENTS_DIR, req.params.id, revisionId);
  res.json({ document });
});

documentsRouter.post("/:id/messages", async (req, res) => {
  const { messages } = parseBody(z.object({
    messages: z.array(messagesSchema).min(1).max(2),
  }), req.body);
  const document = await mutateDocument(env.DOCUMENTS_DIR, req.params.id, (current) => {
    const updated = [...current.messages ?? [], ...messages.map((message) => ({
      ...message, createdAt: new Date().toISOString(),
    }))];
    if (updated.length > 1000 || JSON.stringify(updated).length > 1_000_000) {
      throw new AppError(409, "Достигнут предел размера переписки. Экспортируйте статью и начните новую.");
    }
    return { ...current, messages: updated };
  });
  res.json({ messages: document.messages });
});

documentsRouter.delete("/:id", async (req, res) => {
  await deleteDocument(env.DOCUMENTS_DIR, req.params.id);
  res.status(204).send();
});
