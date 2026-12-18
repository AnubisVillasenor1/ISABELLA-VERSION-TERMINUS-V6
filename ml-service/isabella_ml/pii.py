"""Fail-closed PII scanner for the sovereign corpus.

Matches never store raw values: only kind, span and a hash of the matched
value, so reports can be published without leaking personal data.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass
from typing import Iterable

from .hashing import sha256_text

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_CURP = re.compile(r"[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d")
_RFC = re.compile(r"[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}")
_PHONE = re.compile(r"(?<![\w+])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\w)")
_CARD = re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)")
_IPV4 = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)")

KINDS = ("email", "curp", "rfc", "phone", "credit_card", "ipv4")


@dataclass(frozen=True)
class PiiMatch:
    kind: str
    start: int
    end: int
    value_sha256: str


def _luhn_valid(digits: str) -> bool:
    total = 0
    parity = len(digits) % 2
    for index, char in enumerate(digits):
        value = int(char)
        if index % 2 == parity:
            value *= 2
            if value > 9:
                value -= 9
        total += value
    return total % 10 == 0


def _phone_digits(value: str) -> str:
    return "".join(ch for ch in value if ch.isdigit())


def _iter_candidates(text: str) -> Iterable[tuple[str, int, int]]:
    normalized = unicodedata.normalize("NFC", text)
    for match in _EMAIL.finditer(normalized):
        yield "email", match.start(), match.end()
    for match in _CURP.finditer(normalized):
        yield "curp", match.start(), match.end()
    for match in _RFC.finditer(normalized):
        # CURP and RFC can overlap; overlap resolution happens later.
        yield "rfc", match.start(), match.end()
    for match in _CARD.finditer(normalized):
        digits = _phone_digits(match.group(0))
        if 13 <= len(digits) <= 19 and _luhn_valid(digits):
            yield "credit_card", match.start(), match.end()
    for match in _PHONE.finditer(normalized):
        digits = _phone_digits(match.group(0))
        # 10..15 digits, not a date or a short number.
        if 10 <= len(digits) <= 15:
            digits_only = match.group(0).strip()
            if not re.fullmatch(r"\d{4}[-/]\d{1,2}[-/]\d{1,2}", digits_only):
                yield "phone", match.start(), match.end()
    for match in _IPV4.finditer(normalized):
        octets = match.group(0).split(".")
        if all(0 <= int(octet) <= 255 for octet in octets):
            yield "ipv4", match.start(), match.end()


def find_pii(text: str) -> list[PiiMatch]:
    """Return non-overlapping PII matches sorted by position (longest wins)."""
    normalized = unicodedata.normalize("NFC", text)
    raw = list(_iter_candidates(normalized))
    # Longest match first, then leftmost, so 'credit_card' beats 'phone'.
    raw.sort(key=lambda item: (-(item[2] - item[1]), item[1], item[0]))
    chosen: list[tuple[str, int, int]] = []
    for kind, start, end in raw:
        if any(start < c_end and c_start < end for _, c_start, c_end in chosen):
            continue
        chosen.append((kind, start, end))
    chosen.sort(key=lambda item: (item[1], item[2]))
    return [
        PiiMatch(kind=kind, start=start, end=end, value_sha256=sha256_text(normalized[start:end])[:16])
        for kind, start, end in chosen
    ]


def scan_report(matches: Iterable[PiiMatch]) -> list[dict]:
    return [asdict(match) for match in matches]


def redact(text: str, matches: list[PiiMatch] | None = None) -> str:
    """Replace PII spans with [PII:<kind>] placeholders."""
    normalized = unicodedata.normalize("NFC", text)
    hits = matches if matches is not None else find_pii(normalized)
    if not hits:
        return normalized
    pieces: list[str] = []
    cursor = 0
    for match in hits:
        pieces.append(normalized[cursor : match.start])
        pieces.append(f"[PII:{match.kind}]")
        cursor = match.end
    pieces.append(normalized[cursor:])
    return "".join(pieces)


def summarize(matches: Iterable[PiiMatch]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for match in matches:
        counts[match.kind] = counts.get(match.kind, 0) + 1
    return dict(sorted(counts.items()))
