import { useState, type FormEvent } from "react";

import type { Source } from "../../../../src/types/editorial";
import { saveFileToDisk } from "../../utils/fileAccess";

function newSource(): Source {
  return {
    id: crypto.randomUUID(), title: "", url: "", excerpt: "", publishedAt: "",
    accessedAt: new Date().toISOString().slice(0, 10), kind: "Факт", status: "Не проверен",
  };
}

export function SourcePanel({ sources, onSave }: { sources: Source[]; onSave: (sources: Source[]) => Promise<void> }) {
  const [draft, setDraft] = useState<Source>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = (fields: Partial<Source>) => setDraft((current) => current && { ...current, ...fields });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      await onSave(sources.some(({ id }) => id === draft.id)
        ? sources.map((source) => source.id === draft.id ? draft : source)
        : [...sources, draft]);
      setDraft(undefined);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось сохранить источник");
    } finally {
      setBusy(false);
    }
  }

  async function attach(file?: File) {
    if (!file) return;
    setError("");
    if (file.size > 1_000_000) {
      setError("Размер вложения ограничен 1 МБ");
      return;
    }
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let index = 0; index < bytes.length; index += 16_384) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 16_384));
      }
      update({ attachment: { name: file.name, data: btoa(binary) } });
    } catch {
      setError("Не удалось прочитать файл");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p role="alert">{error}</p>}
    {draft ? (
      <form onSubmit={(event) => void save(event)}>
        <label>Название источника<input required maxLength={200} value={draft.title} onChange={({ target }) => update({ title: target.value })} /></label>
        <label>Ссылка<input type="url" maxLength={2000} value={draft.url} onChange={({ target }) => update({ url: target.value })} /></label>
        <label>Дата публикации<input type="date" value={draft.publishedAt} onChange={({ target }) => update({ publishedAt: target.value })} /></label>
        <label>Дата доступа<input type="date" value={draft.accessedAt} onChange={({ target }) => update({ accessedAt: target.value })} /></label>
        <label>Фрагмент<textarea rows={4} maxLength={25_000} value={draft.excerpt} onChange={({ target }) => update({ excerpt: target.value })} /></label>
        <label>Тип<select value={draft.kind} onChange={({ target }) => update({ kind: target.value as Source["kind"] })}>
          {["Факт", "Заявление бренда", "Цитата", "Интерпретация"].map((item) => <option key={item}>{item}</option>)}
        </select></label>
        <label>Статус<select value={draft.status} onChange={({ target }) => update({ status: target.value as Source["status"] })}>
          {["Не проверен", "Подтверждён", "Требует проверки"].map((item) => <option key={item}>{item}</option>)}
        </select></label>
        <label>Файл до 1 МБ<input type="file" accept=".pdf,.txt,.md,.docx,image/*" onChange={({ target }) => void attach(target.files?.[0])} /></label>
        {draft.attachment && <p>{draft.attachment.name} <button type="button" onClick={() => update({ attachment: undefined })}>Убрать</button></p>}
        <div className="editorial-actions">
          <button disabled={busy} type="submit">Сохранить источник</button>
          <button disabled={busy} type="button" onClick={() => setDraft(undefined)}>Отмена</button>
        </div>
      </form>
    ) : <button type="button" onClick={() => setDraft(newSource())}>Добавить источник</button>}
    <ul className="editorial-card-list">
      {sources.map((source) => <li key={source.id}>
        <strong>{source.title}</strong>
        <small>{source.kind} · {source.status}</small>
        {source.excerpt && <p>{source.excerpt}</p>}
        {source.url && (window.electronAPI
          ? <button type="button" onClick={() => void window.electronAPI?.openSource(source.url).catch(() => setError("Не удалось открыть ссылку"))}>Открыть ссылку</button>
          : <a href={source.url} target="_blank" rel="noreferrer">Открыть ссылку</a>)}
        {source.attachment && <button type="button" onClick={() => {
          const { data, name } = source.attachment!;
          const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
          void saveFileToDisk({ data: bytes.buffer, defaultName: name }).catch(() => setError("Не удалось экспортировать файл"));
        }}>Скачать вложение</button>}
        <button type="button" disabled={busy} onClick={() => setDraft(source)}>Изменить</button>
        <button type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await onSave(sources.filter(({ id }) => id !== source.id));
            if (draft?.id === source.id) setDraft(undefined);
          } catch (error) {
            setError(error instanceof Error ? error.message : "Не удалось убрать источник");
          } finally {
            setBusy(false);
          }
        }}>Убрать из статьи</button>
      </li>)}
    </ul>
  </>;
}
