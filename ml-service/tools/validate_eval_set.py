#!/usr/bin/env python3
"""Validate the evaluation set contract and coverage.

Exit codes: 0 ok and target met (or --allow-incomplete), 1 target not met,
2 contract errors.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from isabella_ml.eval_set import TARGET_ITEMS, load_items, validate_items  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    default_file = Path(__file__).resolve().parent.parent / "eval" / "seed.jsonl"
    parser = argparse.ArgumentParser(description="Validate the Isabella eval set")
    parser.add_argument("--file", default=str(default_file), help="eval JSONL file")
    parser.add_argument("--target", type=int, default=TARGET_ITEMS, help="required item count")
    parser.add_argument("--allow-incomplete", action="store_true", help="do not fail when below target")
    args = parser.parse_args(argv)

    items = load_items(args.file)
    report = validate_items(items, target=args.target)
    status = "ok"
    code = 0
    if not report.ok:
        status = "invalid"
        code = 2
    elif report.total < args.target and not args.allow_incomplete:
        status = "incomplete"
        code = 1
    print(
        json.dumps(
            {
                "ok": report.ok,
                "status": status,
                "total": report.total,
                "target": args.target,
                "byCategory": report.by_category,
                "byLanguage": report.by_language,
                "warnings": report.warnings,
                "errors": report.errors,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return code


if __name__ == "__main__":
    raise SystemExit(main())
