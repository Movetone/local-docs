import { useCallback, useEffect, useRef, useState } from "react";

import { updateDocument } from "../api/documents";
import { type DocumentRecord, type PageMargins, type SaveState } from "../types/document";

const AUTOSAVE_DEBOUNCE_MS = 800;

interface PendingUpdates {
  title?: string;
  content?: Record<string, unknown>;
  margins?: PageMargins;
}

export function useDocumentPersistence(documentId: string | undefined, onTitleSaved?: (title: string) => void) {
  const [document, setDocument] = useState<DocumentRecord | null>(null);
  const [title, setTitleInput] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const debounceTimer = useRef<number | undefined>(undefined);
  const pending = useRef<PendingUpdates>({});
  const saving = useRef<Promise<void> | undefined>(undefined);
  const titleSaved = useRef(onTitleSaved);
  titleSaved.current = onTitleSaved;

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

        try {
          const { document: saved } = await updateDocument(documentId, updates);
          setDocument((current) => current && { ...current, updatedAt: saved.updatedAt });
          if (updates.title !== undefined) {
            titleSaved.current?.(saved.title);
          }
        } catch (saveError) {
          pending.current = { ...updates, ...pending.current };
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
  }, [documentId]);

  const queueAutosave = useCallback((updates: PendingUpdates, immediate = false): Promise<void> => {
    pending.current = { ...pending.current, ...updates };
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
  }, [flushAutosave]);

  const setTitle = useCallback((value: string) => {
    setTitleInput(value);
    void queueAutosave({ title: value.trim() || "Без названия" });
  }, [queueAutosave]);

  useEffect(() => () => {
    void flushAutosave().catch(() => undefined);
  }, [flushAutosave]);

  return { document, title, setTitle, saveState, error, setError, applyDocument, queueAutosave, flushAutosave };
}
