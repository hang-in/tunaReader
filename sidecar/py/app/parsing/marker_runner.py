from __future__ import annotations
import json
import logging
from dataclasses import dataclass
from pathlib import Path

from .block_extractor import extract_blocks, write_meta_json
from .types import BlockMeta

logger = logging.getLogger(__name__)


@dataclass
class MarkerResult:
    markdown_path: Path
    attachments_dir: Path
    blocks_path: Path
    blocks_count: int


def run_marker(pdf_path: Path, out_dir: Path, device: str = 'cpu') -> MarkerResult:
    out_dir.mkdir(parents=True, exist_ok=True)
    attachments_dir = out_dir / 'attachments'
    attachments_dir.mkdir(exist_ok=True)

    from marker.converters.pdf import PdfConverter
    from marker.models import create_model_dict
    import marker

    marker_version = getattr(marker, '__version__', 'unknown')

    converter = PdfConverter(artifact_dict=create_model_dict())
    rendered = converter(str(pdf_path))

    markdown_text, images = _extract_markdown_and_images(rendered)
    blocks = extract_blocks(rendered, markdown_text)

    # Save images
    for name, img_bytes in images.items():
        dest = attachments_dir / name
        if isinstance(img_bytes, bytes):
            dest.write_bytes(img_bytes)
        else:
            # PIL image
            img_bytes.save(str(dest))

    # Save markdown
    md_path = out_dir / 'markdown.md'
    md_path.write_text(markdown_text, encoding='utf-8')

    # Save blocks.json
    blocks_path = out_dir / 'blocks.json'
    blocks_path.write_text(
        json.dumps([b.model_dump() for b in blocks], ensure_ascii=False),
        encoding='utf-8',
    )

    # Save meta.json
    write_meta_json(out_dir, rendered, marker_version)

    logger.info(
        'marker finished: %d blocks, markdown %d chars',
        len(blocks),
        len(markdown_text),
    )
    return MarkerResult(
        markdown_path=md_path,
        attachments_dir=attachments_dir,
        blocks_path=blocks_path,
        blocks_count=len(blocks),
    )


def _extract_markdown_and_images(rendered: object) -> tuple[str, dict]:
    """Extract markdown text and image bytes from Marker rendered output."""
    markdown_text = ''
    images: dict = {}

    # Marker 0.3.x: rendered has .markdown and .images attributes
    if hasattr(rendered, 'markdown'):
        markdown_text = rendered.markdown or ''
    if hasattr(rendered, 'images') and rendered.images:
        images = dict(rendered.images)

    return markdown_text, images
