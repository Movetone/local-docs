import JSZip from "jszip";

import type { Settings } from "../../../src/types/editorial";
import { saveFileToDisk } from "./fileAccess";

export async function exportEditorialSkill(settings: Settings) {
  const { profile, versions } = settings;
  const zip = new JSZip();
  zip.file("SKILL.md", [
    "# Редакционный профиль",
    "",
    "Применяйте требования издания и авторский профиль к текущему жанру и материалу.",
    "Сохраняйте цитаты и названия брендов. Помечайте факты, для которых нет подтверждения.",
    "",
    "- profiles/author.md — авторский стиль",
    "- profiles/magazine.md — требования журнала",
    "- genres/guide.md — жанры",
    "- actions/prompts.md — команды",
    "- rules/stop-words.txt — стоп-слова",
    "- knowledge/dictionary.txt — словарь и исключения",
    "- examples/reference.md — образцы и примеры",
    "- config/profile.json — настройки и история",
  ].join("\n"));
  zip.file("profiles/author.md", profile.author);
  zip.file("profiles/magazine.md", profile.magazine);
  zip.file("genres/guide.md", profile.genres);
  zip.file("actions/prompts.md", profile.actions);
  zip.file("rules/stop-words.txt", profile.stopWords);
  zip.file("knowledge/dictionary.txt", profile.dictionary);
  zip.file("examples/reference.md", profile.examples);
  zip.file("evaluation/checklist.md", "# Проверка результата\n\n- Факты и ссылки можно подтвердить.\n- Цитаты воспроизведены точно.\n- Текст соблюдает авторский профиль и требования журнала.\n");
  zip.file("config/profile.json", JSON.stringify({ schemaVersion: 1, profile, versions }, null, 2));
  const data = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
  return saveFileToDisk({ data, defaultName: "editorial-skill.zip" });
}
