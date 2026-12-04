import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import type { Profile, RuleKey } from "../../../src/types/editorial";

export interface Suggestion {
  from: number;
  to: number;
  original: string;
  replacement?: string;
  explanation: string;
}

const highlights = new PluginKey<DecorationSet>("editorialChecks");

export const EditorialChecks = Extension.create({
  name: "editorialChecks",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: highlights,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, previous) {
          const ranges = transaction.getMeta(highlights) as Suggestion[] | undefined;
          if (ranges) {
            return DecorationSet.create(transaction.doc, ranges.map(({ from, to, explanation }) =>
              Decoration.inline(from, to, { class: "editorial-highlight", title: explanation })));
          }
          return transaction.docChanged ? DecorationSet.empty : previous;
        },
      },
      props: { decorations: (state) => highlights.getState(state) },
    })];
  },
});

export function highlightFindings(editor: Editor, findings: Suggestion[]) {
  editor.view.dispatch(editor.state.tr.setMeta(highlights, findings));
}

export function applySuggestion(editor: Editor, base: string, item: Suggestion) {
  const doc = editor.state.doc;
  if (JSON.stringify(editor.getJSON()) !== base || item.from < 1 || item.to > doc.content.size ||
      item.from >= item.to || item.replacement === undefined ||
      !doc.resolve(item.from).sameParent(doc.resolve(item.to)) ||
      doc.textBetween(item.from, item.to) !== item.original) return false;

  const transaction = item.replacement
    ? editor.state.tr.replaceWith(item.from, item.to, editor.schema.text(item.replacement, doc.resolve(item.from).marksAcross(doc.resolve(item.to)) ?? []))
    : editor.state.tr.delete(item.from, item.to);
  editor.view.dispatch(transaction.scrollIntoView());
  editor.view.focus();
  return true;
}

export function checkArticle(editor: Editor, profile: Profile, genre = ""): Suggestion[] {
  const result: Suggestion[] = [];
  const dictionary = new Set(profile.dictionary.split("\n").map((value) => value.trim().toLocaleLowerCase("ru")).filter(Boolean));
  const stopWords = new Map<string, string[]>();
  for (const line of profile.stopWords.split("\n")) {
    const phrase = line.trim().toLocaleLowerCase("ru");
    const first = phrase.match(/^[\p{L}\p{N}]+(?:[-‑][\p{L}\p{N}]+)*/u)?.[0];
    if (!first || dictionary.has(phrase)) continue;
    const variants = stopWords.get(first) ?? [];
    variants.push(phrase);
    stopWords.set(first, variants);
  }

  editor.state.doc.descendants((node, pos) => {
    if (!node.isTextblock || node.type.spec.code || result.length >= 300) return;
    const text = node.textBetween(0, node.content.size, "", "\uFFFC");
    const add = (key: RuleKey, index: number, original: string, explanation: string, replacement?: string) => {
      const normalized = original.trim().toLocaleLowerCase("ru");
      const rule = profile.rules?.[key];
      const exceptions = rule?.exceptions.split("\n").map((line) => line.trim().toLocaleLowerCase("ru"));
      if (rule && (!rule.enabled || (rule.genre.trim() && rule.genre.trim().toLocaleLowerCase("ru") !== genre.trim().toLocaleLowerCase("ru")) ||
          exceptions?.includes(normalized))) return;
      const label = rule?.name || explanation;
      const description = [rule?.severity === "Важно" ? rule.severity : "", rule?.category, label].filter(Boolean).join(" · ");
      if (dictionary.has(normalized) || /[«»“”„"\uFFFC]/u.test(original) || result.length >= 300) return;
      const before = text.slice(0, index);
      if (before.split("«").length !== before.split("»").length || before.split('"').length % 2 === 0) return;
      const from = pos + index + 1;
      result.push({ from, to: from + original.length, original, explanation: description, replacement });
    };

    if (profile.checks.spacing) {
      for (const match of text.matchAll(/ {2,}| +(?=[,.;:!?])/gu)) {
        add("spacing", match.index, match[0], "Лишние пробелы", match[0].length > 1 && !/[,.;:!?]/u.test(text[match.index + match[0].length] ?? "") ? " " : "");
      }
    }
    if (profile.checks.typography) {
      for (const match of text.matchAll(/(?<=\s)-(?!-)(?=\s)|\.{3}(?!\.)/gu)) {
        add("typography", match.index, match[0], "Типографика", match[0] === "-" ? "—" : "…");
      }
    }
    if (profile.checks.length) {
      const max = profile.sentenceLength ?? 32;
      for (const match of text.matchAll(/[^.!?…]+[.!?…]?/gu)) {
        if (match[0].trim().split(/\s+/u).length > max) add("length", match.index, match[0], `Предложение длиннее ${max} слов`);
      }
    }

    const words = [...text.matchAll(/[\p{L}\p{N}]+(?:[-‑][\p{L}\p{N}]+)*/gu)];
    words.forEach((word, index) => {
      const previous = words[index - 1];
      if (profile.checks.repeated && previous &&
          word[0].toLocaleLowerCase("ru") === previous[0].toLocaleLowerCase("ru") &&
          /^\s+$/u.test(text.slice(previous.index + previous[0].length, word.index))) {
        add("repeated", previous.index + previous[0].length, text.slice(previous.index + previous[0].length, word.index + word[0].length), "Повтор слова", "");
      }
      for (const phrase of stopWords.get(word[0].toLocaleLowerCase("ru")) ?? []) {
        const selected = text.slice(word.index, word.index + phrase.length);
        if (selected.toLocaleLowerCase("ru") === phrase && !/[\p{L}\p{N}]/u.test(text[word.index + phrase.length] ?? "") && !dictionary.has(phrase)) {
          add("stopWords", word.index, selected, "Стоп-слово редакции");
        }
      }
    });
    return false;
  });
  return result;
}
