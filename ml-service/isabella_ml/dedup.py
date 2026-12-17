"""Exact and near-duplicate detection for corpus documents.

Exact duplicates use sha256 of the normalized text. Near duplicates compare
word 3-gram sets with Jaccard similarity above a threshold, skipping pairs
whose set sizes make the threshold unreachable.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from .hashing import sha256_text

_WS = re.compile(r"\s+")
_PUNCT = re.compile(r"[^\w\s]", re.UNICODE)

DEFAULT_THRESHOLD = 0.85
SHINGLE_SIZE = 3


def normalize_text(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text).lower()
    normalized = _PUNCT.sub(" ", normalized)
    return _WS.sub(" ", normalized).strip()


def exact_hash(text: str) -> str:
    return sha256_text(normalize_text(text))


def word_shingles(text: str, size: int = SHINGLE_SIZE) -> set[tuple[str, ...]]:
    tokens = normalize_text(text).split()
    if not tokens:
        return set()
    if len(tokens) < size:
        return {tuple(tokens)}
    return {tuple(tokens[i : i + size]) for i in range(len(tokens) - size + 1)}


def jaccard(a: set, b: set) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


@dataclass(frozen=True)
class DuplicatePair:
    kept_id: str
    dropped_id: str
    kind: str  # "exact" | "near"
    similarity: float


def deduplicate(
    documents: list[dict],
    threshold: float = DEFAULT_THRESHOLD,
) -> tuple[list[dict], list[DuplicatePair]]:
    """Keep one document per duplicate cluster, deterministically by id order."""
    ordered = sorted(documents, key=lambda doc: doc["id"])
    kept: list[dict] = []
    kept_hashes: dict[str, str] = {}
    kept_shingles: list[tuple[str, set, int]] = []
    pairs: list[DuplicatePair] = []

    for doc in ordered:
        doc_hash = exact_hash(doc["text"])
        if doc_hash in kept_hashes:
            pairs.append(DuplicatePair(kept_hashes[doc_hash], doc["id"], "exact", 1.0))
            continue
        shingles = word_shingles(doc["text"])
        size = len(shingles)
        duplicate_of: DuplicatePair | None = None
        for other_id, other_shingles, other_size in kept_shingles:
            smaller, larger = sorted((size, other_size))
            if larger and smaller / larger < threshold:
                continue
            similarity = jaccard(shingles, other_shingles)
            if similarity >= threshold:
                duplicate_of = DuplicatePair(other_id, doc["id"], "near", round(similarity, 4))
                break
        if duplicate_of is not None:
            pairs.append(duplicate_of)
            continue
        kept.append(doc)
        kept_hashes[doc_hash] = doc["id"]
        kept_shingles.append((doc["id"], shingles, size))
    return kept, pairs
