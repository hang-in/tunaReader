---
plan: tunareader-m1-pdf
task: 05
title: 드래그 선택 저장 + 하이라이트 레이어 렌더
depends_on: [01, 03, 04]
parallel_group: D
---

# Task 05 — 드래그 선택 저장 + 하이라이트 레이어 렌더

## Changed files

**새 파일 (서버)**:
- `apps/server/src/selections/routes.ts` — `POST /api/documents/:id/selections`, `GET /api/documents/:id/selections`, `DELETE /api/documents/:id/selections/:selId`
- `apps/server/src/selections/service.ts` — CRUD + IoU 블록 매칭
- `apps/server/src/selections/bbox.ts` — IoU 계산 유틸
- `apps/server/src/selections/__tests__/selections.spec.ts` — 5건 이상

**새 파일 (웹)**:
- `apps/web/src/components/viewer/SelectionCapture.tsx` — 텍스트 레이어에서 선택 이벤트 캡처 + 저장
- `apps/web/src/components/viewer/HighlightLayer.tsx` — 현재 페이지 하이라이트 오버레이
- `apps/web/src/hooks/use-selections.ts` — TanStack Query 훅 (per-page)
- `apps/web/src/lib/pdf-coords.ts` — viewport ↔ PDF 좌표 변환 유틸
- `apps/web/src/__tests__/selection-capture.spec.tsx` — RTL + 모킹

**수정**:
- `apps/server/src/app.ts` — `app.route('/api/documents', selectionsRoutes)` 추가 (기존 documents/parsing 서브앱과 경로 충돌 방지: 각 서브앱이 독립된 path prefix 가지도록 합치는 방식 또는 별도 mini-app)
- `apps/web/src/components/viewer/PdfViewer.tsx` — `<SelectionCapture>`와 `<HighlightLayer>`를 `<Page>` 오버레이로 추가
- `packages/shared/src/selections.ts` — 새 파일. `SelectionSchema`, `CreateSelectionRequest` zod
- `packages/shared/src/index.ts` — export 추가

## Change description

### 1. 좌표계 정의

- **저장 좌표**: PDF 포인트(origin: 페이지 좌상단, x0 < x1, y0 < y1). Marker 결과와 일치시키기 위해 Task 02의 `meta.json`에서 각 페이지의 `(width, height)`를 참조
  - Marker가 bottom-left 기준이면 Task 02에서 **top-left로 정규화해 기록** (Task 02 re-verify 필요)
- **뷰어 변환**: PDF.js `page.getViewport({ scale })`의 `convertToPdfPoint(x, y)`로 DOM px → PDF point. 역방향은 `convertToViewportPoint`

### 2. SelectionCapture 로직

```tsx
function SelectionCapture({ pageElement, pageNumber, pdfPage, documentId, parsedStatus }: Props) {
  useEffect(() => {
    if (!pageElement) return;
    const handleMouseUp = async () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString().trim();
      if (!text) return;

      // rect 수집
      const ranges: DOMRect[] = [];
      for (let i = 0; i < sel.rangeCount; i++) {
        const r = sel.getRangeAt(i);
        const clientRects = r.getClientRects();
        for (const rect of Array.from(clientRects)) {
          ranges.push(rect);
        }
      }
      const pageRect = pageElement.getBoundingClientRect();
      const viewport = pdfPage.getViewport({ scale: /* current zoom */ });

      const rectsInPdf = ranges.map(rect => {
        const [x0, y0] = viewport.convertToPdfPoint(rect.left - pageRect.left, rect.top - pageRect.top);
        const [x1, y1] = viewport.convertToPdfPoint(rect.right - pageRect.left, rect.bottom - pageRect.top);
        return {
          x0: Math.min(x0, x1), y0: Math.min(y0, y1),
          x1: Math.max(x0, x1), y1: Math.max(y0, y1),
        };
      });

      await saveSelection({ documentId, page: pageNumber, rects: rectsInPdf, selectedText: text });
      queryClient.invalidateQueries({ queryKey: ['selections', documentId, pageNumber] });
      toast({ title: '하이라이트 저장됨', description: text.slice(0, 80) });
      sel.removeAllRanges();
    };
    pageElement.addEventListener('mouseup', handleMouseUp);
    return () => pageElement.removeEventListener('mouseup', handleMouseUp);
  }, [pageElement, pageNumber, pdfPage, documentId]);
  return null;
}
```

저장 API 요청 바디:
```ts
{ page: number, rects: {x0,y0,x1,y1}[], selectedText: string }
```

서버는 `bbox_json = { rects, union: computedUnion }`로 저장. 조회 시 원래 rects 배열로 반환.

### 3. HighlightLayer 로직

```tsx
function HighlightLayer({ pageElement, pageNumber, pdfPage, documentId, zoom }: Props) {
  const { data: selections = [] } = useSelections(documentId, pageNumber);
  if (!pageElement) return null;
  const viewport = pdfPage.getViewport({ scale: zoom });

  return (
    <div className="absolute inset-0 pointer-events-none">
      {selections.map(sel => (
        <Fragment key={sel.id}>
          {sel.rects.map((r, i) => {
            const [x0, y0] = viewport.convertToViewportPoint(r.x0, r.y0);
            const [x1, y1] = viewport.convertToViewportPoint(r.x1, r.y1);
            const left = Math.min(x0, x1), top = Math.min(y0, y1);
            const width = Math.abs(x1 - x0), height = Math.abs(y1 - y0);
            return <div key={`${sel.id}-${i}`}
              className="absolute bg-yellow-300/30 mix-blend-multiply"
              style={{ left, top, width, height }} />;
          })}
        </Fragment>
      ))}
    </div>
  );
}
```

레이어는 `absolute inset-0 pointer-events-none`로 텍스트 레이어 위에 덮어씌움. 현재 페이지만 로드 (SelectionCapture와 마찬가지).

### 4. 서버 `selections/service.ts`

```ts
export function createSelection(db, { documentId, userId, page, rects, selectedText }): Selection {
  // 권한 확인(소유자)은 routes에서
  const doc = getDocumentById(db, documentId);
  const bbox = { rects, union: unionRects(rects) };
  let blockId: string | null = null;
  if (doc.status === 'parsed') {
    blockId = findBestMatchingBlock(db, documentId, page, bbox.union);
  }
  return db.transaction(() => {
    const sel = db.insert(user_selections).values({
      id: nanoid(21), document_id: documentId, user_id: userId,
      page, bbox_json: JSON.stringify(bbox), selected_text: selectedText, block_id: blockId,
      created_at: Date.now(),
    }).returning().get();
    return sel;
  });
}

export function findBestMatchingBlock(db, documentId, page, bboxUnion): string | null {
  const blocks = db.select().from(document_blocks)
    .where(and(eq(document_blocks.document_id, documentId), eq(document_blocks.page, page))).all();
  let best = { id: null as string | null, iou: 0 };
  for (const b of blocks) {
    const bb = JSON.parse(b.bbox_json);
    const i = iou(bboxUnion, bb);
    if (i > best.iou) best = { id: b.id, iou: i };
  }
  return best.iou > 0.1 ? best.id : null;
}
```

### 5. `selections/bbox.ts`

```ts
export function unionRects(rects: Rect[]): Rect {
  return {
    x0: Math.min(...rects.map(r => r.x0)),
    y0: Math.min(...rects.map(r => r.y0)),
    x1: Math.max(...rects.map(r => r.x1)),
    y1: Math.max(...rects.map(r => r.y1)),
  };
}
export function iou(a: Rect, b: Rect): number {
  const ix0 = Math.max(a.x0, b.x0), iy0 = Math.max(a.y0, b.y0);
  const ix1 = Math.min(a.x1, b.x1), iy1 = Math.min(a.y1, b.y1);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const areaA = (a.x1 - a.x0) * (a.y1 - a.y0);
  const areaB = (b.x1 - b.x0) * (b.y1 - b.y0);
  return inter / (areaA + areaB - inter);
}
```

### 6. 엔드포인트 상세

**`POST /api/documents/:id/selections`** (requireAuth, 소유자)
- body: `{ page, rects, selectedText }`
- zod 검증: `page >= 1`, `rects.length >= 1 && <= 32`, 각 rect `x0 < x1, y0 < y1`, `selectedText.length >= 1 && <= 5000`
- 응답 201 + `{ id, page, rects, selectedText, blockId, createdAt }`

**`GET /api/documents/:id/selections`**
- 쿼리 `?page=N`(선택 — 없으면 전체, 있으면 해당 페이지)
- 응답: `{ items: Selection[] }` (자신의 것만)

**`DELETE /api/documents/:id/selections/:selId`**
- 소유자만. 없으면 404. 성공 204

### 7. 테스트

**서버 `selections.spec.ts`** (5건):
1. 생성 성공 + 응답 형식
2. 다른 유저 문서에 생성 시도 → 404
3. page=0 또는 rects=[] → 400 (zod)
4. `parsed` 상태 문서 + 블록 존재 → createSelection 후 blockId not null
5. `uploaded` 상태 문서 → createSelection 후 blockId null
6. 삭제 후 GET에서 빠짐

**웹 `selection-capture.spec.tsx`** (1건):
- pdfPage 모킹 (convertToPdfPoint 함수만), window.getSelection 모킹 → saveSelection fetch 호출 인자 검증

## Dependencies

- **선행 Task**: Task 01 (테이블), Task 03 (blocks 데이터 존재), Task 04 (뷰어)
- **npm 패키지**: 신규 없음

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck
pnpm --filter @tunareader/web typecheck

# 2) 단위 테스트
pnpm --filter @tunareader/server test
pnpm --filter @tunareader/web test
# 기대: selections.spec 5+ passed, selection-capture.spec 1+ passed

# 3) 수동 E2E
# Manual: 서버·사이드카·웹 dev 서버 기동 + 로그인 + 업로드 + 파싱 완료 상태 대기
# Manual: /documents/{id} 진입 → 페이지 텍스트 드래그 → "하이라이트 저장됨" 토스트 확인

# 3-1) DB 확인
DOC="<방금 업로드한 문서 id>"
sqlite3 data/tunareader.db "SELECT page, selected_text, block_id FROM user_selections WHERE document_id='$DOC' ORDER BY created_at DESC LIMIT 5;"
# 기대: 드래그한 텍스트가 저장됨, parsed 상태면 block_id not null

# 3-2) 재방문 시 하이라이트 유지
# Manual: 페이지 전환 후 다시 돌아와 동일 페이지 → 노란 하이라이트 오버레이 보임

# 3-3) API 직접 호출
curl -s -b cookie.txt "http://localhost:3001/api/documents/$DOC/selections?page=1" | jq '.items | length'
# 기대: 1 이상

# 3-4) 권한 격리
# Manual: 다른 유저로 로그인 → GET selections → 빈 배열

# 3-5) 삭제
SEL=$(curl -s -b cookie.txt "http://localhost:3001/api/documents/$DOC/selections?page=1" | jq -r '.items[0].id')
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE -b cookie.txt "http://localhost:3001/api/documents/$DOC/selections/$SEL"
# 기대: 204
```

## Risks

- **좌표계 불일치**: Marker(Task 02)가 top-left 기준이 아니면 IoU 매칭이 0이 됨. Task 02 verification에서 `blocks.json`의 샘플 bbox와 실제 페이지 좌표 눈대조 필요. 불일치 시 Task 02 수정 또는 `service.ts`에서 y좌표 플립
- **줌 변화 시 하이라이트**: 하이라이트는 PDF 좌표로 저장되므로 줌이 바뀌어도 변환으로 자연스럽게 재계산. 테스트: 다른 줌으로 재방문 시 같은 영역 위에 하이라이트 오버레이
- **텍스트 선택 경계**: 여러 줄 선택 시 `getClientRects()`가 여러 rect를 반환. 모두 저장하면 하이라이트가 자연스러움. 단 rect 수 상한(32)으로 과도한 선택 제한
- **텍스트 레이어 overlap**: react-pdf는 selectable text를 PDF 위에 투명 텍스트로 얹음. 선택은 그 레이어 기준 rect. `pageElement.getBoundingClientRect()`를 기준점으로 삼아야 정확
- **DELETE는 CSRF 취약?**: 쿠키 기반 + SameSite=Lax(M0 세션 쿠키)로 기본 방어. M1에서 CSRF 토큰 추가 불필요. 단 메모
- **동시 편집**: 같은 문서에서 두 탭이 빠르게 드래그 → race 없음(서버는 단순 INSERT). 중복 저장은 허용(동일 페이지의 다중 하이라이트는 정상)
- **bbox union 계산 오류**: `rects.length === 1`이면 union == rects[0]. 테스트 케이스에 단일 rect도 포함

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/src/schema.ts` (Task 01 확정)
- `sidecar/py/**` (Task 02)
- `apps/server/src/jobs/**`, `apps/server/src/parsing/**` (Task 03)
- `apps/server/src/documents/**`, `apps/server/src/auth/**` (M0, Task 03)
- `apps/web/src/routes/login.tsx`, `auth.callback.tsx`, `index.tsx` (M0, Task 04가 일부 수정)
- `apps/web/src/components/viewer/TocSidebar.tsx`, `ParseStatusBanner.tsx` (Task 06)
- `apps/web/src/components/viewer/ViewerToolbar.tsx` (Task 04)
- `scripts/**`, `INSTALL.md`

이 Task가 건드리는 영역: `apps/server/src/selections/**`, `apps/server/src/app.ts`의 라우트 등록 1줄, `apps/web/src/components/viewer/SelectionCapture.tsx`·`HighlightLayer.tsx`, `apps/web/src/hooks/use-selections.ts`, `apps/web/src/lib/pdf-coords.ts`, `apps/web/src/components/viewer/PdfViewer.tsx`에 두 컴포넌트 마운트(수정), `packages/shared/src/selections.ts`.
