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
