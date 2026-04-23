---
plan: tunareader-m1-pdf
task: 02
title: Python 사이드카 — Marker 파싱 실행자
depends_on: [01]
parallel_group: B
---

# Task 02 — Python 사이드카 Marker 파싱 실행자

## Changed files

**수정**:
- `sidecar/py/pyproject.toml` — deps 추가: `marker-pdf>=0.3`, `pillow>=10` (이미지 저장), `python-ulid` 또는 `nanoid` 선택
- `sidecar/py/app/main.py` — `POST /parse` 엔드포인트 추가

**새 파일**:
- `sidecar/py/app/parsing/__init__.py` — 패키지
- `sidecar/py/app/parsing/types.py` — pydantic 모델 (`ParseRequest`, `ParseResponse`, `BlockMeta`)
- `sidecar/py/app/parsing/marker_runner.py` — `run_marker(pdf_path, out_dir, device='cpu') -> ParseResult`
- `sidecar/py/app/parsing/block_extractor.py` — Marker 결과를 `BlockMeta[]`로 정규화
- `sidecar/py/tests/fixtures/small_sample.pdf` — **레포에 커밋 금지**. 대신 `sidecar/py/tests/fetch_fixtures.sh`에서 퍼블릭 도메인 PDF 다운로드
- `sidecar/py/tests/test_marker_runner.py` — smoke (픽스처가 있을 때만 실행, `pytest.mark.skipif`)
- `sidecar/py/tests/fetch_fixtures.sh` — 테스트용 PDF 로컬 다운로드 스크립트

## Change description

### `ParseRequest` / `ParseResponse` 모델 (pydantic)

```python
class ParseRequest(BaseModel):
    document_id: str
    pdf_path: str      # absolute path
    out_dir: str       # absolute path, 서버가 사전 생성
    device: Literal['cpu','auto'] = 'cpu'

class BlockMeta(BaseModel):
    page: int                 # 1-based
    block_type: Literal['text','heading','table','figure','equation','list','code','caption','other']
    bbox: dict                # {"x0":float,"y0":float,"x1":float,"y1":float}
    md_offset_start: int
    md_offset_end: int
    heading_level: int | None = None
    text_preview: str         # <=200자

class ParseResponse(BaseModel):
    status: Literal['succeeded','failed']
    markdown_path: str | None = None
    attachments_dir: str | None = None
    blocks_path: str | None = None       # blocks.json
    blocks_count: int = 0
    took_ms: int
    error: str | None = None
```

### `POST /parse` 엔드포인트

```python
@app.post('/parse', response_model=ParseResponse)
def parse(req: ParseRequest) -> ParseResponse:
    t0 = time.monotonic()
    try:
        result = run_marker(Path(req.pdf_path), Path(req.out_dir), device=req.device)
        return ParseResponse(
            status='succeeded',
            markdown_path=str(result.markdown_path),
            attachments_dir=str(result.attachments_dir),
            blocks_path=str(result.blocks_path),
            blocks_count=result.blocks_count,
            took_ms=int((time.monotonic()-t0)*1000),
        )
    except Exception as exc:
        logger.exception('parse failed')
        return ParseResponse(
            status='failed',
            took_ms=int((time.monotonic()-t0)*1000),
            error=f'{type(exc).__name__}: {exc}'
        )
```

- **5xx로 떨어뜨리지 않음**. `failed`도 200 JSON. 서버 워커는 `status` 필드로 판정
- 시간 초과는 서버 측에서 AbortSignal 처리 (사이드카는 신호를 받으면 정상 500 종료 → 서버가 `failed`로 기록)
- `/health`는 기존 유지. Marker 로드 여부와 무관하게 200 (cold start 보호)

### `marker_runner.py` 핵심 로직

```python
def run_marker(pdf_path: Path, out_dir: Path, device: str='cpu') -> MarkerResult:
    out_dir.mkdir(parents=True, exist_ok=True)
    attachments_dir = out_dir / 'attachments'
    attachments_dir.mkdir(exist_ok=True)

    # Marker API 호출 (버전에 따라 인터페이스 조정)
    from marker.converters.pdf import PdfConverter
    from marker.models import create_model_dict

    converter = PdfConverter(artifact_dict=create_model_dict())  # device 설정은 마커 ver 의존
    rendered = converter(str(pdf_path))
    # rendered: markdown 본문 + 블록 트리(또는 유사 구조) + 이미지 딕셔너리

    markdown_text, images = extract_markdown_and_images(rendered)
    blocks = extract_blocks(rendered, markdown_text)

    # 이미지 저장
    for name, img_bytes in images.items():
        (attachments_dir / name).write_bytes(img_bytes)

    # 마크다운 저장
    md_path = out_dir / 'markdown.md'
    md_path.write_text(markdown_text, encoding='utf-8')

    # blocks.json 저장
    blocks_path = out_dir / 'blocks.json'
    blocks_path.write_text(json.dumps([b.model_dump() for b in blocks], ensure_ascii=False), encoding='utf-8')

    # parse.log는 stdout으로 이미 기록됨

    return MarkerResult(markdown_path=md_path, attachments_dir=attachments_dir, blocks_path=blocks_path, blocks_count=len(blocks))
```

### `block_extractor.py` — 블록 정규화

Marker 결과에서 **페이지별 블록**을 순회하며 스키마(Task 01)의 `BlockMeta`로 정규화.

핵심:
- **좌표계 정규화**: Marker가 제공하는 좌표를 PDF 포인트 기준 `(x0,y0,x1,y1)`으로 맞춤. Marker 버전에 따라 이미 PDF 좌표를 줄 수도, 페이지 이미지 픽셀 좌표를 줄 수도 있음 → 페이지 크기(`width`, `height`) 기준으로 **정규화된 0~1 좌표 대신 실제 포인트값** 유지하되, **`meta.json`에 각 페이지 크기 기록**(Task 04/05에서 PDF.js viewport와 교차 변환)
- `block_type` 매핑: Marker 타입(`Text`, `SectionHeader`, `TableGroup`, `FigureGroup`, `Equation`, `ListItem`, `Code`, `Caption`)을 스키마 enum에 매핑. 미지 타입은 `'other'`
- `heading_level`: SectionHeader의 레벨(h1~h6) 추출. Marker가 제공하지 않으면 `#` 개수로 후처리
- `md_offset_start/end`: 블록 텍스트를 마크다운 원문에서 검색해 첫 매치 위치로 (충돌 시 **순차 탐색** — 같은 문자열이 여러 번 나오면 `last_offset + 1`부터 탐색)
- `text_preview`: `block.text[:200]` (공백 트림)

**반환 `meta.json`** (blocks.json과 별도):
```json
{
  "pages": [{"page": 1, "width": 612.0, "height": 792.0}, ...],
  "marker_version": "...",
  "parsed_at": "2026-04-23T06:45:00Z"
}
```
→ `out_dir/meta.json`에 저장. (Task 04/05 좌표 변환에 사용)

### `pyproject.toml` 변경

```toml
[project]
dependencies = [
  "fastapi>=0.115",
  "uvicorn[standard]>=0.32",
  "pydantic>=2.9",
  "pydantic-settings>=2.5",
  "marker-pdf>=0.3",
  "Pillow>=10",
]

[dependency-groups]
dev = [
  "pytest>=8",
  "httpx>=0.27",
]
```

### 테스트

`test_marker_runner.py`:
```python
import pytest
from pathlib import Path
FIXTURE = Path(__file__).parent / 'fixtures' / 'small_sample.pdf'

@pytest.mark.skipif(not FIXTURE.exists(), reason='fixture PDF not downloaded')
def test_marker_runs(tmp_path):
    from app.parsing.marker_runner import run_marker
    result = run_marker(FIXTURE, tmp_path, device='cpu')
    assert result.markdown_path.exists()
    assert result.blocks_count > 0
    import json
    blocks = json.loads(result.blocks_path.read_text())
    assert all('page' in b and 'bbox' in b for b in blocks)
```

`fetch_fixtures.sh` (짧게):
```bash
#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/fixtures" && mkdir -p .
curl -sSL -o small_sample.pdf https://www.africau.edu/images/default/sample.pdf
```

실제 Marker 실행은 모델 다운로드가 필요하므로 **CI에서는 skip 기본**. 로컬에서 개발자가 `bash fetch_fixtures.sh && uv run pytest`로 1회 검증.

## Dependencies

- **선행 Task**: Task 01 (스키마의 `block_type`, `heading_level` 필드 정의)
- **Python**: 3.11+
- **시스템**: Marker 모델 캐시 공간 여유(~2-4GB). 최초 실행 시 HuggingFace에서 다운로드
- **uv**: `uv sync`로 의존성 해결

## Verification

```bash
# 1) uv sync
(cd sidecar/py && uv sync)

# 2) 사이드카 기동
# Manual: 별 터미널에서 `pnpm sidecar:dev`

# 3) /health는 그대로 동작
curl -s http://127.0.0.1:8001/health | jq .status
# 기대: "ok"

# 4) 작은 샘플 PDF 파싱 (fixture 다운로드 전제)
bash sidecar/py/tests/fetch_fixtures.sh
curl -s -X POST http://127.0.0.1:8001/parse \
  -H 'content-type: application/json' \
  -d "{\"document_id\":\"test\",\"pdf_path\":\"$PWD/sidecar/py/tests/fixtures/small_sample.pdf\",\"out_dir\":\"/tmp/marker-out-$$\",\"device\":\"cpu\"}" \
  > /tmp/parse-resp.json
jq .status /tmp/parse-resp.json
# 기대: "succeeded"
jq .blocks_count /tmp/parse-resp.json
# 기대: 1 이상

# 5) 아티팩트 확인
ls "$(jq -r .markdown_path /tmp/parse-resp.json)"
ls "$(jq -r .blocks_path /tmp/parse-resp.json)"
ls "$(jq -r .attachments_dir /tmp/parse-resp.json)/"
# Manual: 이미지 있으면 attachments/에 PNG 생성 확인

# 6) 단위 테스트 (fixture 있을 때)
(cd sidecar/py && uv run pytest -q)
# 기대: test_marker_runs passed (또는 skipped 메시지 1건)

# 7) 실패 케이스 — 존재하지 않는 경로
curl -s -X POST http://127.0.0.1:8001/parse \
  -H 'content-type: application/json' \
  -d '{"document_id":"x","pdf_path":"/tmp/nonexistent.pdf","out_dir":"/tmp/x"}' \
  | jq .status
# 기대: "failed"
```

## Risks

- **Marker 모델 다운로드 시간**: 최초 요청 시 수 분. systemd 유닛 로그에 경고. INSTALL.md에서 "사전 워밍업" 안내 권장(M2 이후 Task 07 업데이트에서)
- **메모리 사용량**: Marker CPU 모드도 4~8GB RAM 사용 가능. 2GB VM에서는 OOM — INSTALL.md 최소 사양을 **8GB 권장**으로 업데이트해야 함(Task 06 또는 별도 INSTALL 업데이트)
- **Marker API 변경**: `marker-pdf>=0.3`의 API가 버전별로 바뀜. 0.3.x 기준으로 작성하고 주요 호출부는 **얇은 어댑터 함수**로 격리해 버전 업데이트 대응
- **좌표계 추정 오류**: bbox 단위가 PDF 포인트인지 이미지 픽셀인지 Marker 버전별로 다름. `meta.json`에 명시하고 Task 04/05에서 `viewport.scale`로 변환. 초기 구현에서 불일치 발견 시 Task 05에서 보정
- **md_offset 매칭 실패**: 블록 텍스트가 마크다운에 정확히 나타나지 않을 수 있음(표·이미지는 플레이스홀더로 대체됨). 이 경우 `md_offset_start == md_offset_end == -1`로 저장. Task 05 IoU 매칭은 오프셋이 아닌 bbox 기반이라 영향 없음
- **이미지 파일명 충돌**: Marker가 `0_image_0.png` 형식으로 생성. 고유성은 보장되나 외부에서 쓰기 전 sanitize — 이미 Marker가 생성하므로 외부 입력 아님
- **fixture 비커밋 원칙**: PDF는 저작권 이슈가 있어 fetch 스크립트로만. CI에서 fixture 없으면 smoke 테스트는 skip되고 실제 검증은 로컬/수동

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/**` (Task 01)
- `apps/server/**` (Task 03, 05)
- `apps/web/**` (Task 04, 05, 06)
- `sidecar/py/app/settings.py`, `logging_config.py` (M0) — `/parse` 엔드포인트용 설정이 추가로 필요하면 예외, 단 기존 동작 유지
- `scripts/**`, `INSTALL.md`

이 Task가 건드리는 영역: `sidecar/py/pyproject.toml`, `sidecar/py/app/main.py`(엔드포인트 추가만), `sidecar/py/app/parsing/**`, `sidecar/py/tests/**`.
