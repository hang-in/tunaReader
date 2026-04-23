import pytest


@pytest.mark.slow
def test_embed_smoke():
    from app.embedding.bge_m3 import embed
    v = embed(['hello world'])
    assert len(v) == 1
    assert len(v[0]) == 1024


@pytest.mark.slow
def test_embed_batch():
    from app.embedding.bge_m3 import embed
    texts = ['hello', '안녕하세요']
    v = embed(texts)
    assert len(v) == 2
    assert all(len(vec) == 1024 for vec in v)
