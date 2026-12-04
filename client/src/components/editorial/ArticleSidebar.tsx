import { useEffect, useState } from "react";

import { listDocuments } from "../../api/documents";
import type { DocumentSummary } from "../../types/document";

export function ArticleSidebar({ currentId, onNavigate, onCreate }: {
  currentId: string;
  onNavigate: (path: string) => void;
  onCreate: () => void;
}) {
  const [articles, setArticles] = useState<DocumentSummary[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listDocuments().then(({ documents }) => {
      if (active) setArticles(documents);
    }).catch((error: Error) => {
      if (active) setError(error.message);
    });
    return () => { active = false; };
  }, []);

  const filtered = articles.filter((article) => !article.archived &&
    article.title.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru")));

  return <>
    <nav aria-label="Editorial Studio">
      <button type="button" onClick={() => onNavigate("/")}>Библиотека</button>
      <button type="button" onClick={() => onNavigate("/editorial")}>Моя редакция</button>
      <button type="button" onClick={onCreate}>Новая статья</button>
    </nav>
    <input type="search" aria-label="Поиск статей" placeholder="Поиск статей" value={query} onChange={({ target }) => setQuery(target.value)} />
    {error && <p className="editorial-error" role="alert">{error}</p>}
    <ul className="editorial-card-list">
      {filtered.map(({ id, title }) => <li key={id}>
        <button type="button" aria-current={id === currentId ? "page" : undefined}
          onClick={() => onNavigate(`/doc/${id}`)}>{title}</button>
      </li>)}
    </ul>
  </>;
}
