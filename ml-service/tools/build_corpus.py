#!/usr/bin/env python3
"""Build the sovereign corpus from a JSONL document file.

Usage (from repo root):
  python ml-service/tools/build_corpus.py \
      --input ml-service/corpus/seed/docs.jsonl \
      --out ml-service/build/corpus \
      --eval-set ml-service/eval/seed.jsonl

  python ml-service/tools/build_corpus.py --input ... --out ... --check
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from isabella_ml.corpus import build_corpus  # noqa: E402
from isabella_ml.eval_set import eval_prompt_hashes  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the Isabella sovereign corpus")
    parser.add_argument("--input", required=True, help="input JSONL documents file")
    parser.add_argument("--out", required=True, help="output directory")
    parser.add_argument("--eval-set", help="eval JSONL used to block prompt spillover")
    parser.add_argument("--threshold", type=float, default=0.85, help="near-duplicate Jaccard threshold")
    parser.add_argument("--heldout-percent", type=int, default=2, help="percent of documents reserved for heldout")
    parser.add_argument("--check", action="store_true", help="verify existing manifest digest without rewriting")
    args = parser.parse_args(argv)

    eval_hashes = eval_prompt_hashes(args.eval_set) if args.eval_set else None
    result = build_corpus(
        args.input,
        None if args.check else args.out,
        near_dup_threshold=args.threshold,
        heldout_percent=args.heldout_percent,
        eval_prompt_hashes=eval_hashes,
    )
    manifest = result.manifest
    summary = {
        "datasetDigest": manifest["datasetDigest"],
        "trainRecords": len(result.train_records),
        "heldoutRecords": len(result.heldout_records),
        "excluded": len(result.excluded),
        "excludedReasons": sorted({item["reason"] for item in result.excluded}),
        "files": manifest["files"],
    }
    if args.check:
        manifest_path = Path(args.out) / "manifest.json"
        if not manifest_path.exists():
            print(json.dumps({"ok": False, "error": f"missing manifest: {manifest_path}"}, ensure_ascii=False))
            return 1
        existing = json.loads(manifest_path.read_text(encoding="utf-8"))
        ok = existing.get("datasetDigest") == manifest["datasetDigest"] and existing.get("files") == manifest["files"]
        print(json.dumps({"ok": ok, "expected": existing.get("datasetDigest"), "rebuilt": manifest["datasetDigest"], **summary}, ensure_ascii=False, indent=2))
        return 0 if ok else 1
    print(json.dumps({"ok": True, **summary}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
