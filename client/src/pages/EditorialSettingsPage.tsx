import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { ruleKeys, type Profile, type Rule, type RuleKey, type Settings } from "../../../src/types/editorial";
import { getSettings, putSettings } from "../api/documents";
import { UpdatesPanel } from "../components/editorial/UpdatesPanel";
import { exportEditorialSkill } from "../utils/exportEditorialSkill";

const profileFields = {
  author: "Авторский стиль",
  magazine: "Требования журнала",
  genres: "Жанры и их требования",
  actions: "Команды и промпты",
  examples: "Эталонные фрагменты и примеры до и после",
  dictionary: "Словарь и исключения (по одному на строку)",
  stopWords: "Стоп-слова и обороты (по одному на строку)",
} satisfies Record<Exclude<keyof Profile, "checks" | "rules" | "sentenceLength">, string>;

const checkerLabels = {
  repeated: "Повтор слов", typography: "Типографика", spacing: "Пробелы", length: "Длинные предложения",
};

const ruleLabels = { stopWords: "Стоп-слова", ...checkerLabels };
const blankRule: Rule = {
  name: "", category: "", enabled: true, genre: "", severity: "Замечание", exceptions: "", examples: "", instruction: "",
};

export function EditorialSettingsPage() {
  const [settings, setSettings] = useState<Settings>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getSettings().then((data) => { if (active) setSettings(data); })
      .catch((error: Error) => { if (active) setError(error.message); });
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Операция не выполнена");
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    void run(async () => {
      setSettings(await putSettings(settings));
      setNotice("Настройки сохранены");
    });
  }

  return (
    <main className="article-library">
      <aside className="article-library-sidebar">
        <div className="article-library-brand">Editorial Studio</div>
        <Link to="/">Мои статьи</Link>
        <Link to="/editorial" aria-current="page">Моя редакция</Link>
      </aside>
      <section className="article-library-content editorial-settings">
        <h1>Моя редакция</h1>
        {error && <div className="docs-banner error" role="alert">{error}</div>}
        {notice && <p role="status">{notice}</p>}
        {!settings && !error && <p role="status">Загрузка…</p>}
        {settings && (
          <form onSubmit={save}>
            <fieldset disabled={busy}>
              <legend>Редакционный профиль</legend>
              {Object.entries(profileFields).map(([key, label]) => {
                const field = key as keyof typeof profileFields;
                return <label key={key}>{label}
                  <textarea rows={4} value={settings.profile[field]} onChange={({ target }) =>
                    setSettings({ ...settings, profile: { ...settings.profile, [field]: target.value } })} />
                </label>;
              })}
            </fieldset>
            <fieldset disabled={busy}>
              <legend>Проверки</legend>
              {Object.entries(checkerLabels).map(([key, label]) => {
                const check = key as keyof typeof checkerLabels;
                const { profile } = settings;
                return <label key={key} className="editorial-checkbox">
                  <input type="checkbox" checked={profile.checks[check]} onChange={({ target }) =>
                    setSettings({ ...settings, profile: { ...profile, checks: { ...profile.checks, [check]: target.checked } } })} />
                  {label}</label>;
              })}
              <label>Максимум слов в предложении
                <input type="number" min={8} max={120} value={settings.profile.sentenceLength ?? 32}
                  onChange={({ target }) => setSettings({ ...settings, profile: {
                    ...settings.profile, sentenceLength: target.value ? Number(target.value) : undefined,
                  } })} />
              </label>
              <details>
                <summary>Параметры правил</summary>
                {ruleKeys.map((ruleKey: RuleKey) => {
                  const rule = settings.profile.rules?.[ruleKey] ?? blankRule;
                  const change = (fields: Partial<Rule>) => setSettings({ ...settings, profile: { ...settings.profile, rules: {
                    ...settings.profile.rules, [ruleKey]: { ...rule, ...fields },
                  } } });
                  return <details key={ruleKey}>
                    <summary>{ruleLabels[ruleKey]}</summary>
                    <label className="editorial-checkbox"><input type="checkbox" checked={rule.enabled}
                      onChange={({ target }) => change({ enabled: target.checked })} />Применять правило</label>
                    <label>Название<input maxLength={100} value={rule.name}
                      onChange={({ target }) => change({ name: target.value })} /></label>
                    <label>Категория<input maxLength={100} value={rule.category}
                      onChange={({ target }) => change({ category: target.value })} /></label>
                    <label>Только для жанра<input maxLength={100} value={rule.genre}
                      onChange={({ target }) => change({ genre: target.value })} /></label>
                    <label>Строгость<select value={rule.severity}
                      onChange={({ target }) => change({ severity: target.value === "Важно" ? "Важно" : "Замечание" })}>
                      <option>Замечание</option><option>Важно</option>
                    </select></label>
                    <label>Исключения по одному на строку<textarea maxLength={2000} rows={2} value={rule.exceptions}
                      onChange={({ target }) => change({ exceptions: target.value })} /></label>
                    <label>Примеры<textarea maxLength={4000} rows={2} value={rule.examples}
                      onChange={({ target }) => change({ examples: target.value })} /></label>
                    <label>Инструкция для AI<textarea maxLength={2000} rows={2} value={rule.instruction}
                      onChange={({ target }) => change({ instruction: target.value })} /></label>
                  </details>;
                })}
              </details>
              <label className="editorial-checkbox"><input type="checkbox" checked={settings.languageTool}
                onChange={({ target }) => setSettings({ ...settings, languageTool: target.checked })} />
                LanguageTool на 127.0.0.1:8081</label>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>AI-провайдер</legend>
              <label>Провайдер
                <select value={settings.provider} onChange={({ target }) =>
                  setSettings({ ...settings, provider: target.value === "openai" ? "openai" : "ollama", model: "" })}>
                  <option value="ollama">Ollama на этом Mac</option>
                  <option value="openai">OpenAI API</option>
                </select>
              </label>
              <label>Модель
                <input maxLength={100} value={settings.model} onChange={({ target }) =>
                  setSettings({ ...settings, model: target.value })} />
              </label>
              {settings.provider === "openai" ? (
                <>
                  <label>Ключ OpenAI API
                    <input type="password" autoComplete="off" value={key} onChange={({ target }) => setKey(target.value)} />
                  </label>
                  <div className="editorial-actions">
                    <button type="button" disabled={!key.trim() || !window.electronAPI} onClick={() => void run(async () => {
                      await window.electronAPI?.storeKey(key);
                      setKey("");
                      setNotice("Ключ сохранён в защищённом хранилище macOS");
                    })}>Сохранить ключ</button>
                    <button type="button" disabled={!window.electronAPI} onClick={() => void run(async () => {
                      await window.electronAPI?.storeKey("");
                      setKey("");
                      setNotice("Ключ удалён");
                    })}>Удалить ключ</button>
                  </div>
                </>
              ) : <p>Укажите имя установленной локальной модели. Для полностью автономной работы отключите облачные функции Ollama.</p>}
            </fieldset>
            <div className="editorial-actions">
              <button className="article-library-create" type="submit" disabled={busy}>Сохранить настройки</button>
              <button type="button" disabled={busy} onClick={() => void run(async () => {
                const { canceled } = await exportEditorialSkill(settings);
                if (!canceled) setNotice("Редакционный профиль экспортирован");
              })}>Экспорт правил</button>
            </div>
            {settings.versions.length > 0 && <details>
              <summary>История правил</summary>
              <ul>
                {settings.versions.map(({ id, createdAt }) => <li key={id}>
                  {new Date(createdAt).toLocaleString("ru")}
                  <button type="button" disabled={busy} onClick={() => void run(async () => {
                    setSettings(await putSettings({ versionId: id }));
                    setNotice("Версия правил восстановлена");
                  })}>Восстановить</button>
                </li>)}
              </ul>
            </details>}
          </form>
        )}
        <UpdatesPanel />
      </section>
    </main>
  );
}
