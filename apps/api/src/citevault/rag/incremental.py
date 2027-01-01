"""Emit complete checked claims from streamed JSON. Never send raw model fragments to a client."""

import json
import re
from collections.abc import Sequence

from pydantic import ValidationError

from citevault.domain.generation import Claim
from citevault.domain.search import PassageMatch
from citevault.rag.verification import issue

_ARRAY = re.compile(r'"claims"\s*:\s*\[')
_DECODER = json.JSONDecoder()


def parsed_claims(buffer: str) -> list[Claim]:
    start = _ARRAY.search(buffer)
    if start is None:
        return []
    remaining = buffer[start.end() :].lstrip()
    claims: list[Claim] = []
    while remaining.startswith("{") and len(claims) < 6:
        try:
            value, end = _DECODER.raw_decode(remaining)
            claims.append(Claim.model_validate(value))
        except (json.JSONDecodeError, ValidationError):
            break
        remaining = remaining[end:].lstrip()
        if not remaining.startswith(","):
            break
        remaining = remaining[1:].lstrip()
    return claims


class Preview:
    def __init__(self, sources: Sequence[PassageMatch], question: str) -> None:
        self.sources = sources
        self.question = question
        self.buffer = ""
        self.seen: set[int] = set()
        self.processed = 0

    def append(self, part: str) -> list[Claim]:
        self.buffer += part
        if len(self.buffer) > 24000:
            raise ValueError("Answer preview exceeded budget")
        if "}" not in part:
            return []
        rows = parsed_claims(self.buffer)
        visible = []
        for row in rows[self.processed :]:
            if row.source in self.seen or row.source > len(self.sources):
                continue
            if issue(row, self.sources[row.source - 1], self.question, self.sources) is None:
                visible.append(row)
                self.seen.add(row.source)
        self.processed = len(rows)
        return visible
