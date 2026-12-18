"""Corpus builder: validation -> PII gate -> dedup -> deterministic split.

The manifest is the reproducibility contract: rebuilding from the same inputs
with the same config must yield the same datasetDigest. No timestamps or host
paths enter the hashed core.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import __version__
from .contracts import load_documents
from .dedup import DEFAULT_THRESHOLD, exact_hash, deduplicate
from .hashing import digest_value, sha256_text
from .pii import find_pii, redact, summarize

CORPUS_MANIFEST_SCHEMA = "isabella.corpus.manifest.v1"
RECORD_SCHEMA = "isabella.corpus.record.v1"
HELDOUT_PERCENT = 2


@dataclass
class BuildResult:
    manifest: dict[str, Any]
    train_records: list[dict]
    heldout_records: list[dict]
    excluded: list[dict]


def _split_for(doc_id: str, heldout_percent: int) -> str:
    bucket = int(sha256_text(doc_id)[:8], 16) % 100
    return "heldout" if bucket < heldout_percent else "train"


def build_corpus(
    input_path: str | Path,
    out_dir: str | Path | None = None,
    *,
    near_dup_threshold: float = DEFAULT_THRESHOLD,
    heldout_percent: int = HELDOUT_PERCENT,
    eval_prompt_hashes: set[str] | None = None,
) -> BuildResult:
    documents, rejected = load_documents(input_path)
    excluded: list[dict] = [{"reason": "contract", **item} for item in rejected]

    # PII gate: fail closed unless the document carries explicit consent, in
    # which case PII is redacted before it can reach any downstream step.
    screened: list[dict] = []
    for doc in documents:
        matches = find_pii(doc["text"])
        if matches:
            counts = summarize(matches)
            if not doc.get("piiConsent", False):
                excluded.append({"id": doc["id"], "reason": "pii_detected", "kinds": counts})
                continue
            screened.append({**doc, "text": redact(doc["text"], matches), "_redactions": len(matches)})
        else:
            screened.append({**doc, "_redactions": 0})

    # Spillover guard: no document whose normalized text matches an eval prompt
    # may enter the training set.
    if eval_prompt_hashes:
        kept_for_training: list[dict] = []
        for doc in screened:
            if exact_hash(doc["text"]) in eval_prompt_hashes:
                excluded.append({"id": doc["id"], "reason": "eval_overlap"})
                continue
            kept_for_training.append(doc)
        screened = kept_for_training

    kept, duplicates = deduplicate(screened, threshold=near_dup_threshold)
    for pair in duplicates:
        excluded.append(
            {
                "id": pair.dropped_id,
                "reason": "duplicate",
                "kind": pair.kind,
                "duplicateOf": pair.kept_id,
                "similarity": pair.similarity,
            }
        )

    train_records: list[dict] = []
    heldout_records: list[dict] = []
    for doc in sorted(kept, key=lambda item: item["id"]):
        split = _split_for(doc["id"], heldout_percent)
        record = {
            "schema": RECORD_SCHEMA,
            "id": doc["id"],
            "text": doc["text"],
            "language": doc["language"],
            "source": doc["source"],
            "split": split,
            "textSha256": sha256_text(doc["text"]),
            "piiRedactions": doc.get("_redactions", 0),
        }
        (heldout_records if split == "heldout" else train_records).append(record)

    excluded.sort(key=lambda item: (str(item.get("id", "")), str(item.get("line", 0)), item["reason"]))
    files: list[dict] = []
    for name, records in (("train.jsonl", train_records), ("heldout.jsonl", heldout_records)):
        if not records:
            continue
        payload = "".join(json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n" for record in records)
        data = payload.encode("utf-8")
        files.append(
            {
                "path": name,
                "records": len(records),
                "bytes": len(data),
                "sha256": sha256_text(payload),
            }
        )

    manifest_core = {
        "schema": CORPUS_MANIFEST_SCHEMA,
        "generator": f"isabella-ml/{__version__}",
        "config": {
            "heldoutPercent": heldout_percent,
            "nearDupThreshold": near_dup_threshold,
            "piiPolicy": "exclude-unless-consent-then-redact",
            "recordSchema": RECORD_SCHEMA,
        },
        "files": files,
        "documents": [
            {"id": record["id"], "split": record["split"], "textSha256": record["textSha256"]}
            for record in sorted(train_records + heldout_records, key=lambda item: item["id"])
        ],
        "excluded": excluded,
    }
    manifest = {**manifest_core, "datasetDigest": "sha256:" + digest_value(manifest_core)}

    if out_dir is not None:
        target = Path(out_dir)
        target.mkdir(parents=True, exist_ok=True)
        for name, records in (("train.jsonl", train_records), ("heldout.jsonl", heldout_records)):
            if not records:
                continue
            payload = "".join(json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n" for record in records)
            (target / name).write_text(payload, encoding="utf-8")
        (target / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
    return BuildResult(manifest=manifest, train_records=train_records, heldout_records=heldout_records, excluded=excluded)
