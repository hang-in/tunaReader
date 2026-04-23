import { useQuery } from '@tanstack/react-query';

interface Me {
  id: string;
  email: string;
  displayName: string | null;
}

export function useMe() {
  return useQuery<Me | null>({
    queryKey: ['me'],
    queryFn: async () => {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      if (res.status === 401) return null;
      if (!res.ok) throw new Error('me_failed');
      return res.json() as Promise<Me>;
    },
    retry: false,
    staleTime: 30_000,
  });
}
