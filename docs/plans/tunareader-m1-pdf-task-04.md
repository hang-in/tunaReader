---
plan: tunareader-m1-pdf
task: 04
title: PDF.js 뷰어 + 페이지 네비 + 줌 + 텍스트 레이어
depends_on: [01]
parallel_group: C
---

# Task 04 — PDF.js 뷰어(`/documents/:id`) + 페이지 네비 + 줌 + 텍스트 레이어

## Changed files

**새 파일**:
- `apps/web/src/routes/documents.$id.tsx` — 뷰어 라우트 페이지
- `apps/web/src/components/viewer/PdfViewer.tsx` — react-pdf 래퍼
- `apps/web/src/components/viewer/ViewerToolbar.tsx` — 페이지 네비 + 줌 컨트롤
- `apps/web/src/lib/pdfjs-setup.ts` — pdfjs worker URL 설정
- `apps/web/src/hooks/use-document.ts` — 단일 문서 fetch 훅
- `apps/web/src/__tests__/viewer.spec.tsx` — PdfViewer 기본 렌더 smoke

**수정**:
- `apps/web/package.json` — deps 추가: `react-pdf@^9`, `pdfjs-dist@^4`
- `apps/web/src/router.tsx` — 신규 라우트 `documents.$id` 등록 (기존 라우트 보존)
- `apps/web/src/routes/index.tsx` — **문서 카드 클릭 시 `/documents/:id`로 네비**로 변경 (현재는 원본 PDF 다운로드 링크)
- `apps/web/src/lib/api-documents.ts` — `getDocument(id)` 함수 추가
- `apps/web/vite.config.ts` — 필요 시 `optimizeDeps.include`에 `pdfjs-dist` 추가, worker 자산 처리 설정

## Change description

### 1. pdfjs-dist worker 설정

Vite 환경에서 PDF.js worker는 번들에 포함해야 함(CDN 금지 제약).

```ts
// apps/web/src/lib/pdfjs-setup.ts
import { pdfjs } from 'react-pdf';
// Vite ?url import로 worker 파일 정적 자산화
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker;
```

`main.tsx` 상단에서 `import './lib/pdfjs-setup'` 한 번. **react-pdf 9.x는 pdfjs 4.x와 맞춰야 함** — package.json 버전 고정.

### 2. 뷰어 라우트

```ts
// apps/web/src/router.tsx 추가
const documentViewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/documents/$id',
  component: DocumentViewPage,
  validateSearch: (search) => ({
    page: typeof search.page === 'string' ? Number(search.page) : 1,
  }),
});
```

`documents.$id.tsx`:
- `useParams()` → `id`
- `useSearch()` → `page`
- `useMe()` 체크, 미로그인 시 `/login` 리다이렉트
- `useDocument(id)`로 단일 문서 메타 로드 (없거나 403이면 "문서를 찾을 수 없습니다" 표시)
- Stage 1 레이아웃: 좌측 사이드바(Task 06에서 채움, 지금은 빈 aside 240px) + 우측 뷰어 영역
- 뷰어 영역: `<ViewerToolbar />` + `<PdfViewer />`

### 3. PdfViewer 컴포넌트

```tsx
export function PdfViewer({ documentId, page, zoom, onNumPages, onPageChange }: Props) {
  const [file, setFile] = useState<Blob | null>(null);
  const [numPages, setNumPages] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch(`/api/documents/${documentId}/original`, { credentials: 'include' });
      if (!res.ok) { setFile(null); return; }
      const blob = await res.blob();
      if (alive) setFile(blob);
    })();
    return () => { alive = false; };
  }, [documentId]);

  if (!file) return <div className="flex h-full items-center justify-center text-muted-foreground">PDF 로딩 중...</div>;
  return (
    <Document file={file} onLoadSuccess={({ numPages }) => { setNumPages(numPages); onNumPages(numPages); }}>
      <Page pageNumber={page} scale={zoom} renderTextLayer renderAnnotationLayer={false} />
    </Document>
  );
}
```

- `renderTextLayer` 활성화 → Task 05 드래그 선택이 작동
- `renderAnnotationLayer` 비활성화 (PDF 내장 링크/폼 위험 방지)
- 페이지 단위 렌더링. 스크롤 전체는 성능상 불리 — **한 번에 1페이지**, 키보드(PgUp/PgDn)·툴바로 이동

### 4. ViewerToolbar

- 이전/다음 페이지 버튼 (disabled 처리)
- 현재 페이지 / 총 페이지 표시 (`<input type="number">` 직접 입력 가능)
- 줌 50%, 75%, 100%, 125%, 150%, 200% 프리셋 select
- 키보드 shortcut: ← → PageUp PageDown, +/- (줌)
- URL 동기화: page 변경 시 `router.navigate({ search: { page } })` (replace 모드)

상태 관리: 간단한 `useState` 3개(`page`, `zoom`, `numPages`)로 충분. zustand 도입은 불필요.

### 5. `use-document` 훅

```ts
export function useDocument(id: string) {
  return useQuery({
    queryKey: ['documents', id],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${id}`, { credentials: 'include' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('fetch_failed');
      return res.json() as Promise<Document>;
    },
    staleTime: 60_000,
  });
}
```

`api-documents.ts`에 이미 있는 `listDocuments`와 나란히 `getDocument(id)` 추가.

### 6. 대시보드 변경

`routes/index.tsx`의 문서 리스트 항목을 **링크로** 바꿈:
```tsx
<Link to="/documents/$id" params={{ id: doc.id }}>
  <Card>...</Card>
</Link>
```

기존 "원본 PDF 열기"(새 탭 다운로드)는 제거하거나 뷰어 내 "원본 다운로드" 액션으로 이동(툴바 부가 버튼으로 옵션).

### 7. 테스트 (`viewer.spec.tsx`)

- React Testing Library + jsdom
- `<PdfViewer documentId="x" page={1} zoom={1} onNumPages={() => {}} onPageChange={() => {}} />` 렌더
- `fetch`를 `vi.spyOn(global, 'fetch').mockRejectedValue(...)`로 거절 → "PDF 로딩 중..." 문구 표시 확인
- react-pdf 자체 렌더는 jsdom에서 실제 렌더 불가 → **모킹**: `vi.mock('react-pdf', () => ({ Document: ({children}) => <div data-testid="doc">{children}</div>, Page: () => <div data-testid="page"/>, pdfjs: { GlobalWorkerOptions: {} } }))`
- 실제 PDF 렌더는 수동 E2E에서 검증

## Dependencies

- **선행 Task**: Task 01 (DB — 사실상 조회 API는 M0에서 이미 존재, 블록 API는 Task 03, 본 Task에서는 문서 메타만 필요)
- **npm 패키지**: `react-pdf@^9`, `pdfjs-dist@^4`
- **브라우저**: 최신 Chromium/Firefox/Safari (PDF.js v4는 최신 브라우저 요구)

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/web typecheck

# 2) 빌드 (PDF.js worker 번들링 확인)
pnpm --filter @tunareader/web build
test -f apps/web/dist/index.html
# worker 파일이 assets 디렉토리에 포함됐는지
find apps/web/dist/assets -name 'pdf.worker*' | head -1
# 기대: 경로 출력됨

# 3) 단위 테스트
pnpm --filter @tunareader/web test
# 기대: viewer.spec 포함 passed

# 4) 수동 E2E
# Manual: 서버·사이드카 기동 + 로그인 + 샘플 PDF 업로드 (M0 플로우)
# Manual: 웹 dev 서버 기동 후 http://localhost:5173/documents/{id} 접속
# Manual: 페이지가 렌더되고 툴바로 이전/다음 이동 가능, 줌 변경 반영, 텍스트 드래그 시 텍스트 선택 하이라이트 보임(저장은 Task 05)
# Manual: URL에 ?page=2 직접 붙이면 2페이지로 로드
# Manual: 콘솔 에러 0건

# 5) 404 케이스
# Manual: /documents/nonexistent 접속 → "문서를 찾을 수 없습니다" 표시
```

## Risks

- **PDF.js worker 로드 실패**: Vite 설정 오류 시 `Setting up fake worker` 경고 + 성능 저하. `pdfjs.GlobalWorkerOptions.workerSrc` 로그로 진단
- **react-pdf 버전 불일치**: 9.x가 pdfjs 4.x와 매칭. package.json에 정확히 고정(`^`는 minor까지만)
- **대용량 PDF(200페이지+) 렌더**: 1페이지만 렌더하므로 메모리 부담 적음. 단 Document 로드 자체가 느릴 수 있음(네트워크 + 파싱). Blob 캐시 전략은 M2 이후
- **텍스트 레이어 좌표계**: react-pdf의 텍스트 레이어는 PDF 좌표를 viewport로 변환해 렌더. Task 05에서 `page.getViewport({ scale })`의 `convertToPdfPoint()`로 역변환 필요 → Task 02의 bbox 좌표계와 일치하는지 Task 05 구현 시 교차 검증
- **Blob URL 메모리 누수**: `useEffect` cleanup에서 `URL.revokeObjectURL` 호출 필요 (Blob을 file prop에 직접 주면 react-pdf가 내부 처리하지만 확인)
- **SSR 없음**: react-pdf는 브라우저 전용. Vite build에서 문제 없으나 Vitest jsdom에서 실제 렌더 불가 → 테스트는 모킹
- **credentials: include**: `/api/documents/:id/original`에 쿠키 전달 필요. fetch default는 same-origin만. `credentials: 'include'` 명시
- **대시보드 변경이 M0 테스트에 영향**: M0의 `routes/index.tsx` 테스트가 "원본 PDF" 링크 텍스트를 검증한다면 깨짐 — M0 테스트 파일 확인 후 수정 필요. 가능하면 기존 테스트가 통과하도록 보조 텍스트 유지

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/**`, `sidecar/py/**`, `packages/db/**`, `packages/shared/**` (다른 Task 영역)
- `apps/web/src/routes/login.tsx`, `auth.callback.tsx` (M0)
- `apps/web/src/routes/index.tsx`의 업로드·로그인·인증 로직 — 문서 리스트 항목의 **링크 변경만** 허용
- `apps/web/src/components/ui/**` (shadcn 컴포넌트, 불필요한 수정 금지)
- `apps/web/src/hooks/use-me.ts` (M0)

이 Task가 건드리는 영역: `apps/web/src/routes/documents.$id.tsx`(신규), `apps/web/src/router.tsx`에 라우트 등록, `apps/web/src/components/viewer/PdfViewer.tsx`·`ViewerToolbar.tsx`, `apps/web/src/lib/pdfjs-setup.ts`, `apps/web/src/hooks/use-document.ts`, `apps/web/src/lib/api-documents.ts`에 함수 추가, `apps/web/package.json` deps, `apps/web/vite.config.ts`에 worker 설정(필요 시), `apps/web/src/routes/index.tsx`의 리스트 링크.
