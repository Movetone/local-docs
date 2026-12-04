import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import mammoth from "mammoth";
import { _electron as electron } from "playwright-core";

const dataDir = await mkdtemp(path.join(tmpdir(), "editorial-desktop-"));
const docxFile = path.join(dataDir, "export.docx");
const title = "Модная хроника";
const article = "Весенняя коллекция. Ёлка, ёж и шёлк.";
const packagedExecutable = process.argv[2];
let desktop;

async function launch() {
  const args = [`--user-data-dir=${dataDir}`];
  desktop = await electron.launch({
    executablePath: packagedExecutable,
    args: packagedExecutable ? args : [".", ...args],
    env: { ...process.env, NODE_ENV: "production", PORT: "0" },
  });
  const window = await desktop.firstWindow();
  window.setDefaultTimeout(12_000);
  await window.getByRole("heading", { name: "Мои статьи" }).waitFor();
  return window;
}

try {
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
  console.log("Desktop smoke passed: Cyrillic, focus, undo/redo, DOCX, PDF, restart, search and archive.");
} finally {
  await desktop?.close();
  await rm(dataDir, { force: true, recursive: true });
}
