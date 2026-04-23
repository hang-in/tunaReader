# tunaReader — 프로덕션 설치 가이드

## 1. 시스템 요구사항

- Ubuntu 22.04+ 또는 Debian 12+
- 최소 16GB RAM (BGE-M3 임베딩 모델 ~2GB + 서버/사이드카)
- 20GB+ 디스크 (PDF + HuggingFace 캐시 ~4GB + 데이터)

## sqlite-vec

sqlite-vec는 벡터 유사도 검색에 필요한 SQLite 확장입니다.

- **기본**: `sqlite-vec` npm 패키지가 플랫폼별 네이티브 바이너리를 제공합니다 (linux-x64, linux-arm64, darwin-arm64 등). `pnpm install`로 자동 설치됩니다.
- **수동 설정**: 시스템에 `.so`를 별도 설치한 경우 환경변수로 지정합니다.
  ```env
  SQLITE_VEC_EXT_PATH=/usr/local/lib/vec0.so
  ```
- 마이그레이션 시 sqlite-vec 확장이 로드된 상태여야 `chunks_vec` 가상 테이블이 생성됩니다. `SQLITE_VEC_EXT_PATH`를 지정하지 않으면 npm 패키지 경로를 자동으로 사용합니다.

## BGE-M3 임베딩 모델

임베딩 생성에 `BAAI/bge-m3` 모델을 사용합니다.

- **최초 실행 시**: 사이드카 서버가 시작될 때 HuggingFace Hub에서 자동으로 모델을 다운로드합니다 (~2.3GB).
- **캐시 위치**: `$HOME/.cache/huggingface/hub/`
- CPU 전용 실행을 기본으로 합니다 (`use_fp16=False`). GPU를 사용하려면:
  ```env
  BGE_M3_DEVICE=cuda
  ```

## 2. 사전 설치

```bash
# Node.js 20.x
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# pnpm 9
npm install -g pnpm@9

# Python 3.11+
sudo apt-get install -y python3.11 python3.11-venv

# uv (Python 패키지 관리)
curl -LsSf https://astral.sh/uv/install.sh | sh

# sqlite3 (선택, 진단용)
sudo apt-get install -y sqlite3

# Nginx 또는 Caddy (선택)
sudo apt-get install -y nginx
```

> **중요**: Node 20.6+ 필요 (`--env-file` 플래그 지원). 20.0~20.5는 미지원.

## 3. 사용자 및 디렉토리 준비

```bash
sudo useradd -r -s /bin/bash -m -d /opt/tunareader tunareader
sudo mkdir -p /etc/tunareader /opt/tunareader/data/pdfs
sudo chown -R tunareader:tunareader /opt/tunareader /etc/tunareader
```

## 4. 코드 배포

```bash
# Git clone
sudo -u tunareader git clone <REPO_URL> /opt/tunareader

# 또는 tarball 전개
sudo tar -xzf tunareader.tar.gz -C /opt/tunareader --strip-components=1
sudo chown -R tunareader:tunareader /opt/tunareader
```

## 5. 환경변수 파일 작성

```bash
sudo cp /opt/tunareader/.env.example /etc/tunareader/tunareader.env
sudo chmod 640 /etc/tunareader/tunareader.env
sudo chown tunareader:tunareader /etc/tunareader/tunareader.env
```

아래 값들을 실제 값으로 수정하세요:

```bash
sudo -u tunareader nano /etc/tunareader/tunareader.env
```

필수 설정:

```env
NODE_ENV=production
APP_BASE_URL=https://tunareader.example.com
SESSION_SECRET=<openssl rand -hex 32 으로 생성>
DB_PATH=/opt/tunareader/data/tunareader.db
DATA_DIR=/opt/tunareader/data
SMTP_HOST=<SMTP 서버>
SMTP_PORT=587
SMTP_USER=<SMTP 계정>
SMTP_PASS=<SMTP 비밀번호>
SMTP_FROM=tunaReader <noreply@example.com>
```

SESSION_SECRET 생성:

```bash
openssl rand -hex 32
```

## 6. 프로덕션 빌드

의존성 설치(pnpm install)와 빌드를 먼저 실행합니다. `tsx`·Drizzle CLI 등 workspace 도구가 이 단계에서 설치됩니다.

```bash
sudo -u tunareader bash /opt/tunareader/scripts/build-prod.sh
```

## 7. DB 초기화

빌드 완료 후 마이그레이션을 실행합니다(`tsx`와 Drizzle이 이미 설치된 상태).

```bash
sudo -u tunareader pnpm --filter @tunareader/db db:migrate
```

## 8. systemd 유닛 설치

```bash
sudo cp /opt/tunareader/scripts/systemd/*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tunareader-server tunareader-sidecar
```

상태 확인:

```bash
sudo systemctl status tunareader-server tunareader-sidecar
```

## 9. 리버스 프록시 설정

### Nginx

```bash
sudo cp /opt/tunareader/scripts/nginx/tunareader.conf.example \
  /etc/nginx/sites-available/tunareader.conf
sudo ln -s /etc/nginx/sites-available/tunareader.conf \
  /etc/nginx/sites-enabled/
# 도메인 수정 후
sudo nginx -t && sudo systemctl reload nginx
```

### Caddy

```bash
sudo cp /opt/tunareader/scripts/caddy/Caddyfile.example /etc/caddy/Caddyfile
# 도메인 수정 후
sudo systemctl reload caddy
```

## 10. 초대코드 발급

```bash
sudo -u tunareader \
  node --env-file=/etc/tunareader/tunareader.env \
  /opt/tunareader/node_modules/.bin/tsx \
  /opt/tunareader/scripts/admin-invite.ts \
  --email you@example.com
```

또는 프로젝트 루트에서:

```bash
cd /opt/tunareader
sudo -u tunareader pnpm admin:invite --email you@example.com
```

## 11. TLS 설정

### Nginx + Let's Encrypt (certbot)

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d tunareader.example.com
```

### Caddy

Caddy는 Let's Encrypt를 자동으로 처리합니다. 도메인만 설정하면 됩니다.

## 12. 헬스 체크

```bash
curl -s https://tunareader.example.com/api/health | jq .status
# 기대: "ok"
```

## 13. 로그 확인

```bash
journalctl -u tunareader-server -f
journalctl -u tunareader-sidecar -f
```

## 14. 업데이트 절차

```bash
cd /opt/tunareader
sudo -u tunareader git pull
sudo -u tunareader bash scripts/build-prod.sh
sudo systemctl restart tunareader-server tunareader-sidecar
```

## 15. 디스크 관리 권고

- `data/` 디렉토리는 별도 파티션 마운트를 권장합니다.
- 정기 백업 예시 (rsync):

```bash
# crontab -e (tunareader 유저)
0 3 * * * rsync -az /opt/tunareader/data/ backup-host:/backup/tunareader/data/
```

- `data/tunareader.db` 백업 시 `.db-wal` 파일도 함께 백업하세요.
