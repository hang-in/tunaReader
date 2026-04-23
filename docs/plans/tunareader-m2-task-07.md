---
plan: tunareader-m2
task: 07
title: 드래그 → 검색 결과 사이드 패널 UI
depends_on: [06]
parallel_group: D
---

# Task 07 — 드래그 → 검색 결과 사이드 패널 UI

## Changed files

**새 파일**:
- `apps/web/src/components/viewer/SearchPanel.tsx` — 우측 사이드 패널 + 결과 리스트
- `apps/web/src/components/viewer/SearchResultItem.tsx` — 개별 결과 카드
- `apps/web/src/hooks/use-search.ts` — 검색 훅 (useMutation)
- `apps/web/src/hooks/use-embed-status.ts` — 임베딩 상태 폴링 훅 (M1의 use-parse-status 패턴 복제)
- `apps/web/src/lib/api-search.ts` — `postSearch(id, query, opts?)`
- `apps/web/src/stores/search-store.ts` — Zustand: 현재 패널 상태(query, isOpen, lastResult)
- `apps/web/src/__tests__/search-panel.spec.tsx` — 2건 이상

**수정**:
- `apps/web/src/routes/documents.$id.tsx` — 3열 레이아웃으로 확장: `TocSidebar | Viewer | SearchPanel`, 패널 토글 버튼, 드래그 선택 이벤트에서 query 자동 채우기
- `apps/web/src/components/viewer/SelectionCapture.tsx` — 선택 완료 시 옵션으로 SearchPanel에 query 주입 (콜백 prop 추가)
- `apps/web/src/components/viewer/ViewerToolbar.tsx` — 우측 패널 열기 버튼(돋보기 아이콘)

## Change description

### A. 레이아웃 (3열)

```
+----------+-----------------+----------------+
| TOC      |   PDF Viewer    | Search Panel   |
| (M1)     |   (M1)          | (접힘/펼침)     |
|          |                 |                |
|          |  [드래그 영역]    | query input    |
|          |                 | [search btn]   |
|          |                 | 결과 리스트     |
+----------+-----------------+----------------+
```

- 토글 버튼은 툴바 오른쪽(돋보기 아이콘) 또는 패널 자체 에지
- 기본: **접힘(closed)**. 드래그 선택 시 자동으로 열림 + query에 선택 텍스트 채움
- 패널 너비: 320px (접힘 시 0 + 토글 버튼 남김)

### B. Zustand 스토어 (`search-store.ts`)

```ts
import { create } from 'zustand';

interface SearchState {
  isOpen: boolean;
  query: string;
  toggle: () => void;
  open: () => void;
  close: () => void;
  setQuery: (q: string) => void;
}

export const useSearchStore = create<SearchState>((set) => ({
  isOpen: false,
  query: '',
  toggle: () => set((s) => ({ isOpen: !s.isOpen })),
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
  setQuery: (query) => set({ query }),
}));
```

**정책**: 검색 결과 자체는 TanStack Query에 맡김(캐시·재실행). Zustand는 UI 상태(open/close, 입력 중인 query)만.

### C. `use-search.ts`

```ts
export function useSearch(documentId: string) {
  return useMutation({
    mutationKey: ['search', documentId],
    mutationFn: async (body: { query: string; topK?: number }) => {
      const res = await fetch(`/api/documents/${documentId}/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `search_${res.status}`);
      }
      return res.json() as Promise<SearchResponse>;
    },
  });
}
```

Mutation 패턴: 사용자가 명시적으로 검색을 트리거. Query는 부적합(파라미터가 자주 바뀌고 자동 재실행 불필요).

### D. `use-embed-status.ts`

M1의 `use-parse-status`와 유사. `documentStatus='parsed'` + `embedStatus='succeeded'`를 "검색 준비 완료"로 간주:

```ts
export function useEmbedStatus(id: string) {
  return useQuery({
    queryKey: ['embed-status', id],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${id}/embed-status`, { credentials: 'include' });
      if (!res.ok) throw new Error('embed_status_failed');
      return res.json() as Promise<{ latest: { status: string; lastError?: string } | null; chunksCount: number }>;
    },
    refetchInterval: (q) => {
      const s = q.state.data?.latest?.status;
      return (s === 'queued' || s === 'processing') ? 3000 : false;
    },
    staleTime: 1000,
  });
}
```

### E. `SearchPanel.tsx`

```tsx
export function SearchPanel({ documentId, onJump }: { documentId: string; onJump: (page: number, chunkId?: string) => void }) {
  const isOpen = useSearchStore(s => s.isOpen);
  const query = useSearchStore(s => s.query);
  const setQuery = useSearchStore(s => s.setQuery);
  const close = useSearchStore(s => s.close);

  const embed = useEmbedStatus(documentId);
  const search = useSearch(documentId);

  const ready = embed.data?.latest?.status === 'succeeded' && (embed.data?.chunksCount ?? 0) > 0;

  if (!isOpen) return null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim() || !ready) return;
    search.mutate({ query: query.trim(), topK: 10 });
  };

  return (
    <aside className="w-80 border-l h-full flex flex-col">
      <header className="flex items-center justify-between p-3 border-b">
        <h2 className="font-medium text-sm">검색</h2>
        <Button variant="ghost" size="sm" onClick={close}>닫기</Button>
      </header>
      <form onSubmit={onSubmit} className="p-3 border-b space-y-2">
        <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="이 문서에서 찾기..." disabled={!ready} />
        <Button type="submit" size="sm" disabled={!ready || !query.trim() || search.isPending} className="w-full">
          {search.isPending ? '검색 중...' : '검색'}
        </Button>
      </form>
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {!ready && (
          <div className="text-sm text-muted-foreground p-4 text-center">
            {embed.data?.latest?.status === 'failed'
              ? `임베딩 실패: ${embed.data.latest.lastError ?? '알 수 없는 오류'}`
              : '문서 임베딩 진행 중... 완료 후 검색할 수 있습니다.'}
          </div>
        )}
        {search.data?.items.map(item => (
          <SearchResultItem key={item.chunkId} item={item} onJump={() => onJump(item.pageStart, item.chunkId)} />
        ))}
        {search.isSuccess && search.data.items.length === 0 && (
          <div className="text-sm text-muted-foreground p-4 text-center">결과가 없습니다.</div>
        )}
        {search.isError && (
          <div className="text-sm text-destructive p-4 text-center">검색 실패: {String(search.error)}</div>
        )}
      </div>
    </aside>
  );
}
```

### F. `SearchResultItem.tsx`

```tsx
export function SearchResultItem({ item, onJump }: { item: SearchHit; onJump: () => void }) {
  return (
    <button onClick={onJump}
      className="w-full text-left p-3 rounded border hover:bg-accent">
      <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
        <span className="truncate">{item.sectionPath || '(섹션 없음)'}</span>
        <span>p.{item.pageStart}{item.pageEnd !== item.pageStart ? `–${item.pageEnd}` : ''}</span>
      </div>
      <div className="text-sm line-clamp-3">{item.textPreview}</div>
    </button>
  );
}
```

### G. 드래그 선택 훅업

`SelectionCapture.tsx`에 prop `onAfterSave?: (text: string) => void` 추가. 기존 M1 동작(선택 저장)은 유지하고, 부모(`documents.$id.tsx`)에서:

```tsx
<SelectionCapture
  ...
  onAfterSave={(text) => {
    useSearchStore.getState().setQuery(text.slice(0, 200));
    useSearchStore.getState().open();
  }}
/>
```

즉 사용자가 드래그 → 하이라이트 자동 저장(M1) + 검색 패널 자동 열림 + query 채움(M2). 명시적으로 검색 버튼 눌러야 요청 발생(자동 검색 아님 — 사용자 의도 확인).

### H. 툴바 버튼 (선택)

`ViewerToolbar.tsx`에 우측 끝에 검색 토글 버튼 추가:

```tsx
<Button variant="ghost" size="icon" onClick={() => useSearchStore.getState().toggle()}
  aria-label="검색 패널">
  <SearchIcon className="h-4 w-4" />
</Button>
```

### I. `documents.$id.tsx` 레이아웃 조정

```tsx
<div className="flex flex-1 min-h-0">
  <TocSidebar ... />
  <div className="flex-1 flex flex-col">
    <ViewerToolbar ... />
    <div className="flex-1 overflow-auto bg-muted/30">
      <PdfViewer
        ...
        selectionCaptureProps={{
          onAfterSave: (text) => {
            useSearchStore.getState().setQuery(text.slice(0, 200));
            useSearchStore.getState().open();
          }
        }}
      />
    </div>
  </div>
  <SearchPanel documentId={id} onJump={(page) => setPage(page)} />
</div>
```

PdfViewer는 SelectionCapture를 내부에서 렌더하므로 prop drill. 또는 SearchStore를 직접 SelectionCapture에서 구독.

### J. 테스트 (`search-panel.spec.tsx`)

```tsx
describe('SearchPanel', () => {
  it('disabled input until embedding ready', () => {
    // useEmbedStatus mock: null
    render(<SearchPanel documentId="d1" onJump={() => {}} />);
    // 초기 state는 closed → 버튼으로 open 후 input 찾기
    act(() => useSearchStore.setState({ isOpen: true }));
    expect(screen.queryByPlaceholderText('이 문서에서 찾기...')).toBeDisabled();
  });

  it('renders search results and triggers onJump', async () => {
    // useEmbedStatus mock: succeeded / chunksCount: 10
    // fetch mock: search result with 2 items
    const onJump = vi.fn();
    act(() => useSearchStore.setState({ isOpen: true, query: 'test' }));
    render(<SearchPanel documentId="d1" onJump={onJump} />);
    fireEvent.click(screen.getByRole('button', { name: /검색$/ }));
    await waitFor(() => expect(screen.getByText(/섹션/)).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button')[1]);  // first result
    expect(onJump).toHaveBeenCalled();
  });
});
```

## Dependencies

- **선행 Task**: Task 06 (검색 API)
- **M1 의존**: `SelectionCapture`, `TocSidebar`, `PdfViewer`, `ViewerToolbar`
- **npm 패키지**: `zustand@^4` (기존에 없을 수 있음 — 추가 필요)

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/web typecheck

# 2) 빌드
pnpm --filter @tunareader/web build

# 3) 단위 테스트
pnpm --filter @tunareader/web test
# 기대: search-panel.spec 2+ passed + 기존 전부 passed

# 4) 수동 E2E
# Manual: 서버·사이드카·웹 dev 기동 + 파싱 + 임베딩 완료된 문서 준비
# Manual: /documents/{id} 진입 → 3열 레이아웃 확인 (TOC · 뷰어 · 검색 접힘)

# 4-1) 패널 토글
# Manual: 툴바의 돋보기 버튼 클릭 → 우측 패널 열림
# Manual: 닫기 → 접힘

# 4-2) 검색
# Manual: 패널 입력에 "매출" 입력 → 검색 버튼 → 수백 ms 내 결과 표시
# Manual: 결과 카드 클릭 → 뷰어가 해당 페이지로 네비

# 4-3) 드래그 자동 연결
# Manual: 뷰어에서 텍스트 드래그 → 하이라이트 자동 저장(M1) + 패널 자동 열림 + query 자동 채움 + 사용자가 검색 버튼 눌러야 실제 검색

# 4-4) 임베딩 미완 상태
# 방법: 새 문서 업로드 직후 패널 열기 → "임베딩 진행 중..." 안내 + 입력/버튼 disabled
# 완료되면 자동 enable (use-embed-status가 폴링)

# 4-5) 빈 결과 + 에러
# Manual: 의도적으로 매칭 안 되는 쿼리 → "결과가 없습니다"
# Manual: 사이드카 중지 후 검색 → "검색 실패" 메시지
```

## Risks

- **Zustand 도입**: 신규 의존성. 스토어가 작아서 과한 감 있지만 `useSearchStore`로 다른 컴포넌트에서도 공유(드래그 훅업 등) — 합리적. 없으면 context prop drilling
- **레이아웃 flex 흐름**: 3열에서 패널 토글 시 뷰어 너비가 변해 `<Page>` 재렌더 가능. 성능 문제 없지만 스크롤 위치가 리셋될 수 있음 — PdfViewer가 page prop 기반이라 보존 OK
- **드래그 자동 open**: 사용자가 단순 텍스트 선택(복사 목적)에서도 패널이 열려 성가실 수 있음. 설정 토글 필요 시 M3에서 추가. 초기 UX는 편의 우선
- **mutation invalidation**: 동일 query 재실행 시 `.mutate`는 항상 재요청. 필요 시 TanStack Query로 전환하여 캐시 활용
- **폴링 누적**: 문서 여러 개 탭 열면 `use-embed-status` 폴링 누적. 3초 간격 × 여러 탭. 허용 범위
- **접근성**: 검색 결과 카드는 `<button>`으로 키보드 포커스 가능. aria-label·focus ring 유지
- **chunkId를 받아도 스크롤은 page 단위**: 같은 페이지 내 여러 결과에서 정확한 위치 스크롤은 M3 이후(page + bbox hint)

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/**` (모든 Task)
- `sidecar/py/**`
- `packages/db/**`
- `packages/shared/src/search.ts` (Task 06) — 수정 금지, import만
- `apps/web/src/routes/login.tsx`, `auth.callback.tsx`, `index.tsx` (M0)
- `apps/web/src/components/viewer/HighlightLayer.tsx`, `TocSidebar.tsx`, `ParseStatusBanner.tsx`, `PdfViewer.tsx`의 핵심 로직 — 본 Task는 `PdfViewer`에 `selectionCaptureProps` prop 추가 정도만, 또는 `SelectionCapture` 자체에 `onAfterSave` prop 추가

이 Task가 건드리는 영역: `apps/web/src/components/viewer/SearchPanel.tsx`·`SearchResultItem.tsx`, `SelectionCapture.tsx`에 콜백 prop 한 줄 추가, `ViewerToolbar.tsx`에 토글 버튼 추가, `PdfViewer.tsx`에 prop drill(최소), `apps/web/src/routes/documents.$id.tsx`의 3열 레이아웃, `apps/web/src/hooks/use-search.ts`·`use-embed-status.ts`, `apps/web/src/lib/api-search.ts`, `apps/web/src/stores/search-store.ts`, 테스트 파일, `apps/web/package.json`에 `zustand` deps 추가.
