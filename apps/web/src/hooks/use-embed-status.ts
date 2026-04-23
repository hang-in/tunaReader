import { useQuery } from '@tanstack/react-query';

export interface EmbedStatusResponse {
  latest: { status: string; lastError?: string } | null;
  chunksCount: number;
}

export function useEmbedStatus(id: string) {
  return useQuery<EmbedStatusResponse>({
    queryKey: ['embed-status', id],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${id}/embed-status`, { credentials: 'include' });
      if (!res.ok) throw new Error('embed_status_failed');
      return res.json() as Promise<EmbedStatusResponse>;
    },
    refetchInterval: (q) => {
      const s = q.state.data?.latest?.status;
      return s === 'queued' || s === 'processing' ? 3000 : false;
    },
    staleTime: 1000,
  });
}
