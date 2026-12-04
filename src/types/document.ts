import type { ArticleDetails, Message, Source } from "./editorial.js";

export interface PageMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const DEFAULT_MARGINS: PageMargins = {
  top: 1,
  right: 1,
  bottom: 1,
  left: 1,
};

export interface Revision {
  id: string;
  createdAt: string;
  title: string;
  content: Record<string, unknown>;
  margins: PageMargins;
}

export interface DocumentRecord {
  schemaVersion?: 1;
  details?: ArticleDetails;
  sources?: Source[];
  messages?: Message[];
  revisions?: Revision[];
  archived?: boolean;
  id: string;
  title: string;
  content: Record<string, unknown>;
  margins: PageMargins;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentSummary {
  archived?: boolean;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}
