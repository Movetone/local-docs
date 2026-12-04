import { app, ipcMain, safeStorage, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const inputSchema = z.object({
  id: z.string().uuid(), provider: z.enum(["ollama", "openai"]), model: z.string().trim().min(1).max(100),
  consent: z.boolean(), search: z.boolean().optional(),
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant"]), content: z.string().max(180_000),
  })).min(1).max(24),
});

const endpoint = {
  ollama: "http://127.0.0.1:11434/v1/chat/completions",
  openai: "https://api.openai.com/v1/chat/completions",
};

const searchResponse = z.object({
  output: z.array(z.object({
    content: z.array(z.object({
      text: z.string().optional(),
      annotations: z.array(z.object({
        type: z.string(), url: z.string().optional(), title: z.string().optional(),
      })).optional(),
    })).optional(),
  })),
});

async function streamText(response: Response, send: (delta: string) => void, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Провайдер вернул пустой поток");
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let complete = false;
  try {
    while (!complete) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 512_000) throw new Error("Провайдер вернул слишком большой пакет");

      let end = buffer.indexOf("\n");
      while (end !== -1) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf("\n");
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          complete = true;
          break;
        }
        const chunk = JSON.parse(data);
        if (chunk.error) throw new Error("Провайдер прервал ответ");
        const delta = chunk.choices?.[0]?.delta?.content;
        if (typeof delta !== "string") continue;
        text += delta;
        if (text.length > 39_000) throw new Error("Ответ провайдера слишком длинный");
        send(delta);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  signal.throwIfAborted();
  if (!complete || !text.trim()) throw new Error("Провайдер не завершил ответ");
  return text.trim();
}

export function registerEditorialAi(getWindow: () => BrowserWindow | null) {
  const active = new Map<string, { sender: number; controller: AbortController }>();
  const keyFile = () => path.join(app.getPath("userData"), "editorial-openai-key");
  const requireEditor = (event: IpcMainInvokeEvent) => {
    const window = getWindow();
    if (!window || window.webContents !== event.sender ||
        event.senderFrame !== window.webContents.mainFrame) throw new Error("Недоступно вне редактора");
  };

  ipcMain.handle("editorial:key", async (event, input: unknown) => {
    requireEditor(event);
    const key = z.string().trim().max(512).regex(/^[!-~]*$/).parse(input);
    if (!key) {
      await rm(keyFile(), { force: true });
      return;
    }
    if (process.platform !== "darwin" || !(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new Error("Хранилище ключей macOS недоступно");
    }
    const temporary = `${keyFile()}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, await safeStorage.encryptStringAsync(key), { flag: "wx", mode: 0o600 });
      await rename(temporary, keyFile());
    } finally {
      await rm(temporary, { force: true });
    }
  });

  ipcMain.handle("editorial:open-url", async (event, input: unknown) => {
    requireEditor(event);
    const url = new URL(z.string().max(2000).parse(input));
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Недопустимая ссылка");
    await shell.openExternal(url.href);
  });

  ipcMain.handle("editorial:cancel", (event, id: string) => {
    requireEditor(event);
    const request = active.get(id);
    if (request?.sender === event.sender.id) request.controller.abort();
  });

  ipcMain.handle("editorial:ask", async (event, input: unknown) => {
    requireEditor(event);
    const request = inputSchema.parse(input);
    if (request.messages.reduce((sum, message) => sum + message.content.length, 0) > 300_000) {
      throw new Error("Слишком большой контекст для одного запроса");
    }
    const cloud = request.provider === "openai";
    if (cloud && !request.consent) throw new Error("Подтвердите отправку контекста в OpenAI");
    if (request.search && !cloud) throw new Error("Веб-поиск доступен через OpenAI");
    if (!cloud && /cloud|:remote/i.test(request.model)) throw new Error("Выберите локальную модель Ollama");
    if (active.has(request.id) || active.size >= 4) throw new Error("Слишком много активных запросов");
    const controller = new AbortController();
    const cancel = () => controller.abort();
    event.sender.once("destroyed", cancel);
    active.set(request.id, { sender: event.sender.id, controller });
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (cloud) {
        try {
          if (process.platform !== "darwin" || !(await safeStorage.isAsyncEncryptionAvailable())) throw new Error();
          headers.Authorization = `Bearer ${(await safeStorage.decryptStringAsync(await readFile(keyFile()))).result}`;
        } catch {
          throw new Error("Добавьте ключ OpenAI в разделе «Моя редакция»");
        }
      }

      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
      let response: Response;
      try {
        response = await fetch(request.search ? "https://api.openai.com/v1/responses" : endpoint[request.provider], {
          method: "POST", headers, signal, redirect: "error",
          body: JSON.stringify(request.search
            ? { model: request.model, input: request.messages, tools: [{ type: "web_search" }], store: false }
            : { model: request.model, messages: request.messages, stream: true, ...(cloud ? { store: false } : {}) }),
        });
      } catch (error) {
        signal.throwIfAborted();
        throw new Error(cloud ? "Не удалось подключиться к OpenAI" : "Проверьте, что локальный Ollama запущен на порту 11434", { cause: error });
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Провайдер вернул HTTP ${response.status}`);
      }

      if (request.search) {
        const result = searchResponse.parse(await response.json());
        const blocks = result.output.flatMap(({ content = [] }) => content);
        const text = blocks.map((block) => block.text ?? "").join("\n").trim().slice(0, 35_000);
        if (!text) throw new Error("Поиск вернул пустой ответ");
        const links = new Map<string, string>();
        for (const annotation of blocks.flatMap(({ annotations = [] }) => annotations)) {
          if (annotation.type === "url_citation" && annotation.url && /^https?:\/\//i.test(annotation.url)) {
            links.set(annotation.url, annotation.title || annotation.url);
          }
        }
        return { text, citations: [...links].slice(0, 20).map(([url, title]) => ({ url, title })) };
      }

      const text = await streamText(response, (delta) => {
        if (!event.sender.isDestroyed()) event.sender.send("editorial:delta", request.id, delta);
      }, signal);
      return { text, citations: [] };
    } catch (error) {
      if (controller.signal.aborted) throw new Error("Запрос отменён");
      if (error instanceof Error && error.name === "TimeoutError") throw new Error("Истекло время ожидания ответа");
      throw error;
    } finally {
      event.sender.removeListener("destroyed", cancel);
      active.delete(request.id);
    }
  });
}
