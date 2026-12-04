export const presets = ["Свободная работа", "С нуля", "Редактура", "По источникам", "Исследование"] as const;
export type Preset = typeof presets[number];

export interface ArticleDetails {
  topic: string;
  genre: string;
  preset: Preset;
}

export interface Source {
  id: string;
  title: string;
  url: string;
  publishedAt: string;
  accessedAt: string;
  excerpt: string;
  kind: "Факт" | "Заявление бренда" | "Цитата" | "Интерпретация";
  status: "Не проверен" | "Подтверждён" | "Требует проверки";
  attachment?: { name: string; data: string };
}

export interface Message {
  role: "user" | "assistant";
  text: string;
  createdAt: string;
}

export const ruleKeys = ["stopWords", "repeated", "typography", "spacing", "length"] as const;
export type RuleKey = typeof ruleKeys[number];

export interface Rule {
  name: string;
  category: string;
  enabled: boolean;
  genre: string;
  severity: "Замечание" | "Важно";
  exceptions: string;
  examples: string;
  instruction: string;
}

export interface Profile {
  rules?: Partial<Record<RuleKey, Rule>>;
  sentenceLength?: number;
  author: string;
  magazine: string;
  genres: string;
  actions: string;
  examples: string;
  dictionary: string;
  stopWords: string;
  checks: { repeated: boolean; typography: boolean; spacing: boolean; length: boolean };
}

export interface SkillVersion {
  id: string;
  createdAt: string;
  profile: Profile;
}

export interface Settings {
  profile: Profile;
  versions: SkillVersion[];
  provider: "ollama" | "openai";
  model: string;
  languageTool: boolean;
}

export const defaultProfile: Profile = {
  author: "", magazine: "", genres: "", actions: "", examples: "", dictionary: "", stopWords: "",
  checks: { repeated: true, typography: true, spacing: true, length: true },
};

export const defaultSettings: Settings = {
  profile: defaultProfile, versions: [], provider: "ollama", model: "", languageTool: false,
};
