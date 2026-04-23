---
plan: tunareader-m1-pdf
task: 06
title: 마크다운 TOC 사이드바 + 2단계 파싱 UX + 재시도 UI
depends_on: [03, 04, 05]
parallel_group: E
---

# Task 06 — 마크다운 TOC 사이드바 + 2단계 파싱 UX + 재시도 UI

## Changed files

**새 파일**:
- `apps/web/src/components/viewer/TocSidebar.tsx` — 헤딩 기반 목차 사이드바
- `apps/web/src/components/viewer/ParseStatusBanner.tsx` — 상단 배너(진행/실패)
- `apps/web/src/hooks/use-parse-status.ts` — 상태 폴링 훅
- `apps/web/src/hooks/use-blocks.ts` — 블록 쿼리 훅 (per-page or all)
- `apps/web/src/hooks/use-markdown.ts` — 마크다운 본문 쿼리 훅
- `apps/web/src/lib/md-toc.ts` — 마크다운 헤딩 파서 (정규식 기반)
- `apps/web/src/__tests__/md-toc.spec.ts` — 유닛 테스트
- `apps/web/src/__tests__/parse-banner.spec.tsx` — 배너 상태별 렌더 테스트

**수정**:
- `apps/web/src/routes/documents.$id.tsx` — `<ParseStatusBanner>`, `<TocSidebar>` 마운트. 레이아웃 확정
- `apps/web/src/components/viewer/PdfViewer.tsx` — page 이동을 외부에서 제어받도록 prop 보강(Task 04에서 이미 `page`, `onPageChange` 있음 — 부모에서 TOC 클릭 시 `setPage` 호출)
- `apps/web/src/lib/api-documents.ts` — `getMarkdown(id)`, `getBlocks(id, page?)`, `getParseStatus(id)`, `postReparse(id)` 함수 추가
- (선택) `apps/web/src/components/viewer/ViewerToolbar.tsx` — 파싱 상태 표시(예: 작은 배지) 추가 가능. 필수 아님

## Change description

### 1. 상태 모델 (3단계)

| UX 상태 | `documents.status` | `parse_jobs.latest.status` | 표시 |
|---|---|---|---|
| Stage 1 | `uploaded` 또는 `parsing` | `queued`/`processing` | 배너: "파싱 중..." / 사이드바: 플레이스홀더 |
| Stage 2 | `parsed` | `succeeded` | 배너 숨김 / TOC 활성 |
| Failed | `failed` | `failed` | 배너: 에러 + "다시 시도" |

### 2. `use-parse-status`

```ts
export function useParseStatus(id: string) {
  return useQuery({
    queryKey: ['parse-status', id],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${id}/parse-status`, { credentials: 'include' });
      if (!res.ok) throw new Error('parse_status_failed');
      return res.json() as Promise<ParseStatusResponse>;
    },
    refetchInterval: (q) => {
      const s = q.state.data?.documentStatus;
      return (s === 'uploaded' || s === 'parsing') ? 2000 : false;
    },
    staleTime: 1000,
  });
}
```

- `parsed`/`failed`면 폴링 중지
- 상태 변경 시 `queryClient.invalidateQueries({ queryKey: ['blocks', id] })`, `['markdown', id]`도 invalidate (`onSuccess` 훅)

### 3. `ParseStatusBanner`

```tsx
export function ParseStatusBanner({ id }: { id: string }) {
  const { data } = useParseStatus(id);
  if (!data) return null;
  const s = data.documentStatus;
  if (s === 'parsed') return null;
  if (s === 'failed') {
    return (
      <div className="bg-destructive/10 border-b border-destructive/30 px-4 py-2 flex items-center justify-between">
        <span className="text-sm text-destructive">파싱 실패: {data.job?.lastError ?? '알 수 없는 오류'}</span>
        <Button size="sm" variant="outline" onClick={() => retry(id)}>다시 시도</Button>
      </div>
    );
  }
  // uploaded or parsing
  return (
    <div className="bg-muted px-4 py-2 text-sm text-muted-foreground flex items-center gap-2">
      <Spinner size="xs"/> 마크다운 파싱 중...
    </div>
  );
}
```

`retry`:
```ts
async function retry(id: string) {
  const res = await fetch(`/api/documents/${id}/parse`, { method: 'POST', credentials: 'include' });
  if (res.ok) queryClient.invalidateQueries({ queryKey: ['parse-status', id] });
  else toast({ title: '재시도 실패', variant: 'destructive' });
}
```

### 4. `TocSidebar` + `md-toc.ts`

```ts
// md-toc.ts
export interface TocEntry { level: number; text: string; offset: number; }
export function parseToc(md: string): TocEntry[] {
  const out: TocEntry[] = [];
  const re = /^(#{1,6})\s+(.+?)\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    out.push({ level: m[1].length, text: m[2], offset: m.index });
  }
  return out;
}
```

페이지 매칭: `document_blocks`에서 `block_type='heading'` AND `heading_level IS NOT NULL` 목록을 `md_offset_start` 순으로 취한 뒤, `parseToc` 결과와 **offset 순서로 pairing**하여 페이지 정보 주입.

```tsx
export function TocSidebar({ id, currentPage, onJump }: Props) {
  const { data: md } = useMarkdown(id);
  const { data: blocks } = useBlocks(id); // 전체 (type=heading 필터 지원)
  const { data: status } = useParseStatus(id);
  if (status?.documentStatus !== 'parsed') {
    return <aside className="w-60 border-r p-4 text-sm text-muted-foreground">파싱 중... 완료 후 목차가 표시됩니다.</aside>;
  }
  const entries = useMemo(() => {
    if (!md || !blocks) return [];
    const toc = parseToc(md);
    const headings = blocks.filter(b => b.blockType === 'heading').sort((a,b) => a.mdOffsetStart - b.mdOffsetStart);
    return toc.map((t, i) => ({ ...t, page: headings[i]?.page ?? 1 }));
  }, [md, blocks]);
  return (
    <aside className="w-60 border-r overflow-y-auto">
      <ol className="p-2 space-y-1 text-sm">
        {entries.map((e, i) => (
          <li key={i} style={{ paddingLeft: (e.level - 1) * 12 }}>
            <button onClick={() => onJump(e.page)}
              className={cn('w-full text-left hover:bg-accent px-2 py-1 rounded',
                currentPage === e.page && 'bg-accent font-medium')}>
              {e.text}
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
```

### 5. 레이아웃 통합 (`documents.$id.tsx`)

```tsx
export function DocumentViewPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { page: pageParam } = useSearch({ strict: false }) as { page: number };
  const [page, setPage] = useState(pageParam || 1);
  const [zoom, setZoom] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    navigate({ to: '/documents/$id', params: { id }, search: { page }, replace: true });
  }, [page]);

  return (
    <div className="flex flex-col h-screen">
      <ParseStatusBanner id={id} />
      <div className="flex flex-1 min-h-0">
        <TocSidebar id={id} currentPage={page} onJump={setPage} />
        <div className="flex-1 flex flex-col">
          <ViewerToolbar page={page} setPage={setPage} numPages={numPages} zoom={zoom} setZoom={setZoom} />
          <div className="flex-1 overflow-auto bg-muted/30">
            <PdfViewer documentId={id} page={page} zoom={zoom} onNumPages={setNumPages} onPageChange={setPage} />
          </div>
        </div>
      </div>
    </div>
  );
}
```

### 6. 테스트

**`md-toc.spec.ts`** (3건):
1. 단일 헤딩 파싱
2. 여러 레벨(h1, h2, h3) 파싱, offset 순서
3. 헤딩 없는 마크다운 → 빈 배열

**`parse-banner.spec.tsx`** (3건):
1. `documentStatus='parsed'` → null 렌더
2. `documentStatus='parsing'` → "파싱 중..." 문구
3. `documentStatus='failed'` + `lastError` → 에러 문구 + "다시 시도" 버튼

use-parse-status, use-blocks, use-markdown은 fetch 모킹으로 간단 smoke 커버(선택).

## Dependencies

- **선행 Task**: Task 03 (API: markdown, blocks, parse-status, parse), Task 04 (뷰어 기본), Task 05 (레이아웃 기준 — 하이라이트 위에 사이드바 올라감)
- **npm 패키지**: 신규 없음

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/web typecheck

# 2) 단위 테스트
pnpm --filter @tunareader/web test
# 기대: md-toc.spec (3+), parse-banner.spec (3+) passed

# 3) 수동 E2E
# Manual: 서버/사이드카/웹 dev 기동 + 로그인 + 업로드 직후 /documents/{id} 진입

# 3-1) Stage 1
# Manual: 업로드 직후 진입 시 배너 "파싱 중..." + 사이드바 플레이스홀더 + 우측 PDF 뷰어 정상 + 텍스트 드래그 저장 동작

# 3-2) Stage 2 전환
# Manual: 수 초~수 분 후 배너 사라지고 사이드바에 TOC 목록 표시
# Manual: TOC 항목 클릭 → 우측 뷰어 해당 페이지로 점프 + URL ?page=N 갱신

# 3-3) 실패 케이스
# 방법: 사이드카 중지 후 업로드 → 파싱 시도 실패
# Manual: systemctl stop tunareader-sidecar (또는 dev에서 Ctrl+C)
# Manual: 업로드 → 1~2회 retry 후 failed → 배너에 에러 + "다시 시도" 버튼
# Manual: 사이드카 재기동 후 "다시 시도" 클릭 → Stage 1 → Stage 2로 전환

# 3-4) 이미 parsed 상태에서 재파싱
# Manual: 파싱 완료 상태에서 수동 재파싱 트리거하고 싶으면 curl
curl -s -X POST -b cookie.txt http://localhost:3001/api/documents/$DOC/parse | jq
# 웹에서: 해당 버튼은 M1에 없음(배너는 failed에서만). M2에서 메뉴 버튼 추가 예정

# 4) 블록 매칭 확인 (TOC 페이지 점프 정확도)
# Manual: 실제 200페이지 PDF에서 3~5개 헤딩 클릭 → 각각 올바른 페이지로 이동하는지 눈 확인
```

## Risks

- **TOC ↔ blocks 페어링 오류**: `parseToc`는 mdash·고유 문자에 안전하지만 fenced code 안의 `#`를 헤딩으로 오인할 수 있음. Task 02의 Marker 출력이 코드 블록을 fenced로 내면 정규식이 코드블록 내부도 매칭. **개선안**: fenced 블록(` ``` `)을 먼저 제거 후 파싱. 초기 구현에 포함 권장
- **blocks.json의 heading 순서 vs 마크다운 출현 순서 불일치**: Marker가 페이지 순서로 내지 않을 수 있음 → `md_offset_start` 오름차순 정렬로 보정. 핵심 전제: `md_offset_start`는 마크다운 원문에서의 위치
- **폴링 과다**: 2초 간격 × 다중 탭 = 서버 부하. 기본 허용 범위지만, 한 사용자가 10탭 여는 케이스엔 총 5 req/s. M2에서 SSE로 전환 검토
- **재시도 버튼 race**: 연속 클릭 시 409가 뜰 수 있음. 요청 중 버튼 disable 필요
- **`useSearch` 초기값 vs `useState`**: 페이지가 URL에서 초기화된 후 `setPage`로 바뀌면 `navigate`를 통해 URL 갱신. replace 모드로 히스토리 지저분해지는 것 방지
- **사이드바 스크롤 동기화**: 현재 페이지에 해당하는 TOC 항목을 강조하지만 스크롤 위치 자동 이동은 M1에서 생략. 큰 문서에서 불편할 수 있으나 M2 검색·네비와 함께 개선
- **플레이스홀더 UX**: "파싱 중"일 때 TOC가 비어 있어 사용자가 답답할 수 있음. 스피너 + 예상 시간 문구("수 분 걸릴 수 있습니다")로 완화
- **대용량 blocks 로드**: `use-blocks(id)` 전체 로드는 수만 개 블록에서 무거움. 헤딩 필터 쿼리(`?type=heading`)를 Task 03 API가 지원하므로 TocSidebar에서만 `{type:'heading'}`로 호출해 경량화

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/**` (Task 03에서 완성)
- `sidecar/py/**` (Task 02)
- `packages/db/**` (Task 01)
- `packages/shared/**` (Task 03, 05에서 정의) — TOC 타입은 web 로컬로 충분
- `apps/web/src/routes/login.tsx`, `auth.callback.tsx`, `index.tsx` (M0)
- `apps/web/src/components/viewer/PdfViewer.tsx`, `ViewerToolbar.tsx` — 시그니처 유지(prop 추가만 금지는 아니나 Task 04 범위와 교차 주의)
- `apps/web/src/components/viewer/SelectionCapture.tsx`, `HighlightLayer.tsx` (Task 05)
- `scripts/**`, `INSTALL.md`

이 Task가 건드리는 영역: `apps/web/src/components/viewer/TocSidebar.tsx`·`ParseStatusBanner.tsx`, `apps/web/src/hooks/use-parse-status.ts`·`use-blocks.ts`·`use-markdown.ts`, `apps/web/src/lib/md-toc.ts`, `apps/web/src/routes/documents.$id.tsx`의 레이아웃 통합, `apps/web/src/lib/api-documents.ts`에 함수 4개 추가, 테스트 파일 2개.
