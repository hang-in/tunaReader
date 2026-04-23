import { useQuery } from '@tanstack/react-query';
import type { Document } from '@/lib/api-documents';

export function useDocument(id: string) {
  return useQuery<Document | null>({
    queryKey: ['documents', id],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${id}`, { credentials: 'include' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('fetch_failed');
      return res.json() as Promise<Document>;
    },
    staleTime: 60_000,
  });
}
