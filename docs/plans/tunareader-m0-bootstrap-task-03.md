---
plan: tunareader-m0-bootstrap
task: 03
title: 인증(초대코드 + 매직링크 + 세션)
depends_on: [02]
parallel_group: C
---

# Task 03 — 인증(초대코드 + 매직링크 + 세션)

## Changed files

모두 **새 파일**.

서버:
- `apps/server/src/auth/routes.ts` — 인증 라우트 4개
- `apps/server/src/auth/invite.ts` — 초대코드 redeem 로직
- `apps/server/src/auth/magic-link.ts` — 토큰 생성·해시·검증, 메일 발송 호출
- `apps/server/src/auth/session.ts` — 세션 생성/조회/삭제, 쿠키 직렬화·서명·검증
- `apps/server/src/auth/mailer.ts` — nodemailer transporter 팩토리 + 매직링크 템플릿
- `apps/server/src/auth/middleware.ts` — `requireAuth` 미들웨어 (세션 쿠키 → `c.set('user', user)`)
- `apps/server/src/auth/__tests__/auth.spec.ts` — vitest, 핵심 경로 테스트 (3건 이상)

서버 패키지 수정:
- `apps/server/package.json` — deps 추가: `nodemailer@^6.9`, `cookie@^1.0`, `@tunareader/db` 이미 있음. devDeps: `@types/nodemailer`
- `apps/server/src/app.ts` — 라우트 등록: `app.route('/api/auth', authRoutes)`

스크립트:
- `scripts/admin-invite.ts` — CLI로 초대코드 발급 (`tsx scripts/admin-invite.ts --email x@example.com [--count 1]`)

루트 수정:
- `package.json` — 스크립트 추가: `"admin:invite": "tsx --env-file=.env scripts/admin-invite.ts"`

공유:
- `packages/shared/src/auth.ts` — zod 스키마 (`MagicLinkRequest`, `InviteRedeem`), 공유 상수 (`MAGIC_LINK_TTL_MS = 15 * 60 * 1000`)
- `packages/shared/src/index.ts` — export 추가

## Change description

### 엔드포인트 4개

**1. `POST /api/auth/invite/redeem`** — `{ code: string, email: string }`
- `invite_codes`에서 code 조회. `redeemed_at` null + `email`이 요청 email과 대소문자 무시 일치해야 함
- 같은 이메일로 `users` 존재 시 해당 유저 사용, 없으면 신규 생성 (`id = ulid()` — `ulid` 라이브러리 대신 `nanoid(21)` 사용, 단 정렬 가능하도록 prefix 없음)
- `invite_codes.redeemed_at`, `redeemed_by` 업데이트
- **세션은 아직 발급하지 않음**. 응답 `{ userId }`만 반환 → 곧바로 매직링크 요청하도록 프론트 유도
  - 대안으로 자동 매직링크 발송도 가능하나, 초대코드 검증·매직링크 발송을 분리하는 편이 디버깅 용이
- 에러 케이스: 코드 없음(404), 이미 사용됨(409), 이메일 불일치(400)
- **모두 트랜잭션** (`db.transaction(() => {...})`)

**2. `POST /api/auth/magic-link/request`** — `{ email: string }`
- `users` 조회 → 존재하지 않으면 **200 OK with `{ sent: true }`** (유저 열거 방지, 하지만 실제론 발송 안 함). 로그만 남김
- 존재하면 랜덤 토큰 32바이트(`crypto.randomBytes(32).toString('base64url')`) 생성
- SHA-256 해시를 `magic_link_tokens.token_hash`에 저장, `expires_at = now + 15min`
- 발송 URL: `${APP_BASE_URL}/auth/callback?token=<plaintext>`
- 메일 내용: 본문에 URL + "15분 안에 클릭" + "본인 요청이 아니면 무시" 포맷. HTML/텍스트 둘 다
- dev 모드에서는 `nodemailer.getTestMessageUrl()` 프리뷰 URL을 응답 바디에 포함 (`previewUrl`) — **운영에서는 포함 금지**

**3. `GET /api/auth/magic-link/verify?token=...`**
- 쿼리 `token`을 SHA-256 해시 → `magic_link_tokens` 조회
- 조건: `used_at IS NULL` AND `expires_at > now`
- 만족 시: `used_at = now` 업데이트, `sessions` row 생성 (`id = nanoid(32)`, TTL 30일, ua/ip 기록), 쿠키 `tunareader_session` 설정
- 쿠키 속성: `HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure`(운영만). 값은 `sessionId.signature` 형태로 HMAC-SHA256(env.SESSION_SECRET) 서명
- 성공 응답: `c.redirect('/')` (APP_BASE_URL 기반) — 프론트가 `/auth/callback`에서 이 엔드포인트를 호출하므로 fetch + JSON 응답으로 변경해도 무방. **JSON `{ ok: true }` 반환 + 프론트가 리다이렉트**로 설계(Task 04와 호환)
- 실패: 400 `{ error: 'invalid_or_expired' }`

**4. `GET /api/auth/me`**
- `requireAuth` 미들웨어 통과 후 `{ id, email, displayName }` 반환

**추가: `POST /api/auth/logout`**
- 세션 쿠키 조회 → `sessions`에서 삭제 → 쿠키 `Max-Age=0` 덮어써서 삭제
- `requireAuth` 강제 아님 (쿠키 없어도 200 OK)

### 세션 쿠키 설계

- 쿠키 이름: `tunareader_session`
- 값: `{sessionId}.{hmac}` (base64url)
- hmac = HMAC-SHA256(SESSION_SECRET, sessionId). 검증 시 재계산 후 `timingSafeEqual`
- 라이브러리: `cookie` (직렬화), `node:crypto` (HMAC)
- 쿠키에는 **세션 ID만**. 유저 정보는 매 요청마다 DB 조회

### `requireAuth` 미들웨어

```ts
export async function requireAuth(c: Context, next: Next) {
  const raw = c.req.header('cookie') ?? '';
  const parsed = parseCookie(raw)['tunareader_session'];
  if (!parsed) return c.json({ error: 'unauthorized' }, 401);
  const session = await verifyAndLoadSession(parsed);
  if (!session) return c.json({ error: 'unauthorized' }, 401);
  c.set('user', session.user);
  c.set('sessionId', session.id);
  await next();
}
```

만료 세션은 DB에서 **lazy 삭제** (조회 시 발견하면 삭제 후 401).

### 메일러 (dev/prod 분기)

```ts
export async function createMailer() {
  if (env.NODE_ENV === 'development' && !env.SMTP_HOST.includes('.')) {
    // Ethereal 자동 계정 생성
    const test = await nodemailer.createTestAccount();
    return nodemailer.createTransport({ host: 'smtp.ethereal.email', port: 587, auth: { user: test.user, pass: test.pass } });
  }
  return nodemailer.createTransport({
    host: env.SMTP_HOST, port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
}
```

### `scripts/admin-invite.ts`

```
usage: tsx --env-file=.env scripts/admin-invite.ts --email alice@example.com [--count 1]
```
- DB를 직접 열어 `invite_codes`에 rows 삽입 (`code = nanoid(12)` 대문자+숫자)
- 출력: `code\temail\n` 형식으로 stdout

### 테스트(vitest 3건 이상)

1. **초대코드 redeem 성공** — 코드 생성 → 올바른 email로 redeem → `users`에 row 생성 확인
2. **잘못된 이메일 redeem** — 다른 email로 시도 → 400
3. **매직링크 verify 성공** — 토큰 발급(DB에 직접 insert) → verify 호출 → 200 + Set-Cookie 헤더 + `sessions` row 존재
4. **세션 만료 토큰 verify 실패** — `expires_at = now - 1000`로 insert → 400
5. **requireAuth 미들웨어** — 유효 쿠키로 `/api/auth/me` → 200, 쿠키 없으면 401

테스트는 **각 테스트마다 임시 SQLite DB** 사용 (`:memory:` 또는 tmp 파일) + 마이그레이션 실행 헬퍼.

## Dependencies

- **선행 Task**: Task 02 (서버 골격, env, logger, app)
- **npm 패키지**: `nodemailer@^6.9`, `cookie@^1.0`, `nanoid@^5`, `@types/nodemailer`
- **env**: Task 02에서 정의한 SMTP_* 값. 개발 시 Ethereal 계정 자동 생성 가능

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck

# 2) 테스트 실행 (핵심 경로)
pnpm --filter @tunareader/server test
# 기대: 5건 이상 passed

# 3) CLI로 초대코드 발급
pnpm admin:invite --email dev@example.com
# 기대: stdout에 code\temail\n 한 줄

# 4) 수동 E2E (서버 기동 필요)
# Manual: `pnpm --filter @tunareader/server dev` 별 터미널에서 실행

# 4-1) redeem
CODE=$(pnpm admin:invite --email dev2@example.com | awk '{print $1}')
curl -s -X POST http://localhost:3001/api/auth/invite/redeem \
  -H 'content-type: application/json' \
  -d "{\"code\":\"$CODE\",\"email\":\"dev2@example.com\"}" | jq .
# 기대: { "userId": "..." }

# 4-2) 매직링크 요청 (Ethereal dev mode)
curl -s -X POST http://localhost:3001/api/auth/magic-link/request \
  -H 'content-type: application/json' \
  -d '{"email":"dev2@example.com"}' | jq .
# 기대: { "sent": true, "previewUrl": "https://ethereal.email/message/..." }
# Manual: previewUrl 열어 본문의 토큰 URL 확인

# 4-3) verify (token은 위 이메일에서 추출)
curl -s -c cookie.txt "http://localhost:3001/api/auth/magic-link/verify?token=<TOKEN>" | jq .
# 기대: { "ok": true }
test -s cookie.txt

# 4-4) me
curl -s -b cookie.txt http://localhost:3001/api/auth/me | jq .email
# 기대: "dev2@example.com"

# 4-5) logout
curl -s -X POST -b cookie.txt http://localhost:3001/api/auth/logout | jq .ok
# 기대: true
```

## Risks

- **유저 열거 방지**: `magic-link/request`가 미존재 email에 200을 돌려주더라도 타이밍 차이로 유추될 수 있음. 당분간 수용, M2 이후 rate-limit 도입
- **이메일 정규화**: `alice@Example.COM` vs `alice@example.com` → 저장·조회 시 모두 `toLowerCase()`. 초대코드 email과 users.email 모두 소문자화
- **토큰 유출**: URL에 plain token이 들어감 → 이메일 링크가 로그 서버를 거치면 누출 가능. SMTP-TLS 강제, referrer 정책 엄격화(운영에서 `<meta name="referrer" content="no-referrer">`)
- **세션 고정 공격**: verify 성공 시 매번 **신규 세션 ID** 발급 (기존 세션 보존 X)
- **Ethereal 발송 실패**: 인터넷 불가 환경에서 테스트 스위트가 실패할 수 있음 → 테스트는 **mailer 모킹**으로 진행. Ethereal은 dev E2E 검증에서만 사용
- **cookie 라이브러리 버전**: `cookie@1.x`는 ESM 기본. `cookie@0.6.x` 사용 시 import 경로 차이 주의
- **HMAC timing**: `crypto.timingSafeEqual`은 길이 동일 Buffer 필요. 포맷 불일치 쿠키는 **비교 전에 분리 실패**로 401

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/src/routes/health.ts`, `app.ts`(라우트 등록 한 줄 외), `env.ts`, `db.ts`, `logger.ts` (Task 02)
- `apps/web/**` (Task 04)
- `apps/server/src/documents/**`, `sidecar/**` (Task 05, 06)
- `packages/db/src/schema.ts` (Task 01 — 이번 Task에서 스키마 변경 금지)
- `scripts/build-prod.sh`, `scripts/systemd/**` (Task 07)

이 Task가 건드리는 영역: `apps/server/src/auth/**`, `app.ts`의 라우트 등록 1줄, `apps/server/package.json` deps 추가, `scripts/admin-invite.ts`, `packages/shared/src/auth.ts`, 루트 `package.json` 스크립트 1줄.
