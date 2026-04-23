# Implementation Result: tunaReader M2 — 하이브리드 검색 & 임베딩

> Developer: claude
> Branch: N/A
> Date: 2026-04-23 10:35
> Plan Revision: 2

---

## Summary

49건 모두 통과.

---

Verification results for Task 04 (Rework R7):

✅ `pnpm --filter @tunareader/server typecheck` — exit 0
✅ `pnpm --filter @tunareader/server test` — 49 passed (기존 48 + 신규 회귀 테스트 1)
  - `chunker.spec.ts` 7건 포함 (`단일 긴 문단, overlapTokens=0 시 text 불변식` 신규)

---

## 수정 내용

**`apps/server/src/chunking/markdown-chunker.ts`**:

- `charSplit()` 반환 타입 `{ part: string; offset: number }[]` → `{ start: number; end: number }[]` 로 변경 — trim 제거, raw 오프셋 그대로 반환
- `splitSection()` char-split 루프에서 `r.offset + r.part.length` 대신 `r.start` / `r.end` 직접 사용 → `pushChunkSlice(chunkStart, paraStart + r.end)`

**`apps/server/src/chunking/__tests__/chunker.spec.ts`**:
- `'단일 긴 문단, overlapTokens=0 시 chunk.text === markdown.slice(mdOffsetStart, mdOffsetEnd)'` 테스트 추가

## Subtask Results

### 1. 49건 모두 통과.

---

Verification results for Task 04 (Rework R7):

✅ `pnpm --filter @tunareader/server typecheck` — exit 0
✅ `pnpm --filter @tunareader/server test` — 49 passed (기존 48 + 신규 회귀 테스트 1)
  - `chunker.spec.ts` 7건 포함 (`단일 긴 문단, overlapTokens=0 시 text 불변식` 신규)

---

## 수정 내용

**`apps/server/src/chunking/markdown-chunker.ts`**:

- `charSplit()` 반환 타입 `{ part: string; offset: number }[]` → `{ start: number; end: number }[]` 로 변경 — trim 제거, raw 오프셋 그대로 반환
- `splitSection()` char-split 루프에서 `r

