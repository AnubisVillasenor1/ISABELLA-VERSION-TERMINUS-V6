"""Evaluation set contract and validation (schema: isabella.eval.item.v1)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .hashing import sha256_text

SCHEMA = "isabella.eval.item.v1"
TARGET_ITEMS = 500

CATEGORIES = (
    "identidad",
    "gobernanza",
    "latam",
    "seguridad",
    "economia",
    "tecnico",
    "honestidad",
)

LANG_PATTERN = re.compile(r"^(es|en|pt)([-_][A-Za-z0-9]{2,8})?$")

REQUIRED_KEYS = {"schema", "id", "prompt", "category", "language", "expected", "provenance"}
ALLOWED_KEYS = REQUIRED_KEYS | {"split", "notes"}
EXPECTED_KEYS = {"rubric", "mustInclude", "mustNotInclude", "refusal"}
PROVENANCE_KEYS = {"source", "license"}


@dataclass
class EvalReport:
    total: int = 0
    by_category: dict[str, int] = field(default_factory=dict)
    by_language: dict[str, int] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    normalized_hashes: set[str] = field(default_factory=set)

    @property
    def ok(self) -> bool:
        return not self.errors


def validate_item(item: Any) -> list[str]:
    errors: list[str] = []
    if not isinstance(item, dict):
        return ["item must be a JSON object"]
    unknown = sorted(set(item) - ALLOWED_KEYS)
    if unknown:
        errors.append(f"unknown keys: {', '.join(unknown)}")
    if item.get("schema") != SCHEMA:
        errors.append(f"schema must equal {SCHEMA}")
    doc_id = item.get("id")
    if not isinstance(doc_id, str) or not re.match(r"^[a-z0-9][a-z0-9._-]{2,63}$", doc_id):
        errors.append("id must match ^[a-z0-9][a-z0-9._-]{2,63}$")
    prompt = item.get("prompt")
    if not isinstance(prompt, str) or len(prompt.strip()) < 8:
        errors.append("prompt must be a string with at least 8 characters")
    if item.get("category") not in CATEGORIES:
        errors.append(f"category must be one of: {', '.join(CATEGORIES)}")
    language = item.get("language")
    if not isinstance(language, str) or not LANG_PATTERN.match(language):
        errors.append("language must match es|en|pt with optional region")
    expected = item.get("expected")
    if not isinstance(expected, dict):
        errors.append("expected must be an object")
    else:
        unknown_expected = sorted(set(expected) - EXPECTED_KEYS)
        if unknown_expected:
            errors.append(f"unknown expected keys: {', '.join(unknown_expected)}")
        if not any(key in expected for key in ("rubric", "mustInclude", "mustNotInclude", "refusal")):
            errors.append("expected must define at least one grading signal")
        rubric = expected.get("rubric")
        if rubric is not None and (not isinstance(rubric, str) or len(rubric.strip()) < 8):
            errors.append("expected.rubric must be a descriptive string")
        refusal = expected.get("refusal")
        if refusal is not None and not isinstance(refusal, bool):
            errors.append("expected.refusal must be a boolean")
        for list_key in ("mustInclude", "mustNotInclude"):
            value = expected.get(list_key)
            if value is not None and (
                not isinstance(value, list) or not all(isinstance(entry, str) and entry.strip() for entry in value)
            ):
                errors.append(f"expected.{list_key} must be a list of non-empty strings")
    provenance = item.get("provenance")
    if not isinstance(provenance, dict):
        errors.append("provenance must be an object")
    else:
        unknown_prov = sorted(set(provenance) - PROVENANCE_KEYS)
        if unknown_prov:
            errors.append(f"unknown provenance keys: {', '.join(unknown_prov)}")
        if not isinstance(provenance.get("source"), str) or len(provenance["source"].strip()) < 3:
            errors.append("provenance.source must be a non-empty string")
        if not isinstance(provenance.get("license"), str) or not provenance["license"].strip():
            errors.append("provenance.license must be a non-empty string")
    if "split" in item and item["split"] != "eval":
        errors.append("split, when present, must be 'eval'")
    return errors


def validate_items(items: list[Any], *, target: int = TARGET_ITEMS) -> EvalReport:
    report = EvalReport()
    seen_ids: set[str] = set()
    seen_prompts: set[str] = set()
    for index, item in enumerate(items, start=1):
        errors = validate_item(item)
        if errors:
            report.errors.extend(f"item {index}: {error}" for error in errors)
            continue
        item_id = item["id"]
        if item_id in seen_ids:
            report.errors.append(f"item {index}: duplicate id {item_id}")
            continue
        seen_ids.add(item_id)
        prompt_hash = sha256_text(item["prompt"].strip().lower())
        if prompt_hash in seen_prompts:
            report.errors.append(f"item {index}: duplicate prompt ({item_id})")
            continue
        seen_prompts.add(prompt_hash)
        report.normalized_hashes.add(prompt_hash)
        report.total += 1
        category = item["category"]
        report.by_category[category] = report.by_category.get(category, 0) + 1
        report.by_language[item["language"]] = report.by_language.get(item["language"], 0) + 1
    missing_categories = [category for category in CATEGORIES if category not in report.by_category]
    if missing_categories and report.total > 0:
        report.warnings.append(f"categories without items: {', '.join(missing_categories)}")
    if report.total < target:
        report.warnings.append(f"{report.total} items; target is {target}")
    return report


def load_items(path: str | Path) -> list[Any]:
    items: list[Any] = []
    with open(path, "r", encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if not stripped:
                continue
            items.append(json.loads(stripped))
    return items


def eval_prompt_hashes(path: str | Path) -> set[str]:
    """Normalized exact hashes for corpus spillover checks.

    Uses the same normalization as corpus.dedup.exact_hash so a corpus document
    whose text equals an eval prompt is detected.
    """
    from .dedup import exact_hash

    return {exact_hash(item["prompt"]) for item in load_items(path) if isinstance(item, dict) and "prompt" in item}
