import { useQuery } from '@tanstack/react-query';

export function useMarkdown(documentId: string) {
  return useQuery<string | null>({
    queryKey: ['markdown', documentId],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${documentId}/markdown`, { credentials: 'include' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('fetch_markdown_failed');
      return res.text();
    },
    staleTime: 60_000,
    retry: false,
  });
}
