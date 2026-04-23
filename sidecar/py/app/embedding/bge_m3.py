from __future__ import annotations

import os
from threading import Lock
from typing import List

_MODEL = None
_LOCK = Lock()


def _get_model():
    global _MODEL
    if _MODEL is None:
        with _LOCK:
            if _MODEL is None:
                from FlagEmbedding import BGEM3FlagModel
                device = os.environ.get('BGE_M3_DEVICE', 'cpu')
                _MODEL = BGEM3FlagModel('BAAI/bge-m3', use_fp16=False, device=device)
    return _MODEL


def embed(texts: List[str]) -> List[List[float]]:
    model = _get_model()
    result = model.encode(
        texts,
        batch_size=min(32, len(texts)),
        max_length=512,
        return_dense=True,
        return_sparse=False,
        return_colbert_vecs=False,
    )
    return [vec.tolist() for vec in result['dense_vecs']]
