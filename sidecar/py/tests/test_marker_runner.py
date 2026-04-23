import json
import pytest
from pathlib import Path

FIXTURE = Path(__file__).parent / 'fixtures' / 'small_sample.pdf'


@pytest.mark.skipif(not FIXTURE.exists(), reason='fixture PDF not downloaded — run fetch_fixtures.sh')
def test_marker_runs(tmp_path: Path) -> None:
    from app.parsing.marker_runner import run_marker
    result = run_marker(FIXTURE, tmp_path, device='cpu')
    assert result.markdown_path.exists()
    assert result.blocks_count >= 0
    blocks = json.loads(result.blocks_path.read_text())
    assert isinstance(blocks, list)
    for b in blocks:
        assert 'page' in b
        assert 'bbox' in b
