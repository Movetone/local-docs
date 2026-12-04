# Editorial Studio — аудит основы

## Решение

За основу взят [Local Docs](https://github.com/gabecodez/local-docs/tree/e296072169cd2daf64f1a085e477c590e939b677) под MIT. Сохраняем React, Electron, Express, Tiptap и форматы исходного проекта. Для одного редактора текущего JSON-хранилища хватает для первого среза. Повторно оценим хранилище при добавлении истории версий, чатов и вложений. GitHub-форк создан в [Movetone/local-docs](https://github.com/Movetone/local-docs), исходная ветка разработки находится в локальном репозитории.

В lock-файле Electron 36.9.5, Electron Builder 26.8.1, Tiptap 2.27.2, Express 5.2.1, Mammoth 1.12.0 и docx 9.6.1. Первый замер npm audit исходного lock-файла нашёл 44 записи, в том числе 31 высокой и 5 критической серьёзности. Перед beta нужно обновить Electron и проверить остальные зависимости по областям использования. Vite собирает крупный JS-бандл около 2,5 МБ до сжатия.

## Карта переиспользования

| Проект и ревизия | Файлы и пакеты | Лицензия и совместимость | Решение и объём адаптации |
| --- | --- | --- | --- |
| [Local Docs · e296072](https://github.com/gabecodez/local-docs/tree/e296072169cd2daf64f1a085e477c590e939b677) | `client/src/components/RichTextEditor.tsx`, `client/src/utils/{importDocument,exportDocument,tiptapToDocx}.ts`, `src/services/documentStore.ts`, `electron/` | MIT, Tiptap 2 и Electron | Переиспользуем редактор, экспорт, native IPC и формат документа. Понадобились исправления preload, маршрута Express и гонок сохранения. |
| [CoNote · 112c55c](https://github.com/DevinoSolutions/CoNote/tree/112c55cd9ca84544b560ce5a21038b338ec67190) | `conote-demo/src/components/{AgentChatPanel,EditWithAiPanel,ProofreadPanel}.tsx`, `packages/ai-toolkit/src/streaming-reveal.ts` | Корневая MIT, другая ветка API Tiptap | Сценарии взаимодействия и потоковой визуализации. Прямой перенос AI Toolkit потребует значительной адаптации. |
| [Lexicon · 24a4833](https://github.com/zesks/lexicon/tree/24a4833a9e4ffd56fa7f26c342a2843bcf704494) | `frontend/src/{ReviewPanel,DictionaryPanel,SuggestionCard}.jsx` | MIT, JSX-интерфейс | Использовать как ориентир для панели проверок и словаря. Средняя адаптация интерфейса и модели замечаний. |
| [Manuscript AI · 2bb1a20](https://github.com/dzyla/manuscriptAI/tree/2bb1a20155d856cbffa583acb4c7b37740a631ca) | `src/components/panels/ReviewPanel.tsx`, `src/stores/useSourceStore.ts`, `scripts/eval/review/` | Лицензия на код в дереве не найдена | Изучить сценарии рецензирования, связи с источниками и подход к оценке. Реализацию не копируем. |
| [Coredot · 1f510ea](https://github.com/CoreDotToday/coredoteditor/tree/1f510ea9e918132e97e68d821672bea7da0b20ab) | `src/app/api/proposals/[id]/apply/route.ts`, `src/components/ai/ProposalRedline.tsx`, `src/features/ai/provider-adapters.ts` | MIT, Next.js и другой серверный слой | Берём за ориентир проверку базовой ревизии при применении предложения. Прямой перенос связан с адаптацией авторизации и хранения. |
| [Emend](https://github.com/amittam104/emend) | Указанный репозиторий недоступен | SHA и лицензия не установлены | Исключён из выбора до появления доступной ссылки. |
| [Suggestion Editor · 2d1aab4](https://github.com/mawnir/tiptap-suggestion-editor/tree/2d1aab4119bdf04a564b452b60473450984d72b4) | `src/components/Editor/extensions/SuggestionExtension.ts` | Лицензия на код в дереве не найдена | Только ориентир для UX предложений. |
| [Track Changes · 753eef7](https://github.com/sungkhum/tiptap-track-changes/tree/753eef717f7ffaed0cb0e451ecb8b93f5ddaca22) | `src/index.ts`, `src/suggest-mode-plugin.ts` | MIT, peer dependencies Tiptap 2 и 3 | Поддерживает режим записи правок. Для предложений AI понадобилась бы отдельная проверка ревизии. В MVP не подключаем. |
| [LanguageTool · 2cd4f33](https://github.com/languagetool-org/languagetool/tree/2cd4f33e8cbf3b234c00f4ca5ec96d22edf6bb83) | `languagetool-language-modules/ru`, `languagetool-server` | Корневая LGPL 2.1, Java и отдельные условия для словарей | Кандидат для отдельного адаптера проверки русского языка. Интеграция через HTTP потребует тестов качества и решения о локальном процессе. |

Доноры проверены по исходникам на зафиксированных ревизиях. Их запуск и функциональные возможности ещё не подтверждены.

### Механизм AI-правок

Используем одно локальное предложение с базовой ревизией, позициями Tiptap, исходным текстом и заменой. Превью строится отдельно от документа. При принятии редактор проверяет ревизию и совпадение текста, затем применяет замену одной транзакцией ProseMirror, чтобы сохранить undo. Отклонение меняет только статус предложения. Изменение документа после создания предложения требует повторной проверки и при несовпадении блокирует применение. Текущий срез фиксирует решение для этапа AI.

## Хранение и границы первого среза

- Канонический документ остаётся JSON Tiptap. Старые файлы с UUID открываются без миграции. Архив использует необязательное поле `archived`.
- Изменения одной статьи выполняются последовательно в рамках процесса. Обновление записывает новый файл во временный путь рядом с основным, синхронизирует файл и переименовывает его. Предыдущий снимок хранится рядом с расширением `.json.bak`. Если основной JSON повреждён, чтение использует последний доступный снимок.
- Резервный снимок покрывает последнюю запись. Правки в интервале debounce могут потеряться при аварийном завершении до отправки на диск. История версий, восстановление несохранённого ввода и согласованный backup перед обновлением остаются отдельными задачами.
- Режим фокуса и оформление библиотеки предварительные. В рабочей папке был только план разработки. Исследование, ответы Насти и редакционные примеры пока не получены.
- Совместимость с Apple Pages остаётся отдельной проверкой. На используемом Mac приложение Pages не установлено. DOCX-тест сравнивает кириллический текст после чтения экспортированного файла и повторного импорта в Tiptap.

## Результаты первого прогона

На macOS arm64 прошли typecheck, production-сборка, два теста хранилища и smoke-тест собранного приложения. Smoke проверил автосохранение с повторным запуском, поиск, архив с восстановлением, режим фокуса, кириллицу, undo/redo, импорт и экспорт DOCX, генерацию PDF через Electron. Проверка PDF подтвердила сигнатуру и размер файла. Разметку PDF и открытие DOCX в Pages нужно проверить отдельно.

GitHub Actions повторяет проверку типов, тесты, сборку и smoke собранного macOS-приложения. Рабочая сборка локальная, без Developer ID и notarization. Workflow ещё не запускался в GitHub.
