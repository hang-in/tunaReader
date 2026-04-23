---
plan: tunareader-m0-bootstrap
title: tunaReader M0 — Bootstrap & 업로드 기반
milestone: M0
status: drafting
version: 1
created: 2026-04-22
---

# tunaReader M0 — Bootstrap & 업로드 기반

## Description

tunaReader 웹앱의 **골격, 인증, PDF 업로드/저장**까지를 완성하는 첫 마일스톤. 모노레포·DB·서버·프론트·Python 사이드카 스켈레톤·배포 구성을 **최소 기능으로 end-to-end 연결**하여, M1(파싱·뷰잉) 이후 작업이 독립적으로 확장될 수 있는 기반을 만든다. 이 단계에서는 **PDF 파싱·검색·에이전트는 다루지 않는다**.

## Confirmed Stack

| 계층 | 기술 |
|---|---|
| 패키지 매니저 | pnpm workspaces |
| 프론트 | Vite 5 + React 18 + TypeScript + Tailwind v4 + shadcn/ui + TanStack Router + TanStack Query |
| 서버 | Node 20+ (LTS) + Hono + @hono/node-server + ws (M1+), pino |
| DB | SQLite (better-sqlite3) + sqlite-vec(M2에서 사용) + Drizzle ORM |
| 인증 | 초대코드 + 매직링크 (nodemailer SMTP) + 세션 쿠키 |
| 사이드카 | Python 3.11+ (uv 관리) + FastAPI + uvicorn |
| 스토리지 | 로컬 FS (`data/`), S3 미사용 |
| 배포 | Linux VPS + systemd 유닛 |
| 테스트 | vitest (web·server·db 공용) |

> PTY 미사용. CLI 에이전트는 M3에서 `child_process.spawn` + stream-json으로 통합.

## Expected Outcome

- 리눅스 VM에서 `pnpm install && pnpm build && systemctl start tunareader-*`로 실행 가능
- 운영자가 CLI로 초대코드 발급 → 사용자가 이메일로 매직링크 수신 → 로그인 성공
- 로그인된 사용자가 브라우저에서 PDF 업로드 → `data/pdfs/{userId}/{docId}/original.pdf`에 저장 → 업로드된 문서 목록에 표시
- 서버에서 Python 사이드카 `/health` 프록시 호출이 200 응답
- `pnpm -r typecheck`이 web·server·db 패키지 모두 통과
- 각 Task의 Verification 커맨드가 전부 통과

## Repository Layout (M0 기준)

```
tunaReader/
├─ apps/
│  ├─ web/                      # Vite + React
│  │  ├─ src/
│  │  ├─ index.html
│  │  ├─ vite.config.ts
│  │  └─ package.json           # name: @tunareader/web
│  └─ server/                   # Hono + Node
│     ├─ src/
│     │  ├─ index.ts
│     │  ├─ env.ts
│     │  ├─ db.ts
│     │  ├─ logger.ts
│     │  ├─ auth/
│     │  ├─ documents/
│     │  ├─ sidecar/
│     │  └─ routes/
│     └─ package.json           # name: @tunareader/server
├─ packages/
│  ├─ shared/                   # 공유 zod 스키마 + 타입
│  │  ├─ src/index.ts
│  │  └─ package.json           # name: @tunareader/shared
│  └─ db/                       # Drizzle 스키마 · 마이그레이션 · 클라이언트 팩토리
│     ├─ src/
│     │  ├─ schema.ts
│     │  ├─ client.ts
│     │  └─ index.ts
│     ├─ drizzle.config.ts
│     ├─ migrations/
│     └─ package.json           # name: @tunareader/db
├─ sidecar/
│  └─ py/
│     ├─ app/
│     │  ├─ __init__.py
│     │  └─ main.py
│     ├─ scripts/dev.sh
│     └─ pyproject.toml
├─ data/                        # gitignore, 로컬 FS 루트
│  └─ pdfs/                     # 업로드된 원본 PDF
├─ scripts/
│  ├─ admin-invite.ts
│  ├─ build-prod.sh
│  └─ systemd/
│     ├─ tunareader-server.service
│     └─ tunareader-sidecar.service
├─ docs/
├─ .env.example
├─ .gitignore
├─ tsconfig.base.json
├─ pnpm-workspace.yaml
├─ package.json                 # 루트, private, workspaces 스크립트
├─ CLAUDE.md
└─ INSTALL.md
```

## Subtask Summary

| # | Title | parallel_group | depends_on |
|---|---|---|---|
| 01 | 모노레포 골격 + DB 스키마 | A | — |
| 02 | 서버 골격(Hono + Node 런타임) | B | 01 |
| 03 | 인증(초대코드 + 매직링크 + 세션) | C | 02 |
| 04 | 웹 프론트 골격(Vite+React+Tailwind v4+shadcn) | B | 01 |
| 05 | PDF 업로드 + 로컬 FS 저장 + 목록 | D | 03, 04 |
| 06 | Python 사이드카 스켈레톤 + 서버 프록시 | B | 02 |
| 07 | 배포 구성(systemd 유닛 + 빌드 스크립트 + INSTALL.md) | E | 02, 05, 06 |

- `parallel_group=B` (Task 02, 04, 06): 01 완료 후 동시 진행 가능
- Task 03은 Task 02 완료 후, Task 05는 03·04 완료 후, Task 07은 02·05·06 완료 후

## Constraints

- **Node 20+ 런타임 고정** (Bun 사용 금지)
- **PTY 사용 금지** (M3 에이전트 브리지도 stream-json 경로)
- **로컬 FS만 사용** (S3 호환 금지), 루트는 `data/` (env로 재정의 가능)
- **SQLite + Drizzle**만 사용 (Postgres 금지, 마이그레이션 도구 혼용 금지)
- **모든 엔드포인트는 세션 쿠키 기반 인증 필요** (public은 health·로그인 관련만)
- **pnpm workspaces만 사용** (npm/yarn 스크립트 혼용 금지)
- 테스트 프레임워크는 vitest 1종으로 통일
- 매직링크 발송은 nodemailer+SMTP 직접 (개발은 Ethereal, 운영은 env의 SMTP 설정)
- 에러 처리 명시적 (silent catch 금지). 파일 저장 실패 시 DB row 생성하지 않음

## Non-goals (M0에서 다루지 않음)

- PDF 파싱(Marker/Docling), 마크다운 변환
- PDF.js 뷰어, 텍스트 좌표 매핑, 드래그 선택/해설
- BM25/벡터 임베딩/검색·RAG
- CLI 에이전트 브리지 (Claude/Codex/Gemini)
- 모바일 전용 UX (반응형 기본만)
- secall/tunaFlow MCP 통합
- OAuth/SSO, 다중 기기 세션, 역할/권한 세분화
- 대용량 resumable 업로드
- i18n

## Environment Variables (`.env.example`)

| 변수 | 예시 | 용도 |
|---|---|---|
| `NODE_ENV` | `development` | 런타임 모드 |
| `PORT` | `3001` | 서버 포트 |
| `DATA_DIR` | `./data` | 로컬 FS 루트 |
| `DB_PATH` | `./data/tunareader.db` | SQLite 경로 |
| `SESSION_SECRET` | (랜덤 64바이트) | 쿠키 서명 키 |
| `APP_BASE_URL` | `http://localhost:5173` | 매직링크 콜백 기준 |
| `SMTP_HOST` | `smtp.example.com` | 발송 서버 |
| `SMTP_PORT` | `587` | |
| `SMTP_USER` | `user@example.com` | |
| `SMTP_PASS` | `***` | |
| `SMTP_FROM` | `"tunaReader <no-reply@example.com>"` | |
| `PY_SIDECAR_URL` | `http://127.0.0.1:8001` | Python 사이드카 주소 |
| `LOG_LEVEL` | `info` | pino 레벨 |

## Version

- v1 (2026-04-22) — 최초 플랜
