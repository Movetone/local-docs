import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { createDocument, listDocuments, updateDocument } from "../api/documents";
import { UpdatesPanel } from "../components/editorial/UpdatesPanel";
import type { DocumentSummary } from "../types/document";

const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "medium", timeStyle: "short" });

export function HomePage() {
  const navigate = useNavigate();
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showArchive, setShowArchive] = useState(false);

  useEffect(() => {
    let active = true;
    listDocuments()
      .then(({ documents }) => {
        if (active) {
          setDocuments(documents);
          void window.electronAPI?.confirmStart().catch((error: Error) => setError(error.message));
        }
      })
      .catch((error: Error) => { if (active) setError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function createArticle() {
    setCreating(true);
    setError(null);
    try {
      const { document } = await createDocument("Без названия");
      navigate(`/doc/${document.id}`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось создать статью");
    } finally {
      setCreating(false);
    }
  }

  async function moveArticle(article: DocumentSummary) {
    setMoving(article.id);
    setError(null);
    try {
      const { document } = await updateDocument(article.id, { archived: !article.archived });
      setDocuments((current) => [document, ...current.filter(({ id }) => id !== article.id)]);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось переместить статью");
    } finally {
      setMoving(null);
    }
  }

  const filtered = documents.filter((article) =>
    Boolean(article.archived) === showArchive &&
    article.title.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru")),
  );

  return (
    <main className="article-library">
      <aside className="article-library-sidebar" aria-label="Разделы библиотеки">
        <div className="article-library-brand">Editorial Studio</div>
        <Link to="/editorial">Моя редакция</Link>
        <button type="button" aria-pressed={!showArchive} onClick={() => setShowArchive(false)}>Мои статьи</button>
        <button type="button" aria-pressed={showArchive} onClick={() => setShowArchive(true)}>Архив</button>
      </aside>
      <section className="article-library-content">
        <header className="article-library-header">
          <h1>{showArchive ? "Архив" : "Мои статьи"}</h1>
          <button className="article-library-create" type="button" disabled={creating} onClick={() => void createArticle()}>
            Новая статья
          </button>
        </header>
        <UpdatesPanel compact />
        <input aria-label="Поиск по названию" className="article-library-search" type="search"
          placeholder="Поиск по названию" value={query} onChange={(event) => setQuery(event.target.value)} />
        {error && <div className="docs-banner error" role="alert">{error}</div>}
        {loading && <p className="docs-muted" role="status">Загрузка статей…</p>}
        {!loading && !error && !filtered.length && (
          <p className="docs-muted">{query.trim() ? "Статьи не найдены" : showArchive ? "Архив пуст" : "У вас пока нет статей"}</p>
        )}
        <ul className="article-library-list">
          {filtered.map((article) => (
            <li key={article.id}>
              <Link to={`/doc/${article.id}`}>
                <span>{article.title}</span>
                <time dateTime={article.updatedAt}>{dateFormat.format(new Date(article.updatedAt))}</time>
              </Link>
              <button type="button" disabled={moving !== null} onClick={() => void moveArticle(article)}>
                {article.archived ? "Восстановить" : "В архив"}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
