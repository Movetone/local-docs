import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import type { Settings } from "../../../src/types/editorial";
import { checkpoint, getDocument, getSettings, importDocument, updateDocument } from "../api/documents";
import { useRegisterFlush } from "../App";
import { ArticlePanel } from "../components/editorial/ArticlePanel";
import { ArticleSidebar } from "../components/editorial/ArticleSidebar";
import { MarginsDialog } from "../components/MarginsDialog";
import { PrintPreviewModal } from "../components/PrintPreviewModal";
import { RichTextEditor } from "../components/RichTextEditor";
import { useOpenDocuments } from "../context/OpenDocumentsContext";
import { useDocumentPersistence } from "../hooks/useDocumentPersistence";
import { exportDocumentToPdf, saveDocumentAsDocx } from "../utils/exportDocument";
import { openFileFromDisk, saveFileToDisk } from "../utils/fileAccess";
import { importDocumentFromFile } from "../utils/importDocument";
import { printDocument } from "../utils/printDocument";

export function DocumentEditorPage() {
  const { id } = useParams();
  return <ArticleEditor key={id} id={id} />;
}

function ArticleEditor({ id }: { id?: string }) {
  const navigate = useNavigate();
  const { openDocument, updateTabTitle, createTab } = useOpenDocuments();
  const [loading, setLoading] = useState(true);
  const [showMargins, setShowMargins] = useState(false);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [settings, setSettings] = useState<Settings>();
  const [showSidebar, setShowSidebar] = useState(false);
  const [showPanel, setShowPanel] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [editorGeneration, setEditorGeneration] = useState(0);
  const [restoring, setRestoring] = useState(false);

  const {
    document,
    title,
    setTitle,
    saveState,
    error,
    setError,
    applyDocument,
    applyMetadata,
    recoverDraft,
    queueAutosave,
    flushAutosave,
  } = useDocumentPersistence(id, (savedTitle) => {
    if (id) {
      updateTabTitle(id, savedTitle);
    }
  });

  const registerFlush = useRegisterFlush();
  useEffect(() => registerFlush(flushAutosave), [registerFlush, flushAutosave]);

  useEffect(() => {
    if (!id) {
      setError("Document id is missing");
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadDocument() {
      try {
        setLoading(true);
        setError(null);
        const response = await getDocument(id as string);
        if (!cancelled) {
          recoverDraft(response.document);
          openDocument({ id: response.document.id, title: response.document.title });
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Failed to load document");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadDocument();

    return () => {
      cancelled = true;
    };
  }, [recoverDraft, id, openDocument, setError]);

  useEffect(() => {
    let active = true;
    getSettings().then((settings) => { if (active) setSettings(settings); })
      .catch((error: Error) => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [setError]);

  const navigateAfterSave = useCallback((route: string) => {
    void flushAutosave().then(() => navigate(route)).catch(() => undefined);
  }, [flushAutosave, navigate]);

  const createAfterSave = () => {
    void flushAutosave().then(createTab).catch((error: Error) => setError(error.message));
  };

  const buildSnapshot = useCallback(() => {
    if (!document || !editorRef.current) {
      return null;
    }

    return {
      ...document,
      title: title.trim() || "Без названия",
      content: editorRef.current.getJSON() as Record<string, unknown>,
    };
  }, [document, title]);

  const handleContentUpdate = useCallback(
    (content: Record<string, unknown>) => {
      queueAutosave({ content });
    },
    [queueAutosave],
  );

  const handleSaveDraft = useCallback(async () => {
    await flushAutosave();
  }, [flushAutosave]);

  const handleOpenFile = useCallback(async () => {
    try {
      await flushAutosave();
      setError(null);
      const picked = await openFileFromDisk({
        filters: [
          { name: "Word documents", extensions: ["docx"] },
          { name: "Local Docs JSON", extensions: ["json"] },
        ],
      });

      if (picked.canceled || !picked.data) {
        return;
      }

      const imported = await importDocumentFromFile(
        picked.data,
        picked.filePath ?? "document.docx",
      );
      const { document } = await importDocument(imported);
      navigate(`/doc/${document.id}`);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Failed to open file");
    }
  }, [flushAutosave, navigate, setError]);

  const handleSaveAsDocx = useCallback(async () => {
    const snapshot = buildSnapshot();
    if (!snapshot) {
      return;
    }

    try {
      setError(null);
      await handleSaveDraft();
      const result = await saveDocumentAsDocx(snapshot);

      if (!result.canceled) {
        setStatusMessage(result.filePath ? `Saved DOCX to ${result.filePath}` : "DOCX downloaded");
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save DOCX");
    }
  }, [buildSnapshot, handleSaveDraft, setError]);

  const handleExportPdf = useCallback(async () => {
    const snapshot = buildSnapshot();

    if (!snapshot) {
      return;
    }

    try {
      setError(null);
      await handleSaveDraft();
      const result = await exportDocumentToPdf(snapshot);

      if (!result.canceled) {
        setStatusMessage(
          result.filePath ? `Exported PDF to ${result.filePath}` : "PDF downloaded",
        );
      }
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Failed to export PDF");
    }
  }, [buildSnapshot, handleSaveDraft, setError]);

  const handlePrint = useCallback(async () => {
    const snapshot = buildSnapshot();

    if (!snapshot) {
      return;
    }

    await printDocument({
      title: snapshot.title,
      content: snapshot.content,
      margins: snapshot.margins,
    });
  }, [buildSnapshot]);

  const handleEditorReady = useCallback((editor: Editor) => {
    editorRef.current = editor;
    setEditor(editor);
  }, []);

  useEffect(() => {
    if (!statusMessage) {
      return;
    }

    const timer = window.setTimeout(() => setStatusMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  if (loading) {
    return <div className="docs-editor-loading">Загрузка статьи…</div>;
  }

  if (error && !document) {
    return (
      <div className="docs-error-page">
        <div className="docs-banner error">{error}</div>
        <Link className="docs-text-link" to="/">
          Мои статьи
        </Link>
      </div>
    );
  }

  if (!document || !id) {
    return null;
  }

  const exportSnapshot = buildSnapshot();

  return (
    <div className="docs-editor-page">
      {error ? <div className="docs-banner error docs-floating-banner">{error}</div> : null}
      {statusMessage ? (
        <div className="docs-banner docs-floating-banner docs-status-banner">{statusMessage}</div>
      ) : null}
      <div className={focusMode ? "article-workspace article-workspace-focus" : "article-workspace"}
        data-sidebar={showSidebar} data-panel={showPanel}>
        {showSidebar && !focusMode && <aside className="article-sidebar" aria-label="Список статей">
          <ArticleSidebar currentId={id} onNavigate={navigateAfterSave} onCreate={createAfterSave} />
        </aside>}
        <div className="article-workspace-editor">
          {!focusMode && <nav className="article-workspace-nav" aria-label="Рабочая область">
            <button type="button" aria-pressed={showSidebar} onClick={() => setShowSidebar((current) => !current)}>Список статей</button>
            <span>Редактор</span>
            <button type="button" aria-pressed={showPanel} onClick={() => setShowPanel((current) => !current)}>Панели статьи</button>
          </nav>}
          <RichTextEditor
            key={editorGeneration}
            content={document.content}
            documentId={document.id}
            editable={!restoring}
            focusMode={focusMode}
            onToggleFocus={() => setFocusMode((current) => !current)}
            onExportText={(format) => {
              const snapshot = buildSnapshot();
              if (!snapshot) return;
              void (async () => {
                await flushAutosave();
                const body = format === "json"
                  ? JSON.stringify((await getDocument(id)).document, null, 2)
                  : editorRef.current?.getText({ blockSeparator: "\n\n" }) ?? "";
                const name = snapshot.title.replace(/[<>:"/\\|?*]/g, "").trim() || "Статья";
                const { canceled } = await saveFileToDisk({ data: new TextEncoder().encode(body).buffer, defaultName: `${name}.${format}` });
                if (!canceled) setStatusMessage("Статья экспортирована");
              })().catch((error: Error) => setError(error.message));
            }}
            margins={document.margins}
            onEditorReady={handleEditorReady}
            onExportPdf={() => void handleExportPdf()}
            onNewDocument={createAfterSave}
            onOpenFile={() => void handleOpenFile()}
            onOpenHome={() => navigateAfterSave("/")}
            onOpenMargins={() => setShowMargins(true)}
            onPrintPreview={() => setShowPrintPreview(true)}
            onSaveAsDocx={() => void handleSaveAsDocx()}
            onSaveDraft={() => void handleSaveDraft().catch(() => undefined)}
            onTitleChange={(value) => { if (!restoring) setTitle(value); }}
            onUpdate={handleContentUpdate}
            saveState={saveState}
            title={title}
          />
        </div>
        <aside className="article-panel" aria-label="Материалы статьи" hidden={!showPanel || focusMode}>
          <ArticlePanel article={document} editor={editor} settings={settings}
            onPrintPreview={() => setShowPrintPreview(true)}
            onCheckpoint={async (revisionId) => {
              if (revisionId) {
                setRestoring(true);
                editorRef.current?.setEditable(false);
              }
              try {
                await flushAutosave();
                const { document: saved } = await checkpoint(id, revisionId);
                if (revisionId) {
                  setEditor(null);
                  editorRef.current = null;
                  applyDocument(saved);
                  updateTabTitle(id, saved.title);
                  setEditorGeneration((generation) => generation + 1);
                } else {
                  applyMetadata(saved);
                }
              } finally {
                setRestoring(false);
                editorRef.current?.setEditable(true);
              }
            }}
            onSources={async (sources) => {
              const { document: saved } = await updateDocument(id, { sources });
              applyMetadata(saved);
            }}
            onDetails={async (details) => {
              const { document: saved } = await updateDocument(id, { details });
              applyMetadata(saved);
            }}
          />
        </aside>
      </div>

      {showMargins ? (
        <MarginsDialog
          margins={document.margins}
          onClose={() => setShowMargins(false)}
          onSave={(margins) => queueAutosave({ margins }, true)}
        />
      ) : null}

      {showPrintPreview && exportSnapshot ? (
        <PrintPreviewModal
          content={exportSnapshot.content}
          margins={exportSnapshot.margins}
          onClose={() => setShowPrintPreview(false)}
          onPrint={() => void handlePrint()}
          title={exportSnapshot.title}
        />
      ) : null}
    </div>
  );
}
