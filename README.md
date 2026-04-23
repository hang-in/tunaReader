# tunaReader

**금융·서사형 PDF를 위한 셀프 호스팅 독서 보조 웹앱.**
문서를 마크다운으로 파싱하고, 페이지·블록 좌표를 보존한 채 뷰어에서 읽으며, 하이브리드 검색(BM25 + 벡터)으로 관련 섹션을 즉시 찾는다.

LLM 해설·구독형 에이전트 연동은 다음 마일스톤(M3).

## 현재 상태

| 마일스톤 | 범위 | 상태 |
|---|---|---|
| **M0** | 모노레포·DB·서버·웹·사이드카 골격, 매직링크 로그인, PDF 업로드/저장 | ✅ 완료 |
| **M1** | Marker 파싱, 잡 큐 + 워커, PDF.js 뷰어, 텍스트 드래그·하이라이트 저장, 마크다운 TOC 사이드바 | ✅ 완료 |
| **M2** | sqlite-vec + FTS5 하이브리드 검색, BGE-M3 임베딩, kiwipiepy 토큰화, Docling 폴백, 검색 패널 UI | ✅ 완료 |
| **M3** | 구독형 터미널 에이전트(Claude/Codex/Gemini) WebSocket 브리지, 드래그 → LLM 해설 UX, 유료 API 폴백 | 🔜 예정 |

M0~M2의 계획·작업 지시서·리뷰 기록은 `docs/plans/`에 남아 있다.

## 주요 기능 (M2 기준)

- **인증** — 관리자가 발급한 초대코드 + 매직링크(SMTP 직접). 세션 쿠키 기반
- **업로드** — 최대 50MB PDF, 로컬 파일시스템(`data/pdfs/{userId}/{docId}/`)에 저장
- **자동 파싱 파이프라인** — 업로드 완료 시 잡 큐에 인큐 → Marker 파싱 → 실패 시 Docling 자동 폴백
- **뷰어** — PDF.js(react-pdf) 기반. 페이지 네비·줌·텍스트 레이어·드래그 선택·하이라이트 영구 저장
- **2-Stage UX** — 업로드 직후 원본 뷰잉 가능(Stage 1), 파싱 완료 시 TOC·블록 매칭 활성화(Stage 2)
- **자동 임베딩** — 파싱 완료 시 청킹(목표 300 토큰, 오버랩 50) → BGE-M3 임베딩 → sqlite-vec/FTS5 저장
- **하이브리드 검색** — BM25(kiwipiepy 토큰화) + 벡터를 **RRF**로 융합, 200ms~1s 내 응답
- **드래그 → 검색** — 뷰어에서 텍스트 드래그 시 검색 패널이 자동으로 열리고 query로 채워짐

## 아키텍처

```
┌────────────┐    HTTP/JSON     ┌──────────────┐    HTTP    ┌────────────────┐
│  React SPA │ ───────────────▶ │  Node 서버   │ ─────────▶ │ Python 사이드카│
│ (Vite+TS)  │ ◀─────────────── │ (Hono + Node)│ ◀───────── │   (FastAPI)    │
└────────────┘                  └──────┬───────┘            └────────┬───────┘
                                       │                             │
                                       ▼                             ▼
                               ┌────────────────┐           ┌────────────────┐
                               │  SQLite        │           │ Marker /       │
                               │  + sqlite-vec  │           │ Docling /      │
                               │  + FTS5        │           │ BGE-M3 /       │
                               │  로컬 FS       │           │ kiwipiepy      │
                               └────────────────┘           └────────────────┘
```

- **프론트엔드**: Vite + React 18 + TypeScript + Tailwind v4 + shadcn/ui + TanStack Router/Query + Zustand + react-pdf
- **백엔드**: Node 20+ + Hono + pino + Drizzle ORM + better-sqlite3
- **사이드카**: Python 3.11+ + FastAPI + uvicorn (uv 관리) + Marker / Docling / FlagEmbedding(BGE-M3) / kiwipiepy
- **스토리지**: 로컬 파일시스템 (`data/`) + SQLite + sqlite-vec + FTS5
- **인프라**: Linux VPS 자가 호스팅 + systemd 2유닛(server · sidecar) + Nginx/Caddy

## 빠른 시작

### 개발

```bash
# 사전 요구: Node 20.6+, pnpm 9+, Python 3.11+, uv, sqlite3, sqlite-vec

cp .env.example .env            # SESSION_SECRET, SMTP_*, APP_BASE_URL 등 채우기
pnpm install
pnpm --filter @tunareader/db db:migrate

# 3개 터미널
pnpm sidecar:dev                                     # Python 사이드카 (:8001)
pnpm --filter @tunareader/server dev                 # API 서버 (:3001)
pnpm --filter @tunareader/web dev                    # 웹 (:5173)

# 최초 초대코드 발급
pnpm admin:invite --email you@example.com
# → stdout의 code를 /login에서 사용
```

### 프로덕션

자세한 절차는 [`INSTALL.md`](./INSTALL.md) 참고.

```bash
bash scripts/build-prod.sh
# systemd 유닛 설치 후
sudo systemctl enable --now tunareader-server tunareader-sidecar
```

## 디렉토리 구조

```
tunaReader/
├─ apps/
│  ├─ web/                  # Vite + React 프론트
│  └─ server/               # Hono + Node API
├─ packages/
│  ├─ db/                   # Drizzle 스키마·마이그레이션·vec/fts helpers
│  └─ shared/               # 공유 zod 스키마·타입
├─ sidecar/py/              # Python FastAPI (marker/docling/bge-m3/kiwipiepy)
├─ docs/
│  ├─ agents/               # Architect/Developer/Reviewer 역할 지침
│  └─ plans/                # 마일스톤별 플랜·작업 지시서·리뷰 기록
├─ scripts/                 # 빌드·systemd·Nginx/Caddy 설정 템플릿
├─ data/                    # 런타임 전용(gitignore) — SQLite, 업로드 PDF, 파싱 아티팩트
├─ CLAUDE.md                # tunaFlow 에이전트 핸드오프 문서
└─ INSTALL.md               # 프로덕션 설치 가이드
```

## 개발 방식

tunaReader는 tunaFlow 기반 멀티 에이전트 워크플로우(Architect → Developer → Reviewer)로 개발된다. 각 마일스톤의 설계·작업 지시서·검토 결과는 `docs/plans/`에 보존되어 있다.

## 라이선스

Apache License 2.0. [`LICENSE`](./LICENSE) 참고.
