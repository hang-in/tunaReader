---
plan: tunareader-m1-pdf
task: 01
title: DB 스키마 확장 + 마이그레이션
depends_on: []
parallel_group: A
---

# Task 01 — DB 스키마 확장 + 마이그레이션

## Changed files

**수정(기존)**:
- `packages/db/src/schema.ts` — 테이블 3개 추가 (기존 5 테이블 보존)
- `packages/db/src/index.ts` — 신규 테이블 export (필요 시)

**새 파일**:
- `packages/db/migrations/XXXX_m1_parse_jobs.sql` — drizzle-kit이 `db:generate`로 생성 (파일명은 도구가 자동 부여)
- `packages/db/src/__tests__/schema.spec.ts` — 선택. 스키마 smoke (인메모리 DB에 마이그레이션 적용 후 5+3 테이블 확인)

**수정 금지**: `packages/db/src/schema.ts`의 기존 5개 테이블 정의(`users`, `invite_codes`, `magic_link_tokens`, `sessions`, `documents`) — 컬럼 추가/수정 금지. 필요 시 plan revision.

## Change description

### 신규 테이블 3개 (Drizzle 스키마)

**`parse_jobs`** — 파싱 잡 큐
- `id` TEXT PK (`nanoid(21)`)
- `document_id` TEXT NOT NULL REFERENCES `documents.id` ON DELETE CASCADE
- `status` TEXT NOT NULL DEFAULT `'queued'` CHECK(status IN `('queued','processing','succeeded','failed','canceled')`)
- `attempts` INTEGER NOT NULL DEFAULT 0
- `last_error` TEXT
- `started_at` INTEGER — unix ms
- `finished_at` INTEGER
- `created_at` INTEGER NOT NULL
- 인덱스: `(status, created_at)` — 워커 polling 최적화, `(document_id)` — 문서별 잡 조회

**`document_blocks`** — Marker 파싱 결과 블록
- `id` TEXT PK (`nanoid(21)`)
- `document_id` TEXT NOT NULL REFERENCES `documents.id` ON DELETE CASCADE
- `page` INTEGER NOT NULL — 1-based
- `block_type` TEXT NOT NULL CHECK(block_type IN `('text','heading','table','figure','equation','list','code','caption','other')`)
- `bbox_json` TEXT NOT NULL — `{"x0":..,"y0":..,"x1":..,"y1":..}` PDF 좌표계(포인트 단위, 페이지 좌상단 기준 또는 Marker 제공 원본 유지 — 실제 좌표계는 Task 02에서 확정)
- `md_offset_start` INTEGER NOT NULL — `markdown.md`의 문자 오프셋
- `md_offset_end` INTEGER NOT NULL
- `heading_level` INTEGER — `block_type='heading'`일 때만 (1~6)
- `text_preview` TEXT — 첫 200자 (검색·디버깅용)
- 인덱스: `(document_id, page)`, `(document_id, block_type)`, `(document_id, md_offset_start)`

**`user_selections`** — 드래그 선택(하이라이트)
- `id` TEXT PK (`nanoid(21)`)
- `document_id` TEXT NOT NULL REFERENCES `documents.id` ON DELETE CASCADE
- `user_id` TEXT NOT NULL REFERENCES `users.id` ON DELETE CASCADE
- `page` INTEGER NOT NULL
- `bbox_json` TEXT NOT NULL — 여러 rect의 합집합 단순 bbox (Task 05에서 포맷 확정: `{"rects":[{x0,y0,x1,y1}, ...]}`)
- `selected_text` TEXT NOT NULL
- `block_id` TEXT REFERENCES `document_blocks.id` ON DELETE SET NULL — 매칭 실패 or 파싱 전이면 NULL
- `created_at` INTEGER NOT NULL
- 인덱스: `(document_id, user_id, created_at)`

### `documents.status` 전이 규칙 (코드 변경 없음, 주석/README 문서화)

- `uploaded` → `parsing` (worker가 잡 클레임 시)
- `parsing` → `parsed` (성공)
- `parsing` → `failed` (최대 재시도 초과)
- `failed` → `queued` (수동 재파싱 요청 시 → 이어서 `parsing`)
- `parsed` → `parsing` (수동 재파싱 요청 시)

`packages/db/src/schema.ts` 상단에 이 전이표를 **주석 블록**으로 명시. CHECK 제약은 기존과 동일하게 유지(M0에서 이미 enum 제약 존재).

### Drizzle 스키마 구현 가이드

- 기존 패턴과 일치: `sqliteTable`, `text`, `integer`, `primaryKey`, `references`, `index`, `check`
- `bbox_json`은 `text` 컬럼 + zod 검증은 service 레이어에서
- `created_at`, `started_at`, `finished_at`은 `integer({ mode: 'timestamp_ms' })` 또는 raw number — M0의 `documents.created_at` 패턴 그대로 유지
- FK는 `onDelete: 'cascade'` 기본, `user_selections.block_id`만 `set null`

### 마이그레이션 생성·적용

```bash
pnpm --filter @tunareader/db db:generate
# → packages/db/migrations/NNNN_*.sql 생성
pnpm --filter @tunareader/db db:migrate
# → data/tunareader.db에 적용
```

### 테스트 (선택)

`schema.spec.ts`가 있다면:
- `:memory:` DB 열기 → `packages/db/src/migrate.ts`의 migrate 로직 호출 → `SELECT name FROM sqlite_master WHERE type='table'`로 5+3 = 8 테이블 확인
- PK 존재, FK 동작 최소 검증(`INSERT` → 부모 삭제 시 CASCADE 확인 1건)

## Dependencies

- **선행 Task**: 없음
- **npm 패키지**: 기존 M0 의존성만 사용 (`drizzle-orm`, `drizzle-kit`, `better-sqlite3`)
- **시스템**: `sqlite3` CLI

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/db typecheck

# 2) 마이그레이션 SQL 생성
pnpm --filter @tunareader/db db:generate
ls packages/db/migrations/*.sql | wc -l
# 기대: 2 이상 (M0 초기 + M1 추가)

# 3) 마이그레이션 적용 (기존 DB에 증분 적용)
pnpm --filter @tunareader/db db:migrate

# 4) 8개 테이블 존재 확인
sqlite3 data/tunareader.db ".tables" | tr -s ' \n' '\n' | sort -u | grep -E '^(users|invite_codes|magic_link_tokens|sessions|documents|parse_jobs|document_blocks|user_selections)$' | wc -l
# 기대: 8

# 5) 신규 인덱스 확인
sqlite3 data/tunareader.db "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%';" | grep -E 'parse_jobs|document_blocks|user_selections' | wc -l
# 기대: 5 이상 (각 테이블 1~3개 인덱스)

# 6) FK enforce 확인
sqlite3 data/tunareader.db "PRAGMA foreign_keys;"
# 기대: 1 (client.ts의 PRAGMA로 설정됨 — M0에서)

# 7) (선택) 스키마 smoke 테스트
pnpm --filter @tunareader/db test
```

## Risks

- **기존 DB에 migrate 재적용 충돌**: drizzle-kit은 증분 SQL을 생성하므로 기본 안전. 단, 개발자가 스키마를 수동 수정한 뒤 generate하면 drift 발생 → 반드시 **generate 먼저, 수동 편집 금지**
- **bbox 좌표계 불일치**: Task 02에서 Marker가 반환하는 좌표계(PDF 포인트, top-left 기준 or bottom-left 기준)에 따라 Task 05 뷰어와 교차 검증 시 문제 발생. **이 Task에서는 좌표계 정의를 스키마 주석에 임시 기록하고, Task 02 완료 시 확정치로 갱신**
- **FK CASCADE의 연쇄 영향**: `documents` 삭제 시 `parse_jobs`, `document_blocks`, `user_selections` 모두 삭제됨. 의도대로이나 운영 실수 주의
- **`user_selections.block_id` FK**: `document_blocks` 삭제 시 `SET NULL`. 재파싱 시 기존 하이라이트의 block 매칭이 끊어짐 — 의도된 설계이며, Stage 2 재진입 시 다시 IoU 매칭 (Task 05 참조)
- **SQLite WAL 파일 커밋**: `data/` 디렉토리는 gitignore되어 있어야 함(M0 Task 01에서 처리). 재확인

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/**` (Task 03, 05)
- `apps/web/**` (Task 04, 05, 06)
- `sidecar/py/**` (Task 02)
- `scripts/**`, `INSTALL.md`
- `packages/db/src/schema.ts`의 기존 5 테이블 정의(추가만 허용)
- `packages/db/src/client.ts`, `migrate.ts`의 기존 로직
- `packages/shared/**` (Task 03, 05에서 필요 스키마 추가)

이 Task가 건드리는 영역: `packages/db/src/schema.ts`에 테이블 3개 추가, `packages/db/src/index.ts`에 export 추가, `packages/db/migrations/`에 generate된 신규 SQL, 선택적으로 `packages/db/src/__tests__/schema.spec.ts`.
