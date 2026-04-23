from __future__ import annotations
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .types import BlockMeta

logger = logging.getLogger(__name__)

# Marker block type → our schema enum
_BLOCK_TYPE_MAP: dict[str, str] = {
    'Text': 'text',
    'SectionHeader': 'heading',
    'TableGroup': 'table',
    'Table': 'table',
    'FigureGroup': 'figure',
    'Figure': 'figure',
    'Equation': 'equation',
    'ListGroup': 'list',
    'ListItem': 'list',
    'CodeBlock': 'code',
    'Code': 'code',
    'Caption': 'caption',
}


def _map_block_type(raw_type: str) -> str:
    return _BLOCK_TYPE_MAP.get(raw_type, 'other')


def _find_md_offset(markdown: str, text: str, start_from: int) -> tuple[int, int]:
    """Find the first occurrence of text in markdown starting from start_from."""
    if not text:
        return -1, -1
    idx = markdown.find(text, start_from)
    if idx == -1:
        return -1, -1
    return idx, idx + len(text)


def extract_blocks(rendered: Any, markdown_text: str) -> list[BlockMeta]:
    """Normalize Marker output into BlockMeta list."""
    blocks: list[BlockMeta] = []
    search_offset = 0

    # Marker 0.3.x: rendered.children is a list of page blocks
    # Each page block has .children with content blocks
    try:
        pages = rendered.children if hasattr(rendered, 'children') else []
    except Exception:
        pages = []

    for page_obj in pages:
        # page number is 1-based
        try:
            page_num = page_obj.page_id + 1 if hasattr(page_obj, 'page_id') else 1
        except Exception:
            page_num = 1

        children = getattr(page_obj, 'children', []) or []
        for block in children:
            try:
                raw_type = type(block).__name__
                block_type = _map_block_type(raw_type)

                # Extract bbox — Marker stores polygon or bbox
                bbox = _extract_bbox(block)

                # Extract text
                block_text = ''
                if hasattr(block, 'raw_text'):
                    block_text = block.raw_text or ''
                elif hasattr(block, 'text'):
                    block_text = block.text or ''

                block_text = block_text.strip()
                text_preview = block_text[:200]

                # md offset
                md_start, md_end = _find_md_offset(markdown_text, block_text, search_offset)
                if md_start != -1:
                    search_offset = md_start + 1

                # heading level
                heading_level: int | None = None
                if block_type == 'heading':
                    heading_level = _extract_heading_level(block, block_text)

                blocks.append(BlockMeta(
                    page=page_num,
                    block_type=block_type,  # type: ignore[arg-type]
                    bbox=bbox,
                    md_offset_start=md_start,
                    md_offset_end=md_end,
                    heading_level=heading_level,
                    text_preview=text_preview,
                ))
            except Exception:
                logger.debug('Skipping block due to extraction error', exc_info=True)

    return blocks


def _extract_bbox(block: Any) -> dict:
    """Extract bbox as {x0, y0, x1, y1} in PDF points (top-left origin)."""
    # Marker stores bbox as polygon (list of [x, y] points) or as bbox attribute
    if hasattr(block, 'polygon') and block.polygon:
        pts = block.polygon
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        return {'x0': min(xs), 'y0': min(ys), 'x1': max(xs), 'y1': max(ys)}
    if hasattr(block, 'bbox') and block.bbox:
        bb = block.bbox
        if isinstance(bb, (list, tuple)) and len(bb) == 4:
            return {'x0': bb[0], 'y0': bb[1], 'x1': bb[2], 'y1': bb[3]}
        if isinstance(bb, dict):
            return {
                'x0': bb.get('x0', 0.0),
                'y0': bb.get('y0', 0.0),
                'x1': bb.get('x1', 0.0),
                'y1': bb.get('y1', 0.0),
            }
    return {'x0': 0.0, 'y0': 0.0, 'x1': 0.0, 'y1': 0.0}


def _extract_heading_level(block: Any, text: str) -> int:
    # Marker may expose heading_level attribute
    if hasattr(block, 'heading_level') and block.heading_level:
        try:
            return int(block.heading_level)
        except Exception:
            pass
    # Fallback: count leading '#' in text
    stripped = text.lstrip()
    count = 0
    for ch in stripped:
        if ch == '#':
            count += 1
        else:
            break
    return max(1, min(count, 6)) if count > 0 else 1


def write_meta_json(out_dir: Path, rendered: Any, marker_version: str) -> None:
    """Write meta.json with per-page size information."""
    pages = []
    try:
        page_objs = rendered.children if hasattr(rendered, 'children') else []
        for page_obj in page_objs:
            page_num = page_obj.page_id + 1 if hasattr(page_obj, 'page_id') else len(pages) + 1
            width, height = _get_page_size(page_obj)
            pages.append({'page': page_num, 'width': width, 'height': height})
    except Exception:
        pass

    meta = {
        'pages': pages,
        'marker_version': marker_version,
        'parsed_at': datetime.now(timezone.utc).isoformat(),
    }
    (out_dir / 'meta.json').write_text(
        json.dumps(meta, ensure_ascii=False), encoding='utf-8'
    )


def _get_page_size(page_obj: Any) -> tuple[float, float]:
    if hasattr(page_obj, 'page_size'):
        sz = page_obj.page_size
        if isinstance(sz, (list, tuple)) and len(sz) == 2:
            return float(sz[0]), float(sz[1])
    if hasattr(page_obj, 'polygon') and page_obj.polygon:
        pts = page_obj.polygon
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        return max(xs) - min(xs), max(ys) - min(ys)
    return 612.0, 792.0
