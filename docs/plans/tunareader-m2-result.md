# Implementation Result: tunaReader M2 — 하이브리드 검색 & 임베딩

> Developer: claude
> Branch: N/A
> Date: 2026-04-23 10:12
> Plan Revision: 0

---

## Summary

13개 테스트 파일, 47개 테스트 전부 통과.

Verification results:
```
✅ `pnpm --filter @tunareader/server typecheck` — exit 0
✅ `pnpm --filter @tunareader/server exec vitest run src/chunking/__tests__/chunker.spec.ts` — 5 passed (신규 테스트 포함)
✅ `pnpm --filter @tunareader/server exec vitest run` — 47 passed (13 files)
```

**수정 내용 요약:**

- `charSplit()` 반환 타입을 `string[]` → `{ part: string; offset: number }[]`로 변경. 각 part가 원본 텍스트 내 시작 위치(`offset`)를 함께 반환.
- 호출부(line 143)에서 `pushChunk(..., localOffset + r.offset)` 로 변경. 같은 문단에서 나온 청크들이 `mdOffsetStart` 값이 순차적으로 증가하여 블록 매핑이 정확해짐.
- `chunker.spec.ts`에 회귀 방지 케이스 추가: 단일 긴 문단이 여러 chunk로 분할될 때 `mdOffsetStart`가 단조 증가함을 검증.

## Subtask Results

### 1. 13개 테스트 파일, 47개 테스트 전부 통과.

Verification results:
```
✅ `pnpm --filter @tunareader/server typecheck` — exit 0
✅ `pnpm --filter @tunareader/server exec vitest run src/chunking/__tests__/chunker.spec.ts` — 5 passed (신규 테스트 포함)
✅ `pnpm --filter @tunareader/server exec vitest run` — 47 passed (13 files)
```

**수정 내용 요약:**

- `charSplit()` 반환 타입을 `string[]` → `{ part: string; offset: number }[]`로 변경. 각 part가 원본 텍스트 내 시작 위치(`offset`)를 함께 반환.
- 호출부(line 143)에서 `pushChunk(..., localOffset + r.offset)` 로

