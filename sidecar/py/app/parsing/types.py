from __future__ import annotations
from typing import Literal
from pydantic import BaseModel


class ParseRequest(BaseModel):
    document_id: str
    pdf_path: str
    out_dir: str
    device: Literal['cpu', 'auto'] = 'cpu'
    backend: Literal['marker', 'docling'] = 'marker'


class BlockMeta(BaseModel):
    page: int
    block_type: Literal['text', 'heading', 'table', 'figure', 'equation', 'list', 'code', 'caption', 'other']
    bbox: dict
    md_offset_start: int
    md_offset_end: int
    heading_level: int | None = None
    text_preview: str


class ParseResponse(BaseModel):
    status: Literal['succeeded', 'failed']
    markdown_path: str | None = None
    attachments_dir: str | None = None
    blocks_path: str | None = None
    blocks_count: int = 0
    took_ms: int
    error: str | None = None
