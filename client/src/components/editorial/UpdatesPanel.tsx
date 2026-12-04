import { useEffect, useState } from "react";
import type { AppUpdateStatus } from "../../types/electron";

const phaseLabel = {
  disabled: "Канал обновлений для этой сборки не настроен",
  idle: "Готово к проверке обновлений",
  checking: "Проверка обновлений…",
  available: "Доступна новая версия",
  downloading: "Загрузка обновления…",
  ready: "Обновление загружено",
  installing: "Проверка резервной копии перед установкой…",
  error: "Ошибка обновления",
};

export function UpdatesPanel({ compact = false }: { compact?: boolean }) {
  const api = window.electronAPI;
  const [status, setStatus] = useState<AppUpdateStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    const stop = api?.onUpdateStatus(setStatus);
    void api?.updateStatus().then((value) => { if (active) setStatus(value); })
      .catch(() => { if (active) setError("Состояние обновлений недоступно"); });
    return () => { active = false; stop?.(); };
  }, [api]);

  if (!api || (compact && status?.phase !== "available" && status?.phase !== "ready")) return null;

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Операция не выполнена");
    } finally {
      setBusy(false);
    }
  }

  return <section className={compact ? "workspace-update-banner" : "editorial-updates"} aria-label="Обновления и восстановление">
    {!compact && <h2>Обновления и восстановление</h2>}
    {status && <p role="status">{status.message ?? phaseLabel[status.phase]} {status.version}</p>}
    {status?.notes && <details><summary>Что изменилось</summary><p>{status.notes}</p></details>}
    {typeof status?.progress === "number" && <progress aria-label="Загрузка обновления" max={100} value={status.progress} />}
    {error && <p role="alert" className="editorial-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="editorial-actions">
      {status?.phase === "available" && <button type="button" disabled={busy} onClick={() => void run(api.downloadUpdate)}>Скачать</button>}
      {status?.phase === "ready" && <button type="button" disabled={busy} onClick={() => void run(api.installUpdate)}>Сохранить и перезапустить</button>}
      {!compact && <>
        {status && !["disabled", "checking", "downloading", "installing", "ready"].includes(status.phase) && (
          <button type="button" disabled={busy} onClick={() => void run(api.checkUpdate)}>Проверить обновления</button>
        )}
        <button type="button" disabled={busy || status?.phase === "installing"} onClick={() => void run(async () => {
          await api.backup();
          setNotice("Проверенная резервная копия создана");
        })}>Создать резервную копию</button>
      </>}
    </div>
  </section>;
}
