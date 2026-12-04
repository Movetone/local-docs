import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { createDocument, deleteDocument, getDocument, listDocuments, updateDocument } from "../src/services/documentStore.js";

test("concurrent changes retain both fields and reopening reads the final document", async (t) => {
  const folder = await temporaryFolder(t);
  const document = await createDocument(folder);
  const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Ёлка и мода" }] }] };

  await Promise.all([
    updateDocument(folder, document.id, { title: "Новая коллекция" }),
    updateDocument(folder, document.id, { content }),
    updateDocument(folder, document.id, { archived: true }),
  ]);

  const onDisk = JSON.parse(await readFile(path.join(folder, `${document.id}.json`), "utf8"));
  assert.deepEqual(onDisk.content, content);
  assert.equal(onDisk.title, "Новая коллекция");
  assert.equal((await listDocuments(folder))[0]?.archived, true);
  await updateDocument(folder, document.id, { archived: false });
  assert.equal((await getDocument(folder, document.id)).archived, false);
});

test("legacy documents open, and a damaged primary falls back to the prior snapshot", async (t) => {
  const folder = await temporaryFolder(t);
  const id = "61dae879-53c4-4f62-99cc-fc00bea22dab";
  const file = path.join(folder, `${id}.json`);
  const date = "2026-12-04T09:00:00.000Z";
  await writeFile(file, JSON.stringify({
    id, title: "До обновления", content: { type: "doc" }, createdAt: date, updatedAt: date,
  }));

  assert.equal((await getDocument(folder, id)).margins.top, 1);
  await updateDocument(folder, id, { title: "После обновления" });
  await writeFile(file, "{");
  assert.equal((await getDocument(folder, id)).title, "До обновления");
  assert.equal((await listDocuments(folder))[0]?.title, "До обновления");
  await updateDocument(folder, id, { title: "Восстановленная статья" });
  assert.equal((await getDocument(folder, id)).title, "Восстановленная статья");
  await deleteDocument(folder, id);
  assert.deepEqual(await listDocuments(folder), []);
  await assert.rejects(getDocument(folder, id), { statusCode: 404 });
});

async function temporaryFolder(t: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), "editorial-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("checkpoint restore preserves the latest draft and article metadata", async (t) => {
  const { checkpointDocument } = await import("../src/services/documentStore.js");
  const folder = await temporaryFolder(t);
  const document = await createDocument(folder, "Первая версия");
  await updateDocument(folder, document.id, { title: "Вторая версия" });
  const checkpoint = await checkpointDocument(folder, document.id);
  const id = checkpoint.revisions?.[0]?.id;
  assert.ok(id);
  const details = { topic: "Мода", genre: "Колонка", preset: "Редактура" } as const;
  await updateDocument(folder, document.id, { title: "Третья версия", details });
  const restored = await checkpointDocument(folder, document.id, id);
  assert.equal(restored.title, "Вторая версия");
  assert.equal(restored.revisions?.[0]?.title, "Третья версия");
  assert.deepEqual(restored.details, details);
});

test("snapshot freeze drains pending changes and prevents writes during a backup", async (t) => {
  const { pauseDocumentWrites, resumeDocumentWrites } = await import("../src/services/documentStore.js");
  const folder = await temporaryFolder(t);
  const document = await createDocument(folder);
  const writing = updateDocument(folder, document.id, { title: "Запись до копирования" });
  await pauseDocumentWrites();
  t.after(resumeDocumentWrites);
  assert.equal((await writing).title, "Запись до копирования");
  await assert.rejects(updateDocument(folder, document.id, { title: "Во время копирования" }), { statusCode: 503 });
  assert.equal((await getDocument(folder, document.id)).title, "Запись до копирования");
});

test("editorial rules are versioned and restorable independently of model settings", async (t) => {
  const { readSettings, saveSettings } = await import("../src/services/editorialSettings.js");
  const folder = await temporaryFolder(t);
  const initial = await readSettings(folder);
  const first = await saveSettings(folder, { ...initial, profile: { ...initial.profile, author: "Точный стиль" } });
  const second = await saveSettings(folder, { ...first, model: "fixture", profile: { ...first.profile, author: "Другие правила" } });
  const id = second.versions[0]?.id;
  assert.ok(id);
  const restored = await saveSettings(folder, { versionId: id });
  assert.equal(restored.profile.author, "Точный стиль");
  assert.equal(restored.model, "fixture");
  assert.equal((await readSettings(folder)).versions[0]?.profile.author, "Другие правила");
});

test("a copied workspace includes settings, article and attachment data", async (t) => {
  const { createBackup } = await import("../electron/recovery.js");
  const { readSettings, saveSettings } = await import("../src/services/editorialSettings.js");
  const folder = await temporaryFolder(t);
  const library = path.join(folder, "documents");
  const source = { id: "a38b944a-6b0b-4ae2-9108-e340ca941225", title: "Тестовый источник", url: "",
    publishedAt: "", accessedAt: "", excerpt: "", kind: "Факт", status: "Не проверен",
    attachment: { name: "report.txt", data: "YWJj" } } as const;
  const article = await createDocument(library, "Вложение", { sources: [source] });
  const settings = await readSettings(library);
  await saveSettings(library, { ...settings, model: "test-local" });
  await writeFile(path.join(library, "ignored.tmp"), "unfinished");
  const copy = await createBackup(folder, "0.1.0-beta.1", false);
  const { files } = JSON.parse(await readFile(path.join(copy.path, "manifest.json"), "utf8"));
  assert.equal(files.length, 2);
  assert.equal((await readSettings(path.join(copy.path, "documents"))).model, "test-local");
  const imported = await getDocument(path.join(copy.path, "documents"), article.id);
  assert.deepEqual(imported.sources?.[0]?.attachment, source.attachment);
});
