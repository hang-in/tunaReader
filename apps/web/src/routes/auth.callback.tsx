import { createRoute, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { rootRoute } from './__root';
import { queryClient } from '@/lib/query-client';

function AuthCallbackPage() {
  const navigate = useNavigate();
  const search = useSearch({ from: '/auth/callback' });
  const token = (search as Record<string, string>)['token'];
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError('토큰이 없습니다.');
      return;
    }
    fetch(`/api/auth/magic-link/verify?token=${encodeURIComponent(token)}`, {
      credentials: 'include',
    })
      .then(async (res) => {
        if (!res.ok) {
          setError('링크가 유효하지 않거나 만료되었습니다.');
          return;
        }
        await queryClient.invalidateQueries({ queryKey: ['me'] });
        navigate({ to: '/' });
      })
      .catch(() => setError('서버 오류가 발생했습니다.'));
  }, [token, navigate]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center space-y-4">
          <p className="text-destructive">{error}</p>
          <a href="/login" className="text-sm underline">
            다시 로그인하기
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center">
      <p className="text-muted-foreground">로그인 처리 중...</p>
    </div>
  );
}

export const authCallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/auth/callback',
  component: AuthCallbackPage,
});
