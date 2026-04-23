from __future__ import annotations

from threading import Lock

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
    """형태소(form)만 공백 join — FTS5 BM25 인덱싱용."""
    kiwi = _get_kiwi()
    tokens = kiwi.tokenize(text)
    return ' '.join(t.form for t in tokens)


def tokenize_with_tags(text: str) -> list:
    """디버깅용. FTS5 인덱싱에는 사용하지 않음."""
    kiwi = _get_kiwi()
    return [(t.form, t.tag) for t in kiwi.tokenize(text)]
