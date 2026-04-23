import type { FormEvent } from 'react';
import { useSearchStore } from '@/stores/search-store';
import { useEmbedStatus } from '@/hooks/use-embed-status';
import { useSearch } from '@/hooks/use-search';
import { SearchResultItem } from './SearchResultItem';

interface Props {
  documentId: string;
  onJump: (page: number, chunkId?: string) => void;
}

export function SearchPanel({ documentId, onJump }: Props) {
  const isOpen = useSearchStore((s) => s.isOpen);
  const query = useSearchStore((s) => s.query);
  const setQuery = useSearchStore((s) => s.setQuery);
  const close = useSearchStore((s) => s.close);

  const embed = useEmbedStatus(documentId);
  const search = useSearch(documentId);

  const ready =
    embed.data?.latest?.status === 'succeeded' && (embed.data?.chunksCount ?? 0) > 0;

  if (!isOpen) return null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim() || !ready) return;
    search.mutate({ query: query.trim(), topK: 10 });
  };

  return (
    <aside className="w-80 border-l h-full flex flex-col shrink-0">
      <header className="flex items-center justify-between p-3 border-b">
        <h2 className="font-medium text-sm">검색</h2>
        <button
          type="button"
          className="text-xs text-muted-foreground hover:text-foreground px-2 py-1"
          onClick={close}
        >
          닫기
        </button>
      </header>
      <form onSubmit={onSubmit} className="p-3 border-b space-y-2">
        <input
          className="w-full border rounded px-2 py-1.5 text-sm disabled:opacity-50"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="이 문서에서 찾기..."
          disabled={!ready}
        />
        <button
          type="submit"
          className="w-full text-sm border rounded px-2 py-1.5 hover:bg-accent disabled:opacity-50"
          disabled={!ready || !query.trim() || search.isPending}
        >
          {search.isPending ? '검색 중...' : '검색'}
        </button>
      </form>
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {!ready && (
          <div className="text-sm text-muted-foreground p-4 text-center">
            {embed.data?.latest?.status === 'failed'
              ? `임베딩 실패: ${embed.data.latest.lastError ?? '알 수 없는 오류'}`
              : '문서 임베딩 진행 중... 완료 후 검색할 수 있습니다.'}
          </div>
        )}
        {search.data?.items.map((item) => (
          <SearchResultItem
            key={item.chunkId}
            item={item}
            onJump={() => onJump(item.pageStart, item.chunkId)}
          />
        ))}
        {search.isSuccess && search.data.items.length === 0 && (
          <div className="text-sm text-muted-foreground p-4 text-center">결과가 없습니다.</div>
        )}
        {search.isError && (
          <div className="text-sm text-destructive p-4 text-center">
            검색 실패: {String(search.error)}
          </div>
        )}
      </div>
    </aside>
  );
}
