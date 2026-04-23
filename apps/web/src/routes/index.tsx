import { createRoute, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { rootRoute } from './__root';
import { useMe } from '@/hooks/use-me';
import { UploadDropzone } from '@/components/upload-dropzone';
import { DocumentList } from '@/components/document-list';
import { apiFetch } from '@/lib/api';
import { queryClient } from '@/lib/query-client';
import { toast } from '@/components/ui/use-toast';

function IndexPage() {
  const navigate = useNavigate();
  const { data: me, isLoading } = useMe();

  useEffect(() => {
    if (!isLoading && me === null) {
      navigate({ to: '/login' });
    }
  }, [me, isLoading, navigate]);

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    await queryClient.invalidateQueries({ queryKey: ['me'] });
    toast({ title: '로그아웃 완료' });
    navigate({ to: '/login' });
  }

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="space-y-4 w-full max-w-2xl px-4 animate-pulse">
          <div className="h-8 bg-muted rounded w-48" />
          <div className="h-32 bg-muted rounded" />
          <div className="h-24 bg-muted rounded" />
        </div>
      </div>
    );
  }

  if (!me) return null;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">tunaReader</h1>
        <div className="flex items-center gap-4">
          <span className="text-sm text-muted-foreground">{me.email}</span>
          <button
            type="button"
            className="text-sm text-muted-foreground hover:text-foreground"
            onClick={handleLogout}
          >
            로그아웃
          </button>
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-8 space-y-8">
        <section>
          <h2 className="text-lg font-medium mb-4">PDF 업로드</h2>
          <UploadDropzone />
        </section>
        <section>
          <h2 className="text-lg font-medium mb-4">내 문서</h2>
          <DocumentList />
        </section>
      </main>
    </div>
  );
}

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: IndexPage,
});
