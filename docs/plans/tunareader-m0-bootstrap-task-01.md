---
plan: tunareader-m0-bootstrap
task: 01
title: 모노레포 골격 + DB 스키마
depends_on: []
parallel_group: A
---

# Task 01 — 모노레포 골격 + DB 스키마

## Changed files

모두 **새 파일**. 기존 파일은 없음.

프로젝트 루트:
- `package.json` — 루트, `private: true`, workspaces 스크립트
- `pnpm-workspace.yaml` — `apps/*`, `packages/*`
- `tsconfig.base.json` — 공용 compilerOptions
- `.gitignore` — `node_modules/`, `data/`, `dist/`, `.env`, `*.local`, `coverage/`, `.venv/`, `sidecar/py/.venv/`, `*.db`, `*.db-journal`
- `.env.example` — 플랜서에 정의된 변수 목록
- `README.md` — 한 줄 소개 + 부트스트랩 안내 (짧게)

디렉토리 플레이스홀더(`.gitkeep`):
- `apps/web/.gitkeep`
- `apps/server/.gitkeep`
- `packages/shared/.gitkeep`
- `sidecar/py/.gitkeep`
- `data/pdfs/.gitkeep`
- `scripts/.gitkeep`

`packages/shared/` (최소):
- `packages/shared/package.json` — name `@tunareader/shared`, type `module`
- `packages/shared/tsconfig.json` — base 확장
- `packages/shared/src/index.ts` — export 빈 placeholder (후속 Task에서 채움)

`packages/db/` (이번 Task 핵심):
- `packages/db/package.json` — name `@tunareader/db`, deps: `better-sqlite3@^11`, `drizzle-orm@^0.35`, devDeps: `drizzle-kit@^0.28`, `@types/better-sqlite3`, `tsx`
- `packages/db/tsconfig.json`
- `packages/db/drizzle.config.ts` — SQLite, `out: './migrations'`, `schema: './src/schema.ts'`, `dbCredentials: { url: process.env.DB_PATH ?? '../../data/tunareader.db' }`
- `packages/db/src/schema.ts` — 아래 5개 테이블
- `packages/db/src/client.ts` — `createDb(path)` 팩토리 (better-sqlite3 + drizzle, PRAGMA `journal_mode=WAL`, `foreign_keys=ON`)
- `packages/db/src/index.ts` — re-export `schema`, `client`
- `packages/db/migrations/.gitkeep` — drizzle-kit이 여기에 SQL 생성

## Change description

### 스키마(5 테이블)

**`users`**
- `id` TEXT PK (`ulid()` 또는 `nanoid(21)`), `email` TEXT UNIQUE NOT NULL, `display_name` TEXT, `created_at` INTEGER NOT NULL(unix ms)

**`invite_codes`**
- `code` TEXT PK, `email` TEXT NOT NULL(소유 예약), `created_by` TEXT(users.id nullable), `created_at` INTEGER NOT NULL, `redeemed_at` INTEGER, `redeemed_by` TEXT(users.id nullable)
- 인덱스: `(email)`, `(redeemed_at)`

**`magic_link_tokens`**
- `token_hash` TEXT PK (SHA-256 hex of opaque token), `user_id` TEXT NOT NULL REFERENCES `users.id` ON DELETE CASCADE, `created_at` INTEGER NOT NULL, `expires_at` INTEGER NOT NULL, `used_at` INTEGER
- 인덱스: `(user_id)`, `(expires_at)`
- **주의**: 평문 토큰은 저장하지 않음 (Task 03에서 해시 처리 로직 작성)

**`sessions`**
- `id` TEXT PK (세션 ID), `user_id` TEXT NOT NULL REFERENCES `users.id` ON DELETE CASCADE, `created_at` INTEGER NOT NULL, `expires_at` INTEGER NOT NULL, `user_agent` TEXT, `ip` TEXT
- 인덱스: `(user_id)`, `(expires_at)`

**`documents`**
- `id` TEXT PK, `user_id` TEXT NOT NULL REFERENCES `users.id` ON DELETE CASCADE, `original_filename` TEXT NOT NULL, `byte_size` INTEGER NOT NULL, `sha256` TEXT NOT NULL, `stored_path` TEXT NOT NULL, `status` TEXT NOT NULL DEFAULT 'uploaded' CHECK(status IN ('uploaded','parsing','parsed','failed')), `created_at` INTEGER NOT NULL
- 인덱스: `(user_id, created_at)`, `(sha256)` (중복 업로드 탐지용, UNIQUE 아님)

> M0 기준 스키마. M1에서 파싱 상태 테이블을 추가하고 `documents.status`에 `parsing`/`parsed`로 전이시킬 예정.

### 루트 `package.json` 스크립트 (최소)

```json
{
  "private": true,
  "scripts": {
    "typecheck": "pnpm -r typecheck",
    "build": "pnpm -r build",
    "test": "pnpm -r test",
    "db:generate": "pnpm --filter @tunareader/db db:generate",
    "db:migrate": "pnpm --filter @tunareader/db db:migrate"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "tsx": "^4.19.0"
  },
  "packageManager": "pnpm@9.12.0"
}
```

### `packages/db/package.json` 스크립트

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "tsx src/migrate.ts",
    "test": "echo 'no tests'"
  }
}
```

그리고 `packages/db/src/migrate.ts`를 만들어 `better-sqlite3`로 DB 열고 `migrations/` 폴더의 `*.sql`을 순차 적용. drizzle-kit의 `migrate` 헬퍼를 쓰되 사이드카 없이 동작하도록.

### 단계별 구현 순서

1. 루트에 `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.env.example`, `README.md` 작성
2. 디렉토리와 `.gitkeep` 생성 (`apps/web`, `apps/server`, `sidecar/py`, `data/pdfs`, `scripts`)
3. `packages/shared` 최소 패키지 작성
4. `packages/db` 스키마·클라이언트·drizzle.config 작성
5. `pnpm install` 실행
6. `pnpm db:generate`로 초기 마이그레이션 SQL 생성
7. `pnpm db:migrate`로 `data/tunareader.db`에 적용
8. `sqlite3`로 테이블 검증

## Dependencies

- **선행 Task**: 없음
- **런타임**: Node 20+, pnpm 9+
- **npm 패키지**: `typescript@^5.5`, `tsx@^4.19`, `drizzle-orm@^0.35`, `drizzle-kit@^0.28`, `better-sqlite3@^11`, `@types/better-sqlite3`
- **시스템**: `sqlite3` CLI (검증용)

## Verification

```bash
# 1) 디렉토리 구조
test -f pnpm-workspace.yaml && test -f tsconfig.base.json && test -f .env.example
test -d apps/web && test -d apps/server && test -d packages/shared && test -d packages/db && test -d sidecar/py && test -d data/pdfs

# 2) 패키지 설치
pnpm install

# 3) 타입 체크
pnpm --filter @tunareader/db typecheck

# 4) 마이그레이션 생성 (SQL 파일 생성 확인)
pnpm --filter @tunareader/db db:generate
ls packages/db/migrations/*.sql | head -1

# 5) 마이그레이션 적용
pnpm --filter @tunareader/db db:migrate

# 6) 5개 테이블 존재 확인
sqlite3 data/tunareader.db ".tables" | tr -s ' \n' '\n' | sort | grep -E '^(users|invite_codes|magic_link_tokens|sessions|documents)$' | wc -l
# 기대값: 5
```

## Risks

- **better-sqlite3 빌드 실패** — Node 버전 불일치 시 네이티브 빌드 에러. 해결: Node 20.x 고정(`.nvmrc`), 운영환경에서 `pnpm rebuild`
- **drizzle-kit CLI 버전 변화** — 0.28 기준 config 포맷 가정. 다른 버전으로 깔리면 `drizzle.config.ts` 수정 필요
- **`data/` 디렉토리 미존재** — 마이그레이션 시 자동 생성되지 않으면 실패. `migrate.ts`에서 `fs.mkdirSync(dirname(dbPath), { recursive: true })` 보장
- **sqlite-vec 확장** — M0에서는 로드하지 않음. M2에서 추가 예정이므로 클라이언트 팩토리에서 확장 로드는 **옵셔널 훅만** 남겨두면 됨
- **tsconfig.base.json 호환성** — `moduleResolution: "bundler"`를 쓸 경우 Node 빌드와 충돌할 수 있음. `NodeNext`를 기본으로 하고 `apps/web`만 `bundler`로 오버라이드

## Scope boundary

다른 Task에서 작성할 파일이므로 **이 Task에서 수정 금지**:
- `apps/web/**` (Task 04)
- `apps/server/**` (Task 02 이후)
- `sidecar/py/**` (Task 06)
- `scripts/admin-invite.ts`, `scripts/build-prod.sh`, `scripts/systemd/**` (Task 03, 07)
- `INSTALL.md` (Task 07)

이 Task에서 다루는 영역: 루트 설정 파일, `packages/shared/*`, `packages/db/*`, 디렉토리 플레이스홀더만.
