import { Router } from "express";
import { z } from "zod";

import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import { readSettings, saveSettings, settingsSchema } from "../services/editorialSettings.js";

export const editorialRouter = Router();
editorialRouter.get("/settings", async (_req, res) => {
  res.json(await readSettings(env.DOCUMENTS_DIR));
});

editorialRouter.put("/settings", async (req, res) => {
  const parsed = z.union([settingsSchema, z.object({ versionId: z.string().uuid() })]).safeParse(req.body);
  if (!parsed.success) throw new AppError(400, "Некорректные настройки");
  res.json(await saveSettings(env.DOCUMENTS_DIR, parsed.data));
});

editorialRouter.post("/grammar", async (req, res) => {
  const parsed = z.object({ text: z.string().min(1).max(20_000) }).safeParse(req.body);
  if (!parsed.success) throw new AppError(400, "Для проверки требуется текст до 20 000 знаков");
  if (!(await readSettings(env.DOCUMENTS_DIR)).languageTool) {
    throw new AppError(409, "Включите LanguageTool в настройках редакции");
  }
  try {
    const response = await fetch("http://127.0.0.1:8081/v2/check", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ text: parsed.data.text, language: "ru" }),
    });
    if (!response.ok) throw new Error("LanguageTool returned a non-OK response");
    const data = z.object({ matches: z.array(z.object({
      message: z.string(), offset: z.number().int().min(0), length: z.number().int().min(0),
      replacements: z.array(z.object({ value: z.string() })),
    })) }).parse(await response.json());
    res.json(data);
  } catch {
    throw new AppError(502, "Локальный LanguageTool недоступен на порту 8081");
  }
});
