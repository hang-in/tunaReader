from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import List

from .marker_runner import MarkerResult
from .types import BlockMeta

logger = logging.getLogger(__name__)


def run_docling(pdf_path: Path, out_dir: Path) -> MarkerResult:
    out_dir.mkdir(parents=True, exist_ok=True)
    attachments_dir = out_dir / 'attachments'
    attachments_dir.mkdir(exist_ok=True)

    from docling.document_converter import DocumentConverter
    converter = DocumentConverter()
    result = converter.convert(str(pdf_path))
    doc = result.document

    markdown_text = doc.export_to_markdown()
    blocks = _extract_docling_blocks(doc, markdown_text)

    md_path = out_dir / 'markdown.md'
    md_path.write_text(markdown_text, encoding='utf-8')

    blocks_path = out_dir / 'blocks.json'
    blocks_path.write_text(
        json.dumps([b.model_dump() for b in blocks], ensure_ascii=False),
        encoding='utf-8',
    )

    _write_meta_json(out_dir, doc)

    logger.info('docling finished: %d blocks, markdown %d chars', len(blocks), len(markdown_text))
    return MarkerResult(
        markdown_path=md_path,
        attachments_dir=attachments_dir,
        blocks_path=blocks_path,
        blocks_count=len(blocks),
    )


_DOCLING_LABEL_MAP: dict[str, str] = {
    'title': 'heading',
    'section_header': 'heading',
    'text': 'text',
    'list_item': 'list',
    'table': 'table',
    'picture': 'figure',
    'formula': 'equation',
    'code': 'code',
    'caption': 'caption',
    'page_header': 'other',
    'page_footer': 'other',
    'footnote': 'other',
}

_VALID_BLOCK_TYPES = {'text', 'heading', 'table', 'figure', 'equation', 'list', 'code', 'caption', 'other'}


def _extract_docling_blocks(doc, markdown_text: str) -> List[BlockMeta]:
    blocks: List[BlockMeta] = []
    md_offset = 0

    for element, _level in doc.iterate_items():
        label = getattr(element, 'label', None)
        if label is None:
            continue

        label_str = str(label.value) if hasattr(label, 'value') else str(label)
        block_type = _DOCLING_LABEL_MAP.get(label_str, 'other')
        if block_type not in _VALID_BLOCK_TYPES:
            block_type = 'other'

        text = element.text if hasattr(element, 'text') and element.text else ''
        page = 1
        bbox = {'x0': 0.0, 'y0': 0.0, 'x1': 0.0, 'y1': 0.0}

        prov = getattr(element, 'prov', None)
        if prov and len(prov) > 0:
            p = prov[0]
            page = getattr(p, 'page_no', 1) or 1
            bb = getattr(p, 'bbox', None)
            if bb is not None:
                bbox = {
                    'x0': float(getattr(bb, 'l', 0) or 0),
                    'y0': float(getattr(bb, 't', 0) or 0),
                    'x1': float(getattr(bb, 'r', 0) or 0),
                    'y1': float(getattr(bb, 'b', 0) or 0),
                }

        heading_level = None
        if block_type == 'heading':
            heading_level = getattr(element, 'level', 1) or 1

        text_in_md = text[:200] if text else ''
        idx = markdown_text.find(text[:50], md_offset) if text else -1
        if idx == -1:
            idx = md_offset

        end_idx = idx + len(text) if text else idx

        blocks.append(BlockMeta(
            page=int(page),
            block_type=block_type,
            bbox=bbox,
            md_offset_start=idx,
            md_offset_end=end_idx,
            heading_level=heading_level,
            text_preview=text_in_md,
        ))
        if text:
            md_offset = max(md_offset, end_idx)

    return blocks


def _write_meta_json(out_dir: Path, doc) -> None:
    pages = []
    try:
        for page in doc.pages.values():
            size = getattr(page, 'size', None)
            pages.append({
                'page_no': page.page_no,
                'width': float(size.width) if size else 0.0,
                'height': float(size.height) if size else 0.0,
            })
    except Exception:
        pass
    meta_path = out_dir / 'meta.json'
    meta_path.write_text(json.dumps({'pages': pages}, ensure_ascii=False), encoding='utf-8')
