import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { listDocuments, deleteDocument } from '@/lib/api-documents';

export function useDocuments() {
  return useQuery({
    queryKey: ['documents'],
    queryFn: () => listDocuments(),
    staleTime: 10_000,
  });
}

export function useDeleteDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteDocument(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
  });
}
