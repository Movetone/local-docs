import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";
import { AppError } from "../middleware/errorHandler.js";
import { defaultSettings, ruleKeys, type Settings } from "../types/editorial.js";
import { serializeWrite, writeRecord } from "./documentStore.js";

const ruleSchema = z.object({
  name: z.string().max(100), category: z.string().max(100), enabled: z.boolean(), genre: z.string().max(100),
  severity: z.enum(["Замечание", "Важно"]), exceptions: z.string().max(2000), examples: z.string().max(4000),
  instruction: z.string().max(2000),
});
export const profileSchema = z.object({
  rules: z.partialRecord(z.enum(ruleKeys), ruleSchema).optional(),
  sentenceLength: z.number().int().min(8).max(120).optional(),
  author: z.string().max(20_000), magazine: z.string().max(20_000),
  genres: z.string().max(10_000), actions: z.string().max(10_000),
  examples: z.string().max(40_000), dictionary: z.string().max(10_000), stopWords: z.string().max(5_000),
  checks: z.object({ repeated: z.boolean(), typography: z.boolean(), spacing: z.boolean(), length: z.boolean() }),
});
export const settingsSchema = z.object({
  profile: profileSchema, provider: z.enum(["ollama", "openai"]),
  model: z.string().trim().max(100), languageTool: z.boolean(),
});
const storedSchema = settingsSchema.extend({
  schemaVersion: z.literal(1).optional(),
  versions: z.array(z.object({ id: z.string().uuid(), createdAt: z.string(), profile: profileSchema })),
});

const settingsPath = (dir: string) => path.join(dir, ".editorial", "settings.json");

export async function readSettings(dir: string): Promise<Settings> {
  try {
    return storedSchema.parse(JSON.parse(await readFile(settingsPath(dir), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaultSettings;
    throw error;
  }
}

export function saveSettings(dir: string, updates: z.infer<typeof settingsSchema> | { versionId: string }) {
  const file = settingsPath(dir);
  return serializeWrite(file, async () => {
    const current = await readSettings(dir);
    const next = "versionId" in updates
      ? current.versions.find(({ id }) => id === updates.versionId)?.profile
      : updates.profile;
    if (!next) throw new AppError(404, "Версия правил не найдена");
    const versions = JSON.stringify(current.profile) === JSON.stringify(next)
      ? current.versions
      : [{ id: randomUUID(), createdAt: new Date().toISOString(), profile: current.profile }, ...current.versions].slice(0, 30);
    const result = { ...current, schemaVersion: 1, ...("versionId" in updates ? {} : updates), profile: next, versions };
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeRecord(file, result);
    return result;
  });
}
