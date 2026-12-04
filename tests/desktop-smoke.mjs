import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import mammoth from "mammoth";
import { _electron as electron } from "playwright-core";

const dataDir = await mkdtemp(path.join(tmpdir(), "editorial-desktop-"));
const docxFile = path.join(dataDir, "export.docx");
const title = "Модная хроника";
const article = "Весенняя коллекция. Ёлка, ёж и шёлк.";
const packagedExecutable = process.argv[2];
let desktop;
let appPort = 0;
let aiContext;
let passed = false;
const fixture = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  aiContext = JSON.parse(body);
  const prompt = aiContext.messages.at(-1).content;
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (text) => response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
  if (prompt.endsWith("Долгий запрос")) {
    send("Черновик ответа");
    const timer = setTimeout(() => response.end("data: [DONE]\n\n"), 10_000);
    response.once("close", () => clearTimeout(timer));
    return;
  }
  if (prompt.includes('Верни только JSON')) {
    send(JSON.stringify({ replacement: "Новая коллекция", explanation: "Уточнение формулировки" }));
  } else {
    send("Первый фрагмент. ");
    await delay(120);
    send("Ответ редактора.");
  }
  response.end("data: [DONE]\n\n");
});

async function launch() {
  const args = [`--user-data-dir=${dataDir}`];
  desktop = await electron.launch({
    executablePath: packagedExecutable,
    args: packagedExecutable ? args : [".", ...args],
    env: { ...process.env, NODE_ENV: "production", PORT: String(appPort) },
  });
  const window = await desktop.firstWindow();
  window.setDefaultTimeout(12_000);
  await window.getByRole("heading", { name: "Мои статьи" }).waitFor();
  appPort ||= Number(new URL(window.url()).port);
  return window;
}

try {
  await new Promise((resolve, reject) => {
    fixture.once("error", reject);
    fixture.listen(11434, "127.0.0.1", resolve);
  });
  let window = await launch();
  assert.equal(await window.evaluate(() => window.electronAPI?.isElectron), true);
  await window.getByRole("button", { name: "Новая статья" }).click();
  const titleField = window.getByRole("textbox", { name: "Название статьи" });
  await titleField.fill(title);
  const editor = window.locator(".tiptap[contenteditable=true]");
  await editor.fill(article);
  await window.getByLabel("Статистика статьи").filter({ hasText: "Слов: 6" }).waitFor();
  await window.getByRole("button", { name: "Фокус" }).click();
  assert.equal(await window.getByRole("button", { name: "Фокус" }).getAttribute("aria-pressed"), "true");
  await window.getByRole("button", { name: "Фокус" }).click();
  // ProseMirror groups adjacent text changes within a 500 ms history window.
  await delay(550);
  await editor.press("Meta+ArrowRight");
  await editor.press("!");
  await editor.press("Meta+z");
  assert.equal(await editor.innerText(), article);
  await editor.press("Meta+Shift+z");
  assert.equal(await editor.innerText(), `${article}!`);
  await editor.press("Meta+z");

  await desktop.evaluate(({ app, dialog }, { docxFile, dataDir }) => {
    app.setPath("downloads", dataDir);
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: docxFile });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [docxFile] });
  }, { docxFile, dataDir });
  await window.getByRole("status", { name: "Сохранено на этом Mac" }).waitFor();
  await window.getByRole("button", { name: "Сохранить DOCX", exact: true }).click();
  await window.getByText("Saved DOCX to", { exact: false }).waitFor();
  const exported = await mammoth.extractRawText({ buffer: await readFile(docxFile) });
  assert.equal(exported.value.trim(), article);

  await window.getByRole("button", { name: "Экспорт PDF", exact: true }).click();
  await window.getByText("Exported PDF to", { exact: false }).waitFor();
  const pdf = await readFile(path.join(dataDir, `${title}.pdf`));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 1000);

  const articleUrl = window.url();
  await window.getByRole("button", { name: "Файл", exact: true }).click();
  await window.getByRole("button", { name: /Импортировать/ }).click();
  await window.waitForURL((url) => url.pathname.startsWith("/doc/") && url.href !== articleUrl);
  await window.locator(".tiptap").getByText(article).waitFor();
  const importedTitle = await window.getByRole("textbox", { name: "Название статьи" }).inputValue();
  assert.equal(importedTitle, "export");

  await desktop.close();
  desktop = undefined;
  await delay(200);
  window = await launch();
  await window.getByRole("searchbox", { name: "Поиск по названию" }).fill("МОДНАЯ");
  await window.getByRole("link", { name: title }).waitFor();
  assert.equal(await window.getByRole("link", { name: "export" }).count(), 0);
  await window.getByRole("link", { name: title }).click();
  await window.locator(".tiptap").getByText(article).waitFor();
  await window.getByRole("button", { name: "Мои статьи" }).click();
  await window.getByRole("link", { name: title }).locator("..").getByRole("button", { name: "В архив" }).click();
  await window.getByRole("button", { name: "Архив", exact: true }).click();
  await window.getByRole("link", { name: title }).waitFor();
  await window.getByRole("button", { name: "Восстановить" }).click();
  await window.getByText("Архив пуст").waitFor();
  await window.getByRole("link", { name: "Моя редакция" }).click();
  await window.getByLabel("Модель", { exact: true }).fill("editorial-fixture");
  await window.getByLabel("Авторский стиль").fill("Коротко и по делу");
  await window.getByLabel("Стоп-слова и обороты", { exact: false }).fill("шёлк");
  await window.getByRole("button", { name: "Сохранить настройки" }).click();
  await window.getByText("Настройки сохранены").waitFor();
  await window.getByRole("link", { name: "Мои статьи" }).click();
  await window.getByRole("link", { name: title }).click();
  await window.getByRole("button", { name: "Панели статьи" }).click();
  await window.getByRole("button", { name: "Источники", exact: true }).click();
  await window.getByRole("button", { name: "Добавить источник" }).click();
  await window.getByLabel("Название источника").fill("Пресс-релиз редакции");
  await window.getByLabel("Ссылка", { exact: true }).fill("https://example.com/collection");
  await window.getByLabel("Фрагмент", { exact: true }).fill("Весенний показ");
  await window.getByLabel("Файл до 1 МБ").setInputFiles(docxFile);
  await window.getByText("export.docx").waitFor();
  await window.getByRole("button", { name: "Сохранить источник" }).click();
  await window.getByText("Пресс-релиз редакции").waitFor();

  await window.getByRole("button", { name: "Проверки", exact: true }).click();
  await window.getByRole("button", { name: "Проверить текст" }).click();
  await window.getByText("Стоп-слово редакции").waitFor();
  assert.equal(await window.locator(".editorial-highlight").innerText(), "шёлк");

  await window.getByRole("button", { name: "Чат", exact: true }).click();
  await window.getByLabel("Сообщение").fill("Проверь контекст");
  await window.getByRole("button", { name: "Отправить", exact: true }).click();
  await window.getByText("Первый фрагмент. Ответ редактора.").waitFor();
  assert.ok(aiContext.messages.at(-1).content.includes("Коротко и по делу"));
  assert.ok(aiContext.messages.at(-1).content.includes("Весенний показ"));
  await window.getByLabel("Сообщение").fill("Долгий запрос");
  await window.getByRole("button", { name: "Отправить", exact: true }).click();
  await window.getByText("Черновик ответа").waitFor();
  await window.getByRole("button", { name: "Отменить запрос" }).click();
  await window.getByRole("alert").getByText("Запрос отменён", { exact: false }).waitFor();

  const paragraph = window.locator(".tiptap p");
  const articleEditor = window.locator(".tiptap");
  await window.getByText("Команды для выделения").click();
  await articleEditor.click();
  await paragraph.evaluate((paragraph) => {
    const node = paragraph.firstChild;
    paragraph.ownerDocument.getSelection().setBaseAndExtent(node, 0, node, "Весенняя коллекция".length);
  });
  await window.waitForFunction(() => document.getSelection()?.toString() === "Весенняя коллекция");
  assert.equal(await window.evaluate(() => document.getSelection().toString()), "Весенняя коллекция");
  await window.getByRole("button", { name: "Улучшить", exact: true }).click();
  await window.getByRole("region", { name: "Предложение правки" }).waitFor().catch(async (error) => {
    throw new Error(await window.getByRole("alert").first().textContent().catch(() => "") || error.message, { cause: error });
  });
  assert.equal(await paragraph.innerText(), article);
  await window.getByRole("button", { name: "Принять правку" }).click();
  assert.equal(await paragraph.innerText(), article.replace("Весенняя коллекция", "Новая коллекция"));
  await window.locator(".tiptap").press("Meta+z");
  assert.equal(await paragraph.innerText(), article);

  await window.getByRole("button", { name: "Версии", exact: true }).click();
  await window.getByRole("button", { name: "Сохранить версию" }).click();
  await window.getByText("Версия сохранена").waitFor();
  await paragraph.fill("Новые изменения");
  await window.getByRole("button", { name: "Восстановить версию" }).first().click();
  await paragraph.getByText(article).waitFor();

  await window.getByRole("button", { name: "Мои статьи" }).click();
  await window.getByRole("link", { name: "Моя редакция" }).click();
  await desktop.evaluate(({ shell }) => { shell.showItemInFolder = () => {}; });
  await window.getByRole("button", { name: "Создать резервную копию" }).click();
  await window.getByText("Проверенная резервная копия создана").waitFor();
  const [backup] = await readdir(path.join(dataDir, "recovery"));
  const manifest = JSON.parse(await readFile(path.join(dataDir, "recovery", backup, "manifest.json"), "utf8"));
  assert.ok(manifest.files.some(([file]) => file === ".editorial/settings.json"));
  assert.ok(manifest.files.some(([file]) => file.endsWith(".json") && !file.startsWith(".")));
  await window.getByRole("link", { name: "Мои статьи" }).click();
  await window.getByRole("link", { name: title }).click();
  await window.getByRole("button", { name: "Панели статьи" }).click();
  await window.getByText("Первый фрагмент. Ответ редактора.").waitFor();
  await window.getByRole("button", { name: "Мои статьи" }).click();
  await window.getByRole("link", { name: "export" }).click();
  await window.getByRole("button", { name: "Панели статьи" }).click();
  assert.equal(await window.getByText("Первый фрагмент. Ответ редактора.").count(), 0);

  const importedArticle = window.locator(".tiptap");
  const importedId = new URL(window.url()).pathname.split("/").at(-1);
  const journalPath = path.join(dataDir, "documents", ".drafts", `${importedId}.json`);
  await window.getByRole("status", { name: "Сохранено на этом Mac" }).waitFor();
  await window.route((url) => url.pathname === `/api/documents/${importedId}`, (route) =>
    route.request().method() === "PATCH" ? route.abort("failed") : route.continue());
  await importedArticle.click();
  await importedArticle.press("Meta+a");
  await window.keyboard.insertText("Черновик после сбоя");
  await window.waitForFunction((id) => window.electronAPI.readDraft(id)?.includes("Черновик после сбоя"), importedId);
  assert.match(await readFile(journalPath, "utf8"), /Черновик после сбоя/);
  assert.doesNotMatch(await readFile(path.join(dataDir, "documents", `${importedId}.json`), "utf8"), /Черновик после сбоя/);
  const processExited = once(desktop.process(), "exit");
  desktop.process().kill("SIGKILL");
  await processExited;
  assert.match(await readFile(journalPath, "utf8"), /Черновик после сбоя/);
  desktop = undefined;
  window = await launch();
  await window.getByRole("link", { name: "export" }).click();
  await window.locator(".tiptap").getByText("Черновик после сбоя").waitFor().catch(async (error) => {
    const existed = await readFile(journalPath, "utf8").then((body) => body.includes("Черновик после сбоя")).catch(() => false);
    const saved = await readFile(path.join(dataDir, "documents", `${importedId}.json`), "utf8").then((body) => body.includes("Черновик после сбоя"));
    throw new Error(`Draft recovery did not render the document (journal=${existed}, saved=${saved}): ${await window.locator(".tiptap").innerText()}`, { cause: error });
  });
  await window.getByRole("status", { name: "Сохранено на этом Mac" }).waitFor();

  passed = true;
  console.log("Desktop smoke passed: article lifecycle, DOCX/PDF, versions, sources, rules, lint, streaming/cancellation, safe AI edits and snapshot.");
} finally {
  if (desktop && passed) await desktop.close();
  else if (desktop && desktop.process().exitCode === null && desktop.process().signalCode === null) {
    const stopped = once(desktop.process(), "exit");
    desktop.process().kill("SIGKILL");
    await stopped;
  }
  fixture.closeAllConnections();
  await new Promise((resolve) => fixture.close(resolve));
  await rm(dataDir, { force: true, recursive: true });
}
