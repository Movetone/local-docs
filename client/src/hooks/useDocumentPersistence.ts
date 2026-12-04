import { useCallback, useEffect, useRef, useState } from "react";

import { updateDocument } from "../api/documents";
import { type DocumentRecord, type SaveState } from "../types/document";

const AUTOSAVE_DEBOUNCE_MS = 800;

type PendingUpdates = Partial<Pick<DocumentRecord, "title" | "content" | "margins">>;

export function useDocumentPersistence(documentId: string | undefined, onTitleSaved?: (title: string) => void) {
  const [document, setDocument] = useState<DocumentRecord | null>(null);
  const [title, setTitleInput] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const debounceTimer = useRef<number | undefined>(undefined);
  const pending = useRef<PendingUpdates>({});
  const writing = useRef<PendingUpdates>({});
  const journalKey = documentId ? `editorial-draft:${documentId}` : undefined;
  const saving = useRef<Promise<void> | undefined>(undefined);
  const titleSaved = useRef(onTitleSaved);
  titleSaved.current = onTitleSaved;

  const journal = useCallback((updates: PendingUpdates) => {
    if (!journalKey || !documentId) return;
    const data = Object.keys(updates).length ? JSON.stringify(updates) : null;
    try {
      if (window.electronAPI?.writeDraft(documentId, data) || !data) {
        localStorage.removeItem(journalKey);
      } else {
        localStorage.setItem(journalKey, data);
      }
    } catch {
      // Normal disk autosave is still available when a journal cannot be written.
    }
  }, [documentId, journalKey]);

  const applyDocument = useCallback((record: DocumentRecord) => {
    setDocument(record);
    setTitleInput(record.title);
    setSaveState("autosaved");
  }, []);

  const flushAutosave = useCallback(async () => {
    window.clearTimeout(debounceTimer.current);
    if (!documentId) {
      return;
    }
    if (saving.current) {
      return saving.current;
    }
    if (Object.keys(pending.current).length === 0) {
      return;
    }

    const save = async () => {
      setSaveState("autosaving");
      setError(null);

      while (Object.keys(pending.current).length > 0) {
        const updates = pending.current;
        pending.current = {};
        writing.current = updates;

        try {
          const { document: saved } = await updateDocument(documentId, updates);
          writing.current = {};
          journal(pending.current);
          setDocument((current) => current && { ...current, updatedAt: saved.updatedAt, revisions: saved.revisions });
          if (updates.title !== undefined) {
            titleSaved.current?.(saved.title);
          }
        } catch (saveError) {
          pending.current = { ...updates, ...pending.current };
          writing.current = {};
          journal(pending.current);
          setSaveState("error");
          setError(saveError instanceof Error ? saveError.message : "Не удалось сохранить статью");
          throw saveError;
        }
      }

      setSaveState("autosaved");
    };

    saving.current = save();
    try {
      await saving.current;
    } finally {
      saving.current = undefined;
    }
  }, [documentId, journal]);

  const queueAutosave = useCallback((updates: PendingUpdates, immediate = false): Promise<void> => {
    pending.current = { ...pending.current, ...updates };
    journal({ ...writing.current, ...pending.current });
    setDocument((current) => current && { ...current, ...updates });
    setSaveState("dirty");
    window.clearTimeout(debounceTimer.current);

    if (immediate) {
      return flushAutosave();
    }

    debounceTimer.current = window.setTimeout(() => {
      void flushAutosave().catch(() => undefined);
    }, AUTOSAVE_DEBOUNCE_MS);
    return Promise.resolve();
  }, [flushAutosave, journal]);

  const setTitle = useCallback((value: string) => {
    setTitleInput(value);
    void queueAutosave({ title: value.trim() || "Без названия" });
  }, [queueAutosave]);

  useEffect(() => () => {
    void flushAutosave().catch(() => undefined);
  }, [flushAutosave]);

  const recoverDraft = useCallback((record: DocumentRecord) => {
    let updates: PendingUpdates | undefined;
    try {
      if (journalKey && documentId) {
        const payload = localStorage.getItem(journalKey) ?? window.electronAPI?.readDraft(documentId);
        updates = JSON.parse(payload ?? "null") ?? undefined;
      }
    } catch {
      // An unreadable journal does not block opening the last saved article.
    }
    applyDocument(record);
    if (updates) {
      if (typeof updates.title === "string") setTitleInput(updates.title);
      void queueAutosave(updates);
    }
  }, [applyDocument, documentId, journalKey, queueAutosave]);

  const applyMetadata = useCallback((record: DocumentRecord) => {
    setDocument((current) => current && {
      ...current, details: record.details, sources: record.sources, revisions: record.revisions,
    });
  }, []);

  return { applyMetadata, recoverDraft, document, title, setTitle, saveState, error, setError, applyDocument, queueAutosave, flushAutosave };
}
