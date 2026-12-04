import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import type { SaveState } from "../../types/document";
import {
  IconCloudDone,
} from "../icons/DocsIcons";

interface MenuAction {
  label: string;
  shortcut?: string;
  onClick: () => void;
}

interface DocsEditorChromeProps {
  title: string;
  saveState: SaveState;
  onTitleChange: (value: string) => void;
  onSaveDraft: () => void;
  onOpenFile: () => void;
  onSaveAsDocx: () => void;
  onExportPdf: () => void;
  onPrintPreview: () => void;
  onOpenMargins: () => void;
  onNewDocument: () => void;
  onOpenHome: () => void;
  toolbar: ReactNode;
  focusMode: boolean;
  onExportText: (format: "txt" | "json") => void;
  onToggleFocus: () => void;
}

function saveLabel(state: SaveState): string {
  switch (state) {
    case "autosaving":
      return "Сохранение…";
    case "autosaved":
      return "Сохранено на этом Mac";
    case "dirty":
      return "Есть несохранённые изменения";
    case "error":
      return "Ошибка сохранения";
    default:
      return "Черновик";
  }
}

export function DocsEditorChrome({
  title,
  saveState,
  onTitleChange,
  onSaveDraft,
  onOpenFile,
  onSaveAsDocx,
  onExportPdf,
  onPrintPreview,
  onOpenMargins,
  onNewDocument,
  onOpenHome,
  toolbar,
  focusMode,
  onExportText,
  onToggleFocus,
}: DocsEditorChromeProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    }

    window.addEventListener("mousedown", handleClick);
    return () => window.removeEventListener("mousedown", handleClick);
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }

      const key = event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
      if (key === "s" && event.shiftKey) {
        event.preventDefault();
        onSaveAsDocx();
      } else if (key === "s") {
        event.preventDefault();
        onSaveDraft();
      } else if (key === "o") {
        event.preventDefault();
        onOpenFile();
      } else if (key === "p") {
        event.preventDefault();
        onPrintPreview();
      } else if (key === "n") {
        event.preventDefault();
        onNewDocument();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onNewDocument, onOpenFile, onPrintPreview, onSaveAsDocx, onSaveDraft]);

  const fileActions: MenuAction[] = [
    { label: "Новая статья", shortcut: "Ctrl+N", onClick: onNewDocument },
    { label: "Импортировать…", shortcut: "Ctrl+O", onClick: onOpenFile },
    { label: "Сохранить", shortcut: "Ctrl+S", onClick: onSaveDraft },
    { label: "Сохранить DOCX…", shortcut: "Ctrl+Shift+S", onClick: onSaveAsDocx },
    { label: "Экспорт PDF…", onClick: onExportPdf },
    { label: "Экспорт TXT…", onClick: () => onExportText("txt") },
    { label: "Экспорт статьи (JSON)…", onClick: () => onExportText("json") },
    { label: "Предпросмотр печати", shortcut: "Ctrl+P", onClick: onPrintPreview },
  ];

  const formatActions: MenuAction[] = [
    { label: "Поля страницы…", onClick: onOpenMargins },
  ];

  const menus = [
    { name: "Файл", actions: fileActions },
    { name: "Формат", actions: formatActions },
  ];

  return (
    <div className="docs-editor-chrome" ref={menuRef}>
      <div className="docs-title-bar">
        <div className="docs-title-bar-left">
          <button className="docs-secondary-action" onClick={onOpenHome} type="button">Мои статьи</button>
          <input
            className="docs-doc-title"
            onChange={(event) => onTitleChange(event.target.value)}
            aria-label="Название статьи"
            maxLength={200}
            placeholder="Без названия"
            value={title}
          />
          <div className={`docs-cloud-status ${saveState}`} role="status" aria-label={saveLabel(saveState)} title={saveLabel(saveState)}>
            <IconCloudDone />
          </div>
        </div>

        <div className="docs-title-bar-right">
          <button aria-pressed={focusMode} className="docs-secondary-action article-focus-toggle" onClick={onToggleFocus} type="button">
            Фокус
          </button>
          <button className="docs-secondary-action" onClick={onSaveDraft} type="button">
            Сохранить
          </button>
          <button className="docs-secondary-action" onClick={onSaveAsDocx} type="button">
            Сохранить DOCX
          </button>
          <button className="docs-share-button" onClick={onExportPdf} type="button">
            Экспорт PDF
          </button>
        </div>
      </div>

      <nav aria-label="Меню редактора" className="docs-menu-bar">
        {menus.map((menu) => (
          <div className="docs-menu-wrap" key={menu.name}>
            <button
              className={openMenu === menu.name ? "docs-menu-item active" : "docs-menu-item"}
              onClick={() => setOpenMenu((current) => (current === menu.name ? null : menu.name))}
              type="button"
            >
              {menu.name}
            </button>
            {openMenu === menu.name && menu.actions.length > 0 ? (
              <div className="docs-menu-dropdown">
                {menu.actions.map((action) => (
                  <button
                    className="docs-menu-dropdown-item"
                    key={action.label}
                    onClick={() => {
                      action.onClick();
                      setOpenMenu(null);
                    }}
                    type="button"
                  >
                    <span>{action.label}</span>
                    {action.shortcut ? <span className="docs-menu-shortcut">{navigator.platform.startsWith("Mac") ? action.shortcut.replace("Ctrl+", "⌘").replace("Shift+", "⇧") : action.shortcut}</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </nav>

      {toolbar}
    </div>
  );
}
