import logging
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from .settings import settings
from .logging_config import configure_logging
from .parsing.types import ParseRequest, ParseResponse

configure_logging(settings.log_level)

logger = logging.getLogger(__name__)

app = FastAPI(title="tunaReader sidecar", version="0.1.0")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "version": "0.1.0"}


class EchoRequest(BaseModel):
    message: str


@app.post("/echo")
def echo(req: EchoRequest) -> dict:
    return {"echo": req.message}


@app.post("/parse", response_model=ParseResponse)
def parse(req: ParseRequest) -> ParseResponse:
    t0 = time.monotonic()
    try:
        if req.backend == 'docling':
            from .parsing.docling_runner import run_docling
            result = run_docling(Path(req.pdf_path), Path(req.out_dir))
        else:
            from .parsing.marker_runner import run_marker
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


class EmbedRequest(BaseModel):
    texts: list[str]


class EmbedResponse(BaseModel):
    vectors: list[list[float]]
    dim: int


@app.post("/embed", response_model=EmbedResponse)
def embed(req: EmbedRequest) -> EmbedResponse:
    if len(req.texts) == 0:
        return EmbedResponse(vectors=[], dim=1024)
    if len(req.texts) > 64:
        raise HTTPException(status_code=400, detail='max 64 texts per batch')
    from .embedding.bge_m3 import embed as bge_embed
    vecs = bge_embed(req.texts)
    return EmbedResponse(vectors=vecs, dim=1024)


class TokenizeRequest(BaseModel):
    text: str


class TokenizeResponse(BaseModel):
    tokens: str


@app.post("/tokenize", response_model=TokenizeResponse)
def tokenize(req: TokenizeRequest) -> TokenizeResponse:
    from .tokenize.kiwi import tokenize as kiwi_tokenize
    return TokenizeResponse(tokens=kiwi_tokenize(req.text))


@app.post("/warmup")
def warmup() -> dict:
    from .embedding.bge_m3 import embed as bge_embed
    from .tokenize.kiwi import tokenize as kiwi_tokenize
    bge_embed(['warmup'])
    kiwi_tokenize('초기화')
    return {'status': 'warm'}
