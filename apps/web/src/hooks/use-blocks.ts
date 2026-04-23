import { useQuery } from '@tanstack/react-query';

export interface Block {
  id: string;
  page: number;
  blockType: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  mdOffsetStart: number;
  mdOffsetEnd: number;
  headingLevel: number | null;
  textPreview: string;
}

export function useBlocks(documentId: string, type?: string, page?: number) {
  const params = new URLSearchParams();
  if (type) params.set('type', type);
  if (page !== undefined) params.set('page', String(page));

  return useQuery<Block[]>({
    queryKey: ['blocks', documentId, type, page],
    queryFn: async () => {
      const url = `/api/documents/${documentId}/blocks${params.size ? `?${params}` : ''}`;
      const res = await fetch(url, { credentials: 'include' });
      if (res.status === 409) return []; // not yet parsed
      if (!res.ok) throw new Error('fetch_blocks_failed');
      const data = (await res.json()) as { items: Block[] };
      return data.items;
    },
    staleTime: 60_000,
    retry: false,
  });
}
