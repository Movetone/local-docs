export interface AppUpdateStatus {
  phase: "disabled" | "idle" | "checking" | "available" | "downloading" | "ready" | "installing" | "error";
  version?: string;
  notes?: string;
  progress?: number;
  message?: string;
}

declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean;
      apiBaseUrl: string;
      sessionToken?: string;
      updateStatus: () => Promise<AppUpdateStatus>;
      checkUpdate: () => Promise<void>;
      downloadUpdate: () => Promise<void>;
      installUpdate: () => Promise<void>;
      backup: () => Promise<string>;
      confirmStart: () => Promise<void>;
      onUpdateStatus: (callback: (status: AppUpdateStatus) => void) => () => void;
      readDraft: (id: string) => string | null;
      writeDraft: (id: string, data: string | null) => boolean;
      ready: () => void;
      onFlush: (callback: () => Promise<void>) => () => void;
      storeKey: (key: string) => Promise<void>;
      openSource: (url: string) => Promise<void>;
      ask: (request: {
        id: string; provider: "ollama" | "openai"; model: string; consent: boolean; search?: boolean;
        messages: { role: "system" | "user" | "assistant"; content: string }[];
      }) => Promise<{ text: string; citations: { url: string; title: string }[] }>;
      cancelAsk: (id: string) => Promise<void>;
      onAnswerDelta: (callback: (id: string, delta: string) => void) => () => void;
      saveFile: (payload: {
        data: number[];
        defaultName: string;
        filters?: Array<{ name: string; extensions: string[] }>;
      }) => Promise<{ canceled: boolean; filePath?: string }>;
      downloadFile: (payload: {
        data: number[];
        defaultName: string;
      }) => Promise<{ canceled: boolean; filePath?: string }>;
      openFile: (payload: {
        filters?: Array<{ name: string; extensions: string[] }>;
      }) => Promise<{ canceled: boolean; data?: number[]; filePath?: string }>;
      printHtml: (html: string) => Promise<void>;
      generatePdf: (payload: { html: string }) => Promise<{ data: number[] }>;
    };
  }
}
