import { useQuery } from '@tanstack/react-query';
import type { Selection } from '@tunareader/shared';

export interface SelectionItem {
  id: string;
  page: number;
  rects: { x0: number; y0: number; x1: number; y1: number }[];
  selectedText: string;
  blockId: string | null;
  createdAt: number;
}

export function useSelections(documentId: string, page?: number) {
  const params = new URLSearchParams();
  if (page !== undefined) params.set('page', String(page));

  return useQuery<SelectionItem[]>({
    queryKey: ['selections', documentId, page],
    queryFn: async () => {
      const url = `/api/documents/${documentId}/selections${params.size ? `?${params}` : ''}`;
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error('fetch_selections_failed');
      const data = (await res.json()) as { items: SelectionItem[] };
      return data.items;
    },
    staleTime: 30_000,
  });
}
