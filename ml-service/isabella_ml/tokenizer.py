"""Byte-level BPE tokenizer (deterministic, pure standard library).

Tokens are ids over UTF-8 bytes, so any Unicode text round-trips without an
unknown-token fallback. Merges are learned on pre-tokenized chunks; ties break
lexicographically on the id pair so training is reproducible across runs.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path
from typing import Iterable

from .hashing import digest_value, hash_file

SCHEMA = "isabella.tokenizer.bpe.v1"
PRETOKEN_RE = re.compile(r"[^\W\d_]+|\d+|\s+|[^\w\s]", re.UNICODE)
SPECIAL_TOKENS = {"<|pad|>": 0, "<|bos|>": 1, "<|eos|>": 2, "<|unk|>": 3}
BYTE_OFFSET = len(SPECIAL_TOKENS)


class ByteBpeTokenizer:
    def __init__(
        self,
        merges: Iterable[tuple[int, int]],
        version: str = "1.0.0",
        trained_on: str | None = None,
    ) -> None:
        self.merges: list[tuple[int, int]] = [(int(a), int(b)) for a, b in merges]
        self.version = version
        self.trained_on = trained_on
        self._ranks: dict[tuple[int, int], int] = {}
        self._id_to_bytes: list[bytes] = [b""] * BYTE_OFFSET + [bytes([b]) for b in range(256)]
        for index, (left, right) in enumerate(self.merges):
            next_id = BYTE_OFFSET + 256 + index
            if left >= next_id or right >= next_id:
                raise ValueError(f"merge {index} references undefined token id")
            self._ranks[(left, right)] = index
            self._id_to_bytes.append(self._id_to_bytes[left] + self._id_to_bytes[right])

    @property
    def vocab_size(self) -> int:
        return BYTE_OFFSET + 256 + len(self.merges)

    def encode(self, text: str, add_bos: bool = False, add_eos: bool = False) -> list[int]:
        ids: list[int] = []
        if add_bos:
            ids.append(SPECIAL_TOKENS["<|bos|>"])
        for chunk in PRETOKEN_RE.findall(text):
            symbols = [BYTE_OFFSET + byte for byte in chunk.encode("utf-8")]
            while len(symbols) > 1:
                best_rank: int | None = None
                best_index = -1
                for index in range(len(symbols) - 1):
                    rank = self._ranks.get((symbols[index], symbols[index + 1]))
                    if rank is not None and (best_rank is None or rank < best_rank):
                        best_rank = rank
                        best_index = index
                if best_index < 0:
                    break
                merged_id = BYTE_OFFSET + 256 + best_rank
                symbols[best_index : best_index + 2] = [merged_id]
            ids.extend(symbols)
        if add_eos:
            ids.append(SPECIAL_TOKENS["<|eos|>"])
        return ids

    def decode(self, ids: Iterable[int]) -> str:
        chunks: list[bytes] = []
        for token_id in ids:
            if token_id < 0 or token_id >= len(self._id_to_bytes):
                raise ValueError(f"token id out of range: {token_id}")
            if token_id < BYTE_OFFSET:
                continue  # skip special tokens on decode
            chunks.append(self._id_to_bytes[token_id])
        return b"".join(chunks).decode("utf-8", errors="replace")

    def to_dict(self, include_digest: bool = True) -> dict:
        payload: dict = {
            "schema": SCHEMA,
            "type": "byte_bpe",
            "version": self.version,
            "specialTokens": SPECIAL_TOKENS,
            "byteOffset": BYTE_OFFSET,
            "vocabSize": self.vocab_size,
            "merges": [[left, right] for left, right in self.merges],
        }
        if self.trained_on is not None:
            payload["trainedOnDatasetDigest"] = self.trained_on
        if include_digest:
            payload["digest"] = self.digest
        return payload

    @classmethod
    def from_dict(cls, payload: dict) -> "ByteBpeTokenizer":
        if payload.get("schema") != SCHEMA:
            raise ValueError(f"unexpected tokenizer schema: {payload.get('schema')}")
        merges = [(pair[0], pair[1]) for pair in payload.get("merges", [])]
        tokenizer = cls(
            merges,
            version=str(payload.get("version", "1.0.0")),
            trained_on=payload.get("trainedOnDatasetDigest"),
        )
        if payload.get("vocabSize") not in (None, tokenizer.vocab_size):
            raise ValueError("declared vocabSize does not match merges")
        expected = payload.get("digest")
        if expected is not None and expected != tokenizer.digest:
            raise ValueError("tokenizer digest mismatch")
        return tokenizer

    @property
    def digest(self) -> str:
        return "sha256:" + digest_value(self.to_dict(include_digest=False))

    def save(self, path: str | Path) -> str:
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(self.to_dict(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return hash_file(target)

    @classmethod
    def load(cls, path: str | Path) -> "ByteBpeTokenizer":
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls.from_dict(payload)


def train_from_texts(
    texts: Iterable[str],
    vocab_size: int = 1024,
    min_pair_freq: int = 2,
    version: str = "1.0.0",
    trained_on: str | None = None,
) -> ByteBpeTokenizer:
    if vocab_size < BYTE_OFFSET + 256:
        raise ValueError("vocab_size must be at least 260")
    words: list[list[int]] = []
    for text in texts:
        for chunk in PRETOKEN_RE.findall(text):
            words.append([BYTE_OFFSET + byte for byte in chunk.encode("utf-8")])

    merges: list[tuple[int, int]] = []
    while BYTE_OFFSET + 256 + len(merges) < vocab_size:
        counts: Counter[tuple[int, int]] = Counter()
        for word in words:
            for pair in zip(word, word[1:]):
                counts[pair] += 1
        if not counts:
            break
        best_pair, best_freq = sorted(counts.items(), key=lambda item: (-item[1], item[0]))[0]
        if best_freq < min_pair_freq:
            break
        new_id = BYTE_OFFSET + 256 + len(merges)
        merges.append(best_pair)
        for index, word in enumerate(words):
            out: list[int] = []
            cursor = 0
            while cursor < len(word):
                if (
                    cursor + 1 < len(word)
                    and word[cursor] == best_pair[0]
                    and word[cursor + 1] == best_pair[1]
                ):
                    out.append(new_id)
                    cursor += 2
                else:
                    out.append(word[cursor])
                    cursor += 1
            words[index] = out
    return ByteBpeTokenizer(merges, version=version, trained_on=trained_on)
