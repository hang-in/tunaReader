import type { SearchResponse } from '@tunareader/shared';

export async function postSearch(
  documentId: string,
  query: string,
  opts?: { topK?: number },
): Promise<SearchResponse> {
  const res = await fetch(`/api/documents/${documentId}/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ query, topK: opts?.topK ?? 10 }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(data.error ?? `search_${res.status}`);
  }
  return res.json() as Promise<SearchResponse>;
}
