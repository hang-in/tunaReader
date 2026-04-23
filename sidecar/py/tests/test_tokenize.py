import pytest


def test_tokenize_korean():
    from app.tokenize.kiwi import tokenize
    out = tokenize('금융보고서를 분석합니다')
    assert isinstance(out, str)
    assert len(out) > 0
    # 최소 하나의 형태소가 포함되어 있어야 함
    assert '금융' in out or '보고' in out or '분석' in out


def test_tokenize_empty():
    from app.tokenize.kiwi import tokenize
    out = tokenize('')
    assert isinstance(out, str)


def test_tokenize_whitespace_joined():
    from app.tokenize.kiwi import tokenize
    out = tokenize('안녕 세계')
    # 공백으로 구분된 결과
    tokens = out.split()
    assert len(tokens) >= 1
