import { createRoute, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState, useEffect } from 'react';
import { rootRoute } from './__root';
import { useMe } from '@/hooks/use-me';
import { useDocument } from '@/hooks/use-document';
import { PdfViewer } from '@/components/viewer/PdfViewer';
import { ViewerToolbar } from '@/components/viewer/ViewerToolbar';
import { ParseStatusBanner } from '@/components/viewer/ParseStatusBanner';
import { TocSidebar } from '@/components/viewer/TocSidebar';
import { SearchPanel } from '@/components/viewer/SearchPanel';
import { useSearchStore } from '@/stores/search-store';

function DocumentViewPage() {
  const { id } = useParams({ from: '/documents/$id' });
  const navigate = useNavigate();
  const { data: me, isLoading: meLoading } = useMe();
  const { data: doc, isLoading: docLoading } = useDocument(id);

  const { page: initialPage } = useSearch({ from: '/documents/$id' });
  const [page, setPage] = useState(initialPage);
  const [zoom, setZoom] = useState(1);
  const [numPages, setNumPages] = useState(0);

  useEffect(() => {
    if (!meLoading && me === null) {
      void navigate({ to: '/login' });
    }
  }, [me, meLoading, navigate]);

  useEffect(() => {
    if (page) {
      void navigate({
        to: '/documents/$id',
        params: { id },
        search: { page },
        replace: true,
      });
    }
  }, [page]);

  if (meLoading || docLoading) {
    return (
      <div className="flex h-screen items-center justify-center text-muted-foreground text-sm">
        로딩 중...
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <p className="text-lg font-medium">문서를 찾을 수 없습니다</p>
          <button
            type="button"
            className="mt-4 text-sm text-muted-foreground hover:underline"
            onClick={() => navigate({ to: '/' })}
          >
            돌아가기
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen">
      <ParseStatusBanner id={id} />
      <div className="flex flex-1 min-h-0">
        <TocSidebar id={id} currentPage={page} onJump={setPage} />
        <div className="flex-1 flex flex-col min-h-0">
          <ViewerToolbar
            page={page}
            setPage={setPage}
            numPages={numPages}
            zoom={zoom}
            setZoom={setZoom}
          />
          <div className="flex-1 overflow-auto bg-muted/30 flex justify-center py-4">
            <PdfViewer
              documentId={id}
              page={page}
              zoom={zoom}
              onNumPages={setNumPages}
              onPageChange={setPage}
              onAfterSave={(text) => {
                useSearchStore.getState().setQuery(text.slice(0, 200));
                useSearchStore.getState().open();
              }}
            />
          </div>
        </div>
        <SearchPanel documentId={id} onJump={setPage} />
      </div>
    </div>
  );
}

export const documentViewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/documents/$id',
  component: DocumentViewPage,
  validateSearch: (search: Record<string, unknown>) => {
    const raw = search.page;
    const n = typeof raw === 'number' ? raw : Number(raw);
    return { page: Number.isInteger(n) && n > 0 ? n : 1 };
  },
});
