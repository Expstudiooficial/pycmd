"""Packs a file for cloud storage, smaller than the website could on its own.

The packed form is one format byte and a payload:

    0  the file as it is
    1  raw deflate
    2  raw deflate with dictionary 1 (pack_dict.py, frozen)

The website (website/lib/pycmd-api.js) reads the same three. A new format gets
a new number; these never change meaning, because stored files depend on them.
Everything here is lossless, and pack() unpacks its own result before using it.
"""

from __future__ import annotations

import zlib

from .pack_dict import DICT1

RAW, DEFLATE, DEFLATE_DICT1 = 0, 1, 2


def unpack(packed: bytes, size: int) -> bytes:
    """The file again. `size` is its length: nothing longer is ever produced."""
    if not packed:
        raise ValueError("nothing packed")
    kind, payload = packed[0], packed[1:]
    if kind == RAW:
        data = payload
    else:
        if kind == DEFLATE:
            stream = zlib.decompressobj(-15)
        elif kind == DEFLATE_DICT1:
            stream = zlib.decompressobj(-15, zdict=DICT1)
        else:
            raise ValueError("unknown packing")
        data = stream.decompress(payload, size + 1)
        if not stream.eof or stream.unused_data:
            raise ValueError("damaged packed data")
    if len(data) != size:
        raise ValueError("damaged packed data")
    return data


def _deflate(data: bytes, zdict: bytes = b"") -> bytes:
    extra = {"zdict": zdict} if zdict else {}
    stream = zlib.compressobj(9, zlib.DEFLATED, -15, 9, **extra)
    return stream.compress(data) + stream.flush()


def pack(data: bytes):
    """The smallest packed form, or None if nothing is smaller than the file."""
    best = min((bytes((DEFLATE_DICT1,)) + _deflate(data, DICT1),
                bytes((DEFLATE,)) + _deflate(data)), key=len)
    if len(best) > len(data) or unpack(best, len(data)) != data:
        return None
    return best
