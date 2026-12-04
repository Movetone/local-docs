import type { Message, Settings } from "../../../src/types/editorial";
import type { DocumentRecord, DocumentSummary } from "../types/document";
import { getApiBaseUrl } from "../utils/apiBase";

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(window.electronAPI?.sessionToken ? { "X-Editorial-Session": window.electronAPI.sessionToken } : {}),
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Request failed (${response.status})`);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function listDocuments(): Promise<{ documents: DocumentSummary[] }> {
  return request("/api/documents");
}

export function createDocument(title?: string): Promise<{ document: DocumentRecord }> {
  return request("/api/documents", {
    method: "POST",
    body: JSON.stringify(title ? { title } : {}),
  });
}

export function getDocument(id: string): Promise<{ document: DocumentRecord }> {
  return request(`/api/documents/${id}`);
}

export function updateDocument(
  id: string,
  updates: Partial<Pick<DocumentRecord, "archived" | "title" | "content" | "margins" | "details" | "sources">>,
): Promise<{ document: DocumentRecord }> {
  return request(`/api/documents/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteDocument(id: string): Promise<void> {
  return request(`/api/documents/${id}`, {
    method: "DELETE",
  });
}

export function checkpoint(id: string, revisionId?: string) {
  return request<{ document: DocumentRecord }>(`/api/documents/${id}/revisions`, {
    method: "POST", body: JSON.stringify({ revisionId }),
  });
}

export function appendMessages(id: string, messages: Omit<Message, "createdAt">[]) {
  return request<{ messages: Message[] }>(`/api/documents/${id}/messages`, {
    method: "POST", body: JSON.stringify({ messages }),
  });
}

export function getSettings() {
  return request<Settings>("/api/editorial/settings");
}

export function putSettings(settings: Omit<Settings, "versions"> | { versionId: string }) {
  return request<Settings>("/api/editorial/settings", {
    method: "PUT", body: JSON.stringify(settings),
  });
}


export function importDocument(document: Pick<DocumentRecord, "title" | "content" | "margins">) {
  return request<{ document: DocumentRecord }>("/api/documents/import", {
    method: "POST", body: JSON.stringify(document),
  });
}
