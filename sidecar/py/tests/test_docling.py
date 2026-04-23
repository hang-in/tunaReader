import pytest
from pathlib import Path

FIX = Path(__file__).parent / 'fixtures' / 'small_sample.pdf'


@pytest.mark.skipif(not FIX.exists(), reason='fixture PDF not present')
def test_docling_runs(tmp_path):
    from app.parsing.docling_runner import run_docling
    result = run_docling(FIX, tmp_path)
    assert result.markdown_path.exists()
    assert result.blocks_path.exists()
    assert result.blocks_count >= 0
