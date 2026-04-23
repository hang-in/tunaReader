import { useMutation } from '@tanstack/react-query';
import { postSearch } from '@/lib/api-search';
import type { SearchResponse } from '@tunareader/shared';

export function useSearch(documentId: string) {
  return useMutation<SearchResponse, Error, { query: string; topK?: number }>({
    mutationKey: ['search', documentId],
    mutationFn: (body) => postSearch(documentId, body.query, { topK: body.topK }),
  });
}
