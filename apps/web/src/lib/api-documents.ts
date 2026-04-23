import { apiFetch, ApiError } from './api';

export class UploadDuplicateError extends Error {
  constructor(
    public existing: { id: string; originalFilename: string; createdAt: number },
  ) {
    super('duplicate');
  }
}

export interface Document {
  id: string;
  userId: string;
  originalFilename: string;
  byteSize: number;
  sha256: string;
  storedPath: string;
  status: 'uploaded' | 'parsing' | 'parsed' | 'failed';
  createdAt: number;
}

export interface DocumentListResponse {
  items: Document[];
  nextCursor?: string;
}

export async function uploadDocument(file: File): Promise<Document> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/documents', {
    method: 'POST',
    body: fd,
    credentials: 'include',
  });
  if (res.status === 409) {
    const body = await res.json().catch(() => ({})) as { error?: string; existing?: { id: string; originalFilename: string; createdAt: number } };
    if (body?.error === 'duplicate' && body.existing?.id) {
      throw new UploadDuplicateError(body.existing);
    }
  }
  if (!res.ok) {
    let code: string | undefined;
    try {
      const body = await res.json() as { error?: string };
      code = body.error;
    } catch {
      // ignore
    }
    throw new ApiError(code ?? 'upload_failed', res.status, code);
  }
  return res.json() as Promise<Document>;
}

export async function deleteDocument(id: string): Promise<void> {
  const res = await fetch(`/api/documents/${id}`, { method: 'DELETE', credentials: 'include' });
  if (res.status === 404) throw new Error('not_found');
  if (!res.ok) throw new Error(`delete_failed_${res.status}`);
}

export async function listDocuments(cursor?: string): Promise<DocumentListResponse> {
  const params = new URLSearchParams({ limit: '50' });
  if (cursor) params.set('cursor', cursor);
  return apiFetch<DocumentListResponse>(`/api/documents?${params}`);
}

export async function getDocument(id: string): Promise<Document | null> {
  const res = await fetch(`/api/documents/${id}`, { credentials: 'include' });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError('fetch_failed', res.status);
  return res.json() as Promise<Document>;
}

export async function getMarkdown(id: string): Promise<string | null> {
  const res = await fetch(`/api/documents/${id}/markdown`, { credentials: 'include' });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError('fetch_markdown_failed', res.status);
  return res.text();
}

export async function getBlocks(id: string, page?: number): Promise<unknown[]> {
  const params = new URLSearchParams();
  if (page !== undefined) params.set('page', String(page));
  const res = await fetch(`/api/documents/${id}/blocks?${params}`, { credentials: 'include' });
  if (!res.ok) return [];
  const data = (await res.json()) as { items: unknown[] };
  return data.items;
}

export async function getParseStatus(id: string): Promise<unknown> {
  const res = await fetch(`/api/documents/${id}/parse-status`, { credentials: 'include' });
  if (!res.ok) throw new ApiError('parse_status_failed', res.status);
  return res.json();
}

export async function postReparse(id: string): Promise<void> {
  const res = await fetch(`/api/documents/${id}/parse`, {
    method: 'POST',
    credentials: 'include',
  });
  if (!res.ok && res.status !== 409) throw new ApiError('reparse_failed', res.status);
}
