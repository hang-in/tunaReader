---
plan: tunareader-m2
task: 03
title: Python 사이드카 — BGE-M3 + kiwipiepy + Docling
depends_on: []
parallel_group: A
---

# Task 03 — Python 사이드카: BGE-M3 + kiwipiepy + Docling

## Changed files

**수정**:
- `sidecar/py/pyproject.toml` — deps 추가:
  - `FlagEmbedding>=1.3` (BGE-M3 공식 래퍼)
  - `torch>=2.2` (FlagEmbedding 의존, CPU 휠 사용)
  - `kiwipiepy>=0.17`
  - `docling>=2`
- `sidecar/py/app/main.py` — 신규 엔드포인트 3개 + `/parse`에 `backend` 파라미터 추가
- `sidecar/py/app/parsing/marker_runner.py` — 기존 로직 유지, factory 함수로 리팩터(선택). 필수 아님
- `sidecar/py/app/parsing/types.py` — `ParseRequest`에 `backend: Literal['marker','docling'] = 'marker'` 필드 추가

**새 파일**:
- `sidecar/py/app/embedding/__init__.py`
- `sidecar/py/app/embedding/bge_m3.py` — lazy 싱글톤 로드 + `embed(texts)` 함수
- `sidecar/py/app/tokenize/__init__.py`
- `sidecar/py/app/tokenize/kiwi.py` — lazy 싱글톤 + `tokenize(text) -> str`
- `sidecar/py/app/parsing/docling_runner.py` — `run_docling(pdf_path, out_dir) -> ParseResult` (Marker와 동일 반환 스키마)
- `sidecar/py/tests/test_tokenize.py` — kiwipiepy smoke
- `sidecar/py/tests/test_embed.py` — 모델 없이 호출부 검증(mock) 또는 `@pytest.mark.slow` skip
- `sidecar/py/tests/test_docling.py` — fixture skip 패턴

## Change description

### A. `embedding/bge_m3.py` — lazy 싱글톤

```python
from threading import Lock
from typing import List, Optional
import os

_MODEL = None
_LOCK = Lock()

def _get_model():
    global _MODEL
    if _MODEL is None:
        with _LOCK:
            if _MODEL is None:
                from FlagEmbedding import BGEM3FlagModel
                device = os.environ.get('BGE_M3_DEVICE', 'cpu')
                _MODEL = BGEM3FlagModel('BAAI/bge-m3', use_fp16=False, device=device)
    return _MODEL

def embed(texts: List[str]) -> List[List[float]]:
    model = _get_model()
    result = model.encode(
        texts,
        batch_size=min(32, len(texts)),
        max_length=512,
        return_dense=True,
        return_sparse=False,
        return_colbert_vecs=False,
    )
    # dense vectors (numpy array) → Python float list
    return [vec.tolist() for vec in result['dense_vecs']]
```

- **warm-up**: `POST /warmup`에서 `embed(['warmup'])` 1회 호출로 모델 초기화
- `max_length=512`는 BGE-M3 기본. 청크 토큰 수 300 기준 여유 있음

### B. `tokenize/kiwi.py`

```python
from threading import Lock
from typing import Optional

_KIWI = None
_LOCK = Lock()

def _get_kiwi():
    global _KIWI
    if _KIWI is None:
        with _LOCK:
            if _KIWI is None:
                from kiwipiepy import Kiwi
                _KIWI = Kiwi()
    return _KIWI

def tokenize(text: str) -> str:
    """Return whitespace-joined morphemes (form only) for FTS5 BM25 indexing."""
    kiwi = _get_kiwi()
    tokens = kiwi.tokenize(text)
    # form만 추출. 품사 태그는 제거(BM25엔 노이즈)
    # 조사·어미 등은 유지(쿼리 매칭 일관성)
    return ' '.join(t.form for t in tokens)

def tokenize_with_tags(text: str) -> list:
    """디버깅용. FTS5 인덱싱엔 사용하지 않음."""
    kiwi = _get_kiwi()
    return [(t.form, t.tag) for t in kiwi.tokenize(text)]
```

- **정책**: 조사·어미 포함 유지. 검색어도 동일하게 처리하면 매칭 일관성 확보
- 불용어 제거는 하지 않음(BM25는 빈도로 자동 조정)

### C. `parsing/docling_runner.py`

```python
from pathlib import Path
from .types import MarkerResult  # 공통 결과 타입 재사용
import json

def run_docling(pdf_path: Path, out_dir: Path) -> MarkerResult:
    out_dir.mkdir(parents=True, exist_ok=True)
    attachments_dir = out_dir / 'attachments'
    attachments_dir.mkdir(exist_ok=True)

    from docling.document_converter import DocumentConverter
    converter = DocumentConverter()
    result = converter.convert(str(pdf_path))
    doc = result.document

    markdown_text = doc.export_to_markdown()
    # Docling의 블록/페이지 정보 추출 → Marker와 동일한 BlockMeta 스키마로 정규화
    blocks = extract_docling_blocks(doc, markdown_text)

    md_path = out_dir / 'markdown.md'
    md_path.write_text(markdown_text, encoding='utf-8')
    blocks_path = out_dir / 'blocks.json'
    blocks_path.write_text(json.dumps([b.model_dump() for b in blocks], ensure_ascii=False), encoding='utf-8')

    return MarkerResult(
        markdown_path=md_path,
        attachments_dir=attachments_dir,
        blocks_path=blocks_path,
        blocks_count=len(blocks),
    )
```

- Marker와 **동일한 `blocks.json` 스키마**를 유지(Task 03 서버 로더가 포맷 의존). 블록 타입 매핑 테이블 유지
- Docling의 meta.json(페이지 크기)도 Marker와 동일하게 생성

### D. `main.py` 엔드포인트 추가

```python
from .embedding.bge_m3 import embed as bge_embed
from .tokenize.kiwi import tokenize as kiwi_tokenize
from .parsing.marker_runner import run_marker
from .parsing.docling_runner import run_docling

class EmbedRequest(BaseModel):
    texts: list[str]
class EmbedResponse(BaseModel):
    vectors: list[list[float]]
    dim: int

@app.post('/embed', response_model=EmbedResponse)
def embed(req: EmbedRequest) -> EmbedResponse:
    if len(req.texts) == 0:
        return EmbedResponse(vectors=[], dim=1024)
    if len(req.texts) > 64:
        raise HTTPException(400, 'max 64 texts per batch')
    vecs = bge_embed(req.texts)
    return EmbedResponse(vectors=vecs, dim=1024)

class TokenizeRequest(BaseModel):
    text: str
class TokenizeResponse(BaseModel):
    tokens: str

@app.post('/tokenize', response_model=TokenizeResponse)
def tokenize(req: TokenizeRequest) -> TokenizeResponse:
    return TokenizeResponse(tokens=kiwi_tokenize(req.text))

@app.post('/warmup')
def warmup():
    bge_embed(['warmup'])
    kiwi_tokenize('초기화')
    return {'status': 'warm'}
```

### E. `/parse`에 backend 분기

```python
@app.post('/parse', response_model=ParseResponse)
def parse(req: ParseRequest) -> ParseResponse:
    t0 = time.monotonic()
    try:
        if req.backend == 'docling':
            result = run_docling(Path(req.pdf_path), Path(req.out_dir))
        else:
            result = run_marker(Path(req.pdf_path), Path(req.out_dir), device=req.device)
        return ParseResponse(
            status='succeeded',
            markdown_path=str(result.markdown_path),
            attachments_dir=str(result.attachments_dir),
            blocks_path=str(result.blocks_path),
            blocks_count=result.blocks_count,
            took_ms=int((time.monotonic() - t0) * 1000),
        )
    except Exception as exc:
        logger.exception('parse failed')
        return ParseResponse(
            status='failed',
            took_ms=int((time.monotonic() - t0) * 1000),
            error=f'{type(exc).__name__}: {exc}',
        )
```

`types.py`:
```python
class ParseRequest(BaseModel):
    document_id: str
    pdf_path: str
    out_dir: str
    device: Literal['cpu','auto'] = 'cpu'
    backend: Literal['marker','docling'] = 'marker'
```

### F. 테스트

`test_tokenize.py`:
```python
def test_tokenize_korean():
    from app.tokenize.kiwi import tokenize
    out = tokenize('금융보고서를 분석합니다')
    assert '금융' in out or '보고' in out  # 최소 하나
    assert isinstance(out, str)
```

`test_embed.py`:
```python
import pytest
@pytest.mark.slow
def test_embed_smoke():
    from app.embedding.bge_m3 import embed
    v = embed(['hello'])
    assert len(v) == 1 and len(v[0]) == 1024
```

`@pytest.mark.slow`는 기본 skip(pytest.ini에 `addopts = -m 'not slow'`)으로 처리. CI는 fast만 실행.

`test_docling.py`:
```python
import pytest
from pathlib import Path
FIX = Path(__file__).parent / 'fixtures' / 'small_sample.pdf'
@pytest.mark.skipif(not FIX.exists(), reason='fixture')
def test_docling_runs(tmp_path):
    from app.parsing.docling_runner import run_docling
    r = run_docling(FIX, tmp_path)
    assert r.markdown_path.exists()
```

### G. pyproject.toml

```toml
[project]
dependencies = [
  "fastapi>=0.115",
  "uvicorn[standard]>=0.32",
  "pydantic>=2.9",
  "pydantic-settings>=2.5",
  "marker-pdf>=0.3",
  "Pillow>=10",
  "FlagEmbedding>=1.3",
  "torch>=2.2",
  "kiwipiepy>=0.17",
  "docling>=2",
]

[tool.pytest.ini_options]
markers = ["slow: requires model download"]
addopts = "-m 'not slow'"
```

## Dependencies

- **선행 Task**: 없음
- **Python**: 3.11+
- **디스크**: BGE-M3 ~2.3GB, Docling 모델 ~수백 MB
- **uv**: `uv sync` 재실행 필요

## Verification

```bash
# 1) uv sync (꽤 오래 걸릴 수 있음)
(cd sidecar/py && uv sync)

# 2) 사이드카 기동
# Manual: `pnpm sidecar:dev`

# 3) 기존 /health 유지
curl -s http://127.0.0.1:8001/health | jq .status

# 4) /tokenize
curl -s -X POST http://127.0.0.1:8001/tokenize \
  -H 'content-type: application/json' \
  -d '{"text":"금융보고서 분석"}' | jq -r .tokens
# 기대: 공백 구분 형태소 문자열 출력

# 5) /embed (모델 다운로드가 필요 — 최초 실행 오래 걸림)
curl -s -X POST http://127.0.0.1:8001/embed \
  -H 'content-type: application/json' \
  -d '{"texts":["hello world","안녕하세요"]}' | jq '.dim'
# 기대: 1024
curl -s -X POST http://127.0.0.1:8001/embed \
  -H 'content-type: application/json' \
  -d '{"texts":["hello"]}' | jq '.vectors | length'
# 기대: 1
curl -s -X POST http://127.0.0.1:8001/embed \
  -H 'content-type: application/json' \
  -d '{"texts":["hello"]}' | jq '.vectors[0] | length'
# 기대: 1024

# 6) /embed 배치 상한 초과 → 400
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:8001/embed \
  -H 'content-type: application/json' \
  -d "$(node -e 'console.log(JSON.stringify({texts: new Array(65).fill("x")}))')"
# 기대: 400

# 7) /parse backend=docling (fixture 필요)
bash sidecar/py/tests/fetch_fixtures.sh  # 기존 스크립트
curl -s -X POST http://127.0.0.1:8001/parse \
  -H 'content-type: application/json' \
  -d "{\"document_id\":\"t\",\"pdf_path\":\"$PWD/sidecar/py/tests/fixtures/small_sample.pdf\",\"out_dir\":\"/tmp/docling-$$\",\"backend\":\"docling\"}" | jq .status
# 기대: "succeeded"

# 8) 빠른 pytest (slow 제외)
(cd sidecar/py && uv run pytest -q)
# 기대: test_tokenize passed, test_embed skipped(slow), test_docling passed or skipped
```

## Risks

- **FlagEmbedding + torch 설치 시간**: 수 분. 처음 `uv sync`는 오래 걸림. INSTALL.md에 안내
- **디스크 소비**: HuggingFace 캐시가 `$HOME/.cache/huggingface`에 ~3-4GB. 운영 유저 홈 디렉토리 확보 필요
- **Docling API 변동**: 2.x 초기라 breaking change 가능. `docling.document_converter`와 `export_to_markdown()` 경로는 2.0~2.2 기준. 상이 시 어댑터 함수에서 흡수
- **Docling 블록 추출 스키마 차이**: Marker와 블록 구조가 다를 수 있음 — `extract_docling_blocks`가 Marker 결과와 **같은 JSON 키**로 반환하는 게 핵심. 차이가 크면 M2 완료 후 품질 비교 필요
- **kiwipiepy 초기 로드**: 사전 읽기에 수백 ms. lazy 로드로 health 영향 없음
- **GPU 자동 사용**: FlagEmbedding이 `device='cpu'` 강제 지정 시 GPU 무시. env로 제어. M2 배포는 CPU 전제
- **메모리**: BGE-M3 FP32 모드에서 ~2GB RAM. 8GB VM에서도 마지널. 16GB 권장 (INSTALL.md 업데이트는 Task 02에서)

## Scope boundary

이 Task에서 **수정 금지**:
- `packages/db/**` (Task 01, 02)
- `apps/server/**` (Task 04, 05, 06) — 단, 사이드카 client에 `/embed`·`/tokenize` 함수 추가는 Task 04가 담당
- `apps/web/**`
- `scripts/**`, `INSTALL.md` (Task 02가 sqlite-vec 섹션, 디스크 사양은 본 Task나 Task 02 중 어디서 건드려도 무방하지만 본 Task는 건드리지 않음)
- `sidecar/py/app/settings.py`, `logging_config.py`, `sidecar/py/tests/fetch_fixtures.sh` 기존 부분 (유지)

이 Task가 건드리는 영역: `sidecar/py/pyproject.toml`, `sidecar/py/app/main.py`(엔드포인트·분기 추가), `sidecar/py/app/embedding/**`, `sidecar/py/app/tokenize/**`, `sidecar/py/app/parsing/docling_runner.py`, `sidecar/py/app/parsing/types.py`(`backend` 필드 추가), `sidecar/py/tests/test_tokenize.py`·`test_embed.py`·`test_docling.py`.
