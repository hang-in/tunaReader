import { useQuery } from '@tanstack/react-query';
import { listDocuments } from '@/lib/api-documents';

export function useDocuments() {
  return useQuery({
    queryKey: ['documents'],
    queryFn: () => listDocuments(),
    staleTime: 10_000,
  });
}
