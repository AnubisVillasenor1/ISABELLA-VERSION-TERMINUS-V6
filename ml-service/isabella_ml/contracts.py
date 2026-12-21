"""Document contract for the sovereign corpus (schema: isabella.corpus.doc.v1).

Fail-closed: unknown licenses, missing provenance or malformed dates reject
the document instead of silently entering the training set.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

SCHEMA = "isabella.corpus.doc.v1"

ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{2,63}$")
LANG_PATTERN = re.compile(r"^(es|en|pt)([-_][A-Za-z0-9]{2,8})?$")
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")

MIN_TEXT_CHARS = 20
MAX_TEXT_CHARS = 200_000

# Open licenses accepted without further review. To admit another license it
# must be added here with an explicit review commit.
ALLOWED_LICENSES = frozenset(
    {
        "CC-BY-4.0",
        "CC-BY-SA-4.0",
        "CC0-1.0",
        "MIT",
        "Apache-2.0",
        "BSD-3-Clause",
        "MPL-2.0",
        "PUBLIC-DOMAIN",
    }
)

ALLOWED_TOP_KEYS = {"id", "text", "language", "source", "piiConsent", "notes"}
ALLOWED_SOURCE_KEYS = {"name", "url", "license", "acquiredAt", "evidence"}
ALLOWED_LICENSE_KEYS = {"id", "url"}


@dataclass
class ValidationResult:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors


def _is_iso_date(value: str) -> bool:
    if not DATE_PATTERN.match(value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def validate_document(doc: Any) -> ValidationResult:
    result = ValidationResult()
    if not isinstance(doc, dict):
        result.errors.append("document must be a JSON object")
        return result

    unknown = sorted(set(doc) - ALLOWED_TOP_KEYS)
    if unknown:
        result.errors.append(f"unknown top-level keys: {', '.join(unknown)}")

    doc_id = doc.get("id")
    if not isinstance(doc_id, str) or not ID_PATTERN.match(doc_id):
        result.errors.append("id must match ^[a-z0-9][a-z0-9._-]{2,63}$")

    text = doc.get("text")
    if not isinstance(text, str):
        result.errors.append("text must be a string")
    else:
        if len(text) < MIN_TEXT_CHARS:
            result.errors.append(f"text shorter than {MIN_TEXT_CHARS} chars")
        if len(text) > MAX_TEXT_CHARS:
            result.errors.append(f"text longer than {MAX_TEXT_CHARS} chars")
        if not text.strip():
            result.errors.append("text is empty")

    language = doc.get("language")
    if not isinstance(language, str) or not LANG_PATTERN.match(language):
        result.errors.append("language must match es|en|pt with optional region")

    source = doc.get("source")
    if not isinstance(source, dict):
        result.errors.append("source must be an object")
    else:
        unknown_source = sorted(set(source) - ALLOWED_SOURCE_KEYS)
        if unknown_source:
            result.errors.append(f"unknown source keys: {', '.join(unknown_source)}")
        name = source.get("name")
        if not isinstance(name, str) or len(name.strip()) < 3:
            result.errors.append("source.name must be a non-empty string")
        url = source.get("url")
        if url is not None and (not isinstance(url, str) or not url.startswith(("https://", "http://"))):
            result.errors.append("source.url must start with http:// or https://")
        acquired = source.get("acquiredAt")
        if not isinstance(acquired, str) or not _is_iso_date(acquired):
            result.errors.append("source.acquiredAt must be an ISO date (YYYY-MM-DD)")
        license_info = source.get("license")
        if not isinstance(license_info, dict):
            result.errors.append("source.license must be an object")
        else:
            unknown_license = sorted(set(license_info) - ALLOWED_LICENSE_KEYS)
            if unknown_license:
                result.errors.append(f"unknown license keys: {', '.join(unknown_license)}")
            license_id = license_info.get("id")
            if not isinstance(license_id, str) or license_id not in ALLOWED_LICENSES:
                result.errors.append(
                    f"source.license.id must be one of: {', '.join(sorted(ALLOWED_LICENSES))}"
                )
            license_url = license_info.get("url")
            if license_url is not None and not isinstance(license_url, str):
                result.errors.append("source.license.url must be a string")
        evidence = source.get("evidence")
        if evidence is not None and not isinstance(evidence, str):
            result.errors.append("source.evidence must be a string")

    consent = doc.get("piiConsent", False)
    if not isinstance(consent, bool):
        result.errors.append("piiConsent must be a boolean")
    if consent:
        result.warnings.append("piiConsent=true: PII will be redacted, never kept raw")

    return result


def load_documents(path: str | Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Read a JSONL corpus file.

    Returns (valid_documents, rejected). Rejected entries carry line number and
    errors; raw text is never included in the rejection record.
    """
    documents: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    seen_ids: dict[str, int] = {}
    with open(path, "r", encoding="utf-8") as handle:
        for lineno, line in enumerate(handle, start=1):
            stripped = line.strip()
            if not stripped:
                continue
            try:
                doc = json.loads(stripped)
            except json.JSONDecodeError as error:
                rejected.append({"line": lineno, "errors": [f"invalid JSON: {error.msg}"]})
                continue
            result = validate_document(doc)
            if result.ok and isinstance(doc, dict) and isinstance(doc.get("id"), str):
                if doc["id"] in seen_ids:
                    result.errors.append(f"duplicate id (first seen on line {seen_ids[doc['id']]})")
                else:
                    seen_ids[doc["id"]] = lineno
            if result.ok:
                documents.append(doc)
            else:
                rejected.append({"line": lineno, "errors": result.errors})
    return documents, rejected
