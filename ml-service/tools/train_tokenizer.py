#!/usr/bin/env python3
"""Train the byte-level BPE tokenizer on the train split of a built corpus.

Usage (from repo root):
  python ml-service/tools/train_tokenizer.py \
      --corpus ml-service/build/corpus \
      --out ml-service/build/tokenizer.json \
      --vocab-size 2048 --min-pair-freq 2
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from isabella_ml.tokenizer import train_from_texts  # noqa: E402


def _read_jsonl(path: Path) -> list[dict]:
    records: list[dict] = []
    with open(path, "r", encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if stripped:
                records.append(json.loads(stripped))
    return records


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Train the Isabella byte-level BPE tokenizer")
    parser.add_argument("--corpus", required=True, help="corpus directory produced by build_corpus.py")
    parser.add_argument("--out", required=True, help="output tokenizer.json")
    parser.add_argument("--vocab-size", type=int, default=2048)
    parser.add_argument("--min-pair-freq", type=int, default=2)
    parser.add_argument("--version", default="1.0.0")
    args = parser.parse_args(argv)

    corpus_dir = Path(args.corpus)
    manifest_path = corpus_dir / "manifest.json"
    train_path = corpus_dir / "train.jsonl"
    if not train_path.exists():
        print(json.dumps({"ok": False, "error": f"missing {train_path}"}, ensure_ascii=False))
        return 1
    records = _read_jsonl(train_path)
    if any(record.get("split") != "train" for record in records):
        print(json.dumps({"ok": False, "error": "train.jsonl contains non-train records"}, ensure_ascii=False))
        return 1
    dataset_digest = None
    if manifest_path.exists():
        dataset_digest = json.loads(manifest_path.read_text(encoding="utf-8")).get("datasetDigest")
    tokenizer = train_from_texts(
        (record["text"] for record in records),
        vocab_size=args.vocab_size,
        min_pair_freq=args.min_pair_freq,
        version=args.version,
        trained_on=dataset_digest,
    )
    file_sha256 = tokenizer.save(args.out)
    print(
        json.dumps(
            {
                "ok": True,
                "out": args.out,
                "vocabSize": tokenizer.vocab_size,
                "merges": len(tokenizer.merges),
                "tokenizerDigest": tokenizer.digest,
                "fileSha256": file_sha256,
                "trainedOnDatasetDigest": dataset_digest,
                "documents": len(records),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
