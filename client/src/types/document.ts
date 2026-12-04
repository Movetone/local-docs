export { DEFAULT_MARGINS } from "../../../src/types/document";
export type { DocumentRecord, DocumentSummary, PageMargins, Revision } from "../../../src/types/document";

export type SaveState = "idle" | "dirty" | "autosaving" | "autosaved" | "error";

export interface OpenDocumentTab {
  id: string;
  title: string;
}
