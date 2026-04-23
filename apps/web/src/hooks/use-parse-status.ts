import { useQuery, useQueryClient } from '@tanstack/react-query';

export interface ParseStatusJob {
  status: 'queued' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  attempts: number;
  lastError?: string;
  startedAt?: number;
  finishedAt?: number;
}

export interface ParseStatusResponse {
  documentStatus: 'uploaded' | 'parsing' | 'parsed' | 'failed';
  job: ParseStatusJob | null;
}

export function useParseStatus(id: string) {
  const queryClient = useQueryClient();
  return useQuery<ParseStatusResponse>({
    queryKey: ['parse-status', id],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${id}/parse-status`, { credentials: 'include' });
      if (!res.ok) throw new Error('parse_status_failed');
      const data = (await res.json()) as ParseStatusResponse;
      // When parsing completes, invalidate blocks and markdown queries
      if (data.documentStatus === 'parsed') {
        void queryClient.invalidateQueries({ queryKey: ['blocks', id] });
        void queryClient.invalidateQueries({ queryKey: ['markdown', id] });
      }
      return data;
    },
    refetchInterval: (query) => {
      const s = query.state.data?.documentStatus;
      return s === 'uploaded' || s === 'parsing' ? 2000 : false;
    },
    staleTime: 1000,
  });
}
