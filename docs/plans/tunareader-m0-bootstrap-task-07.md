---
plan: tunareader-m0-bootstrap
task: 07
title: 배포 구성(systemd 유닛 + 빌드 스크립트 + INSTALL.md)
depends_on: [02, 05, 06]
parallel_group: E
---

# Task 07 — 배포 구성(systemd 유닛 + 빌드 스크립트 + INSTALL.md)

## Changed files

모두 **새 파일**.

- `scripts/build-prod.sh` — 전체 프로덕션 빌드 (web, server, sidecar 동기화)
- `scripts/systemd/tunareader-server.service` — Node 서버 유닛
- `scripts/systemd/tunareader-sidecar.service` — Python 사이드카 유닛
- `scripts/systemd/README.md` — 유닛 설치·활성화 가이드 (짧게)
- `scripts/nginx/tunareader.conf.example` — 리버스 프록시 예시 (Nginx). Caddy 쓰는 팀이면 참고용
- `scripts/caddy/Caddyfile.example` — Caddy 예시 (간단함)
- `INSTALL.md` — 프로덕션 설치 가이드 (전체 절차)

루트 수정:
- `package.json` — 스크립트 추가: `"build:prod": "bash scripts/build-prod.sh"`

## Change description

### `scripts/build-prod.sh`

```bash
#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "[1/5] pnpm install (frozen)"
pnpm install --frozen-lockfile

echo "[2/5] typecheck"
pnpm -r typecheck

echo "[3/5] web build"
pnpm --filter @tunareader/web build

echo "[4/5] server build"
pnpm --filter @tunareader/server build

echo "[5/5] sidecar sync"
( cd sidecar/py && uv sync --frozen )

echo "OK. Artifacts:"
echo "  - apps/web/dist/"
echo "  - apps/server/dist/"
echo "  - sidecar/py/.venv/"
```

실행 권한 부여.

### systemd 유닛

**`scripts/systemd/tunareader-server.service`**

```ini
[Unit]
Description=tunaReader API server
After=network.target
Wants=tunareader-sidecar.service

[Service]
Type=simple
User=tunareader
Group=tunareader
WorkingDirectory=/opt/tunareader
EnvironmentFile=/etc/tunareader/tunareader.env
ExecStart=/usr/bin/node --env-file=/etc/tunareader/tunareader.env apps/server/dist/index.js
Restart=on-failure
RestartSec=3
StandardOutput=journal
StandardError=journal

# Hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/tunareader/data
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

**`scripts/systemd/tunareader-sidecar.service`**

```ini
[Unit]
Description=tunaReader Python sidecar
After=network.target

[Service]
Type=simple
User=tunareader
Group=tunareader
WorkingDirectory=/opt/tunareader/sidecar/py
EnvironmentFile=/etc/tunareader/tunareader.env
ExecStart=/opt/tunareader/sidecar/py/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
Restart=on-failure
RestartSec=3
StandardOutput=journal
StandardError=journal

NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

**정적 웹 서빙은 systemd 유닛으로 만들지 않고 Nginx/Caddy가 `apps/web/dist`를 직접 서빙**. 이유: Node 프로세스가 정적 파일 서빙하는 것보다 리버스 프록시가 효율적이고 설정이 단순.

### Nginx 예시 (`scripts/nginx/tunareader.conf.example`)

```nginx
server {
    listen 80;
    server_name tunareader.example.com;

    # 운영에서는 certbot으로 TLS 도입 후 443로 리다이렉트
    root /opt/tunareader/apps/web/dist;
    index index.html;

    # SPA fallback
    location / {
        try_files $uri $uri/ /index.html;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket 대비 (M3 이후)
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }

    client_max_body_size 60M;
}
```

### Caddy 예시 (`scripts/caddy/Caddyfile.example`)

```
tunareader.example.com {
    root * /opt/tunareader/apps/web/dist
    try_files {path} /index.html
    file_server

    @api path /api/*
    handle @api {
        reverse_proxy 127.0.0.1:3001
    }

    request_body {
        max_size 60MB
    }
}
```

### `INSTALL.md`

섹션 구성:
1. **시스템 요구사항** — Ubuntu 22.04+ / Debian 12+, 2GB RAM 최소
2. **사전 설치** — Node 20.x, pnpm 9, Python 3.11+, uv, sqlite3, nginx 또는 caddy
3. **사용자/디렉토리 준비** — `useradd -r -s /bin/bash -m -d /opt/tunareader tunareader`, `mkdir -p /etc/tunareader /opt/tunareader/data/pdfs`, 소유자 설정
4. **코드 배포** — git clone 또는 tarball 전개 to `/opt/tunareader`
5. **환경변수 파일 작성** — `/etc/tunareader/tunareader.env` (chmod 640, owner tunareader), `.env.example` 참고하여 작성. `SESSION_SECRET=$(openssl rand -hex 32)`
6. **DB 초기화** — `sudo -u tunareader pnpm --filter @tunareader/db db:migrate`
7. **프로덕션 빌드** — `sudo -u tunareader bash scripts/build-prod.sh`
8. **systemd 유닛 설치** — `cp scripts/systemd/*.service /etc/systemd/system/`, `systemctl daemon-reload`, `systemctl enable --now tunareader-server tunareader-sidecar`
9. **리버스 프록시 설정** — Nginx 또는 Caddy 예시 복사 + 도메인·경로 수정, `systemctl reload nginx`
10. **초대코드 발급** — `sudo -u tunareader node --env-file=/etc/tunareader/tunareader.env /opt/tunareader/node_modules/tsx/dist/cli.mjs scripts/admin-invite.ts --email you@example.com` (또는 루트 디렉토리에서 `pnpm admin:invite`)
11. **TLS 설정** — certbot(Nginx) 또는 Caddy 자동 Let's Encrypt
12. **헬스 체크** — `curl -s https://tunareader.example.com/api/health | jq .status`
13. **로그 확인** — `journalctl -u tunareader-server -f`, `journalctl -u tunareader-sidecar -f`
14. **업데이트 절차** — git pull → `bash scripts/build-prod.sh` → `systemctl restart tunareader-server tunareader-sidecar`
15. **디스크 관리 권고** — `data/` 별도 파티션 권장, rsync/borg 백업 cron 예시

### 루트 `package.json` 스크립트

```json
{
  "scripts": {
    "build:prod": "bash scripts/build-prod.sh"
  }
}
```

## Dependencies

- **선행 Task**: Task 02(서버 빌드 가능), Task 05(업로드 기능 포함), Task 06(사이드카 기동 가능)
- **시스템**: systemd, `systemd-analyze`(검증), nginx 또는 caddy(선택)

## Verification

```bash
# 1) 빌드 스크립트 실행
bash scripts/build-prod.sh
test -f apps/web/dist/index.html
test -f apps/server/dist/index.js
test -d sidecar/py/.venv

# 2) systemd 유닛 문법 검증
systemd-analyze verify scripts/systemd/tunareader-server.service
systemd-analyze verify scripts/systemd/tunareader-sidecar.service
# 기대: 각각 exit 0 (Linux 환경 필요. macOS 개발자는 이 단계 스킵 후 Linux VM에서 확인)

# 3) INSTALL.md 필수 섹션 존재 확인
grep -E '^## ' INSTALL.md | wc -l
# 기대: 10 이상 (15개 섹션 중 일부 수준)

# 4) Nginx 설정 문법 (선택, Nginx 설치된 경우)
# Manual: `sudo nginx -t -c $PWD/scripts/nginx/tunareader.conf.example` — include 관계상 직접 테스트 어려움. 내용 리뷰로 대체
# Manual: Caddy 쓰는 경우 `caddy validate --config scripts/caddy/Caddyfile.example --adapter caddyfile`

# 5) 실제 리눅스 VM에서 end-to-end 설치 (Manual)
# Manual: Ubuntu 22.04 VM에서 INSTALL.md 절차 그대로 따라 실행 → 마지막 curl /api/health가 status:ok
```

## Risks

- **EnvironmentFile 권한**: `/etc/tunareader/tunareader.env`는 chmod 640 + owner tunareader. systemd가 읽을 수 있어야 하므로 권한 미스매치 시 기동 실패
- **ProtectSystem=strict + ReadWritePaths**: `DATA_DIR`이 `/opt/tunareader/data` 밖이면 쓰기 실패. env와 ReadWritePaths 동기화 필수
- **Node --env-file 중복**: systemd `EnvironmentFile` + node `--env-file` 둘 다 쓰면 중복. 택일 권장 — **systemd EnvironmentFile만** 사용, node 플래그는 제거. 단 `SESSION_SECRET` 등 필수 env가 systemd 환경에 없을 경우 즉시 종료되는 fail-fast 동작 유지
- **sqlite-vec 로드**: M0 미사용이나 M2에서 추가 시 서버 유닛에 `LoadModule` 필요할 수 있음. M0 배포에서는 문제 없음
- **uv 캐시 경로**: 루트가 아닌 `tunareader` 유저의 `$HOME`에 캐시 생성. WorkingDirectory와 별개로 `HOME` 환경 필요(systemd는 자동 설정, 단 User 지정 시 필수 확인)
- **리버스 프록시 쿠키**: Nginx가 `proxy_cookie_domain` 설정 없이도 기본 동작하지만, 서브도메인 분기 시 `SameSite` 문제 발생 가능. 초기엔 동일 도메인 사용 전제
- **macOS 개발자의 systemd-analyze 불가**: verification step 2는 Linux에서만. macOS에서는 CI 또는 VM으로 검증
- **PrivateTmp + 파일 업로드 tmp 경로**: Task 05가 `data/tmp`를 사용한다면 `ReadWritePaths`에 포함되어 있어 문제 없음. `/tmp` 사용하면 PrivateTmp로 격리됨(격리 안에서도 쓰기 가능)

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/**`, `apps/web/**`, `sidecar/py/**` (Task 02~06)
- `packages/db/**`, `packages/shared/**` (Task 01)
- `scripts/admin-invite.ts` (Task 03)

이 Task가 건드리는 영역: `scripts/build-prod.sh`, `scripts/systemd/**`, `scripts/nginx/**`, `scripts/caddy/**`, `INSTALL.md`, 루트 `package.json`의 `build:prod` 스크립트 한 줄.
