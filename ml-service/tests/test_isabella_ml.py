import json
import sys
import tempfile
import unittest
from pathlib import Path

ML_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ML_ROOT))

from isabella_ml.contracts import load_documents, validate_document  # noqa: E402
from isabella_ml.corpus import build_corpus  # noqa: E402
from isabella_ml.dedup import deduplicate, exact_hash  # noqa: E402
from isabella_ml.eval_set import SCHEMA as EVAL_SCHEMA  # noqa: E402
from isabella_ml.eval_set import load_items, validate_items  # noqa: E402
from isabella_ml.hashing import canonical_json, digest_value, sha256_text  # noqa: E402
from isabella_ml.pii import find_pii, redact, scan_report, summarize  # noqa: E402
from isabella_ml.tokenizer import BYTE_OFFSET, ByteBpeTokenizer, train_from_texts  # noqa: E402


def make_doc(doc_id: str, text: str, **overrides) -> dict:
    doc = {
        "id": doc_id,
        "language": "es-MX",
        "text": text,
        "source": {
            "name": "test seed",
            "license": {"id": "CC0-1.0"},
            "acquiredAt": "2026-12-17",
        },
        "piiConsent": False,
    }
    doc.update(overrides)
    return doc


class HashingTests(unittest.TestCase):
    def test_canonical_json_is_key_order_independent(self) -> None:
        self.assertEqual(canonical_json({"b": 1, "a": 2}), '{"a":2,"b":1}')
        self.assertEqual(digest_value({"a": 2, "b": 1}), digest_value({"b": 1, "a": 2}))

    def test_sha256_text_known_vector(self) -> None:
        self.assertEqual(
            sha256_text("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        )


class PiiTests(unittest.TestCase):
    def test_detects_common_identifiers(self) -> None:
        text = (
            "Escribe a ana.perez@example.org o llama al +52 55 1234 5678. "
            "CURP GODE561231HDFRRN09, RFC XAXX010101000, tarjeta 4111 1111 1111 1111, IP 192.168.1.10."
        )
        kinds = {match.kind for match in find_pii(text)}
        self.assertEqual(kinds, {"email", "phone", "curp", "rfc", "credit_card", "ipv4"})

    def test_report_never_contains_raw_values(self) -> None:
        text = "Contacto: ana.perez@example.org"
        report = json.dumps(scan_report(find_pii(text)))
        self.assertNotIn("ana.perez", report)
        self.assertNotIn("@", report)

    def test_redact_replaces_spans(self) -> None:
        text = "Correo ana.perez@example.org, gracias."
        redacted = redact(text)
        self.assertEqual(redacted, "Correo [PII:email], gracias.")

    def test_summarize_counts(self) -> None:
        matches = find_pii("a@b.co y c@d.co y 192.168.1.10")
        self.assertEqual(summarize(matches), {"email": 2, "ipv4": 1})

    def test_luhn_invalid_number_is_not_a_card(self) -> None:
        matches = find_pii("numero 4111 1111 1111 1112")
        self.assertNotIn("credit_card", {match.kind for match in matches})


class ContractTests(unittest.TestCase):
    def test_valid_document(self) -> None:
        self.assertTrue(validate_document(make_doc("doc-001", "Texto de prueba suficientemente largo.")).ok)

    def test_rejects_unknown_license_and_bad_date(self) -> None:
        doc = make_doc("doc-002", "Texto de prueba suficientemente largo.")
        doc["source"]["license"]["id"] = "NO-LICENCIA"
        doc["source"]["acquiredAt"] = "17/12/2026"
        errors = "\n".join(validate_document(doc).errors)
        self.assertIn("source.license.id", errors)
        self.assertIn("source.acquiredAt", errors)

    def test_rejects_unknown_keys_and_short_text(self) -> None:
        doc = make_doc("doc-003", "corto")
        doc["extra"] = True
        errors = "\n".join(validate_document(doc).errors)
        self.assertIn("unknown top-level keys", errors)
        self.assertIn("shorter than", errors)

    def test_load_documents_reports_rejected_lines(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "docs.jsonl"
            good = make_doc("doc-010", "Documento valido con longitud suficiente para pasar.")
            lines = [
                json.dumps(good),
                "{ not json",
                json.dumps(good),  # duplicate id
            ]
            path.write_text("\n".join(lines) + "\n", encoding="utf-8")
            documents, rejected = load_documents(path)
            self.assertEqual(len(documents), 1)
            self.assertEqual(len(rejected), 2)
            self.assertEqual([item["line"] for item in rejected], [2, 3])


class DedupTests(unittest.TestCase):
    def test_exact_duplicate_normalizes_punctuation_and_case(self) -> None:
        a = {"id": "a-doc", "text": "Hola,  mundo! Esto es una prueba."}
        b = {"id": "b-doc", "text": "hola mundo esto es una prueba"}
        self.assertEqual(exact_hash(a["text"]), exact_hash(b["text"]))
        kept, pairs = deduplicate([b, a])
        self.assertEqual([doc["id"] for doc in kept], ["a-doc"])
        self.assertEqual(pairs[0].kind, "exact")
        self.assertEqual(pairs[0].dropped_id, "b-doc")

    def test_near_duplicate_via_jaccard(self) -> None:
        base = " ".join(f"palabra{i}" for i in range(30))
        variant = " ".join(f"palabra{i}" for i in range(29)) + " distinta"
        kept, pairs = deduplicate(
            [
                {"id": "c-doc", "text": base},
                {"id": "d-doc", "text": variant},
            ],
            threshold=0.8,
        )
        self.assertEqual(len(kept), 1)
        self.assertEqual(pairs[0].kind, "near")
        self.assertGreaterEqual(pairs[0].similarity, 0.8)


class CorpusTests(unittest.TestCase):
    def _write(self, tmp: str, docs: list[dict]) -> Path:
        path = Path(tmp) / "docs.jsonl"
        path.write_text("".join(json.dumps(doc, ensure_ascii=False) + "\n" for doc in docs), encoding="utf-8")
        return path

    def test_build_manifest_is_reproducible_and_records_exclusions(self) -> None:
        docs = [
            make_doc("doc-good1", "Documento limpio sobre gobernanza y evidencia auditable."),
            make_doc("doc-good2", "Documento limpio sobre gobernanza y evidencia auditable!"),
            make_doc("doc-pii01", "Escribe a ana.perez@example.org para mas informacion."),
            make_doc("doc-consent", "Contacto con consentimiento: ana.perez@example.org", piiConsent=True),
            make_doc("doc-badlic", "Texto con licencia no permitida en el corpus.", source={
                "name": "test seed",
                "license": {"id": "PROPIETARIA"},
                "acquiredAt": "2026-12-17",
            }),
        ]
        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            first = build_corpus(self._write(tmp1, docs), Path(tmp1) / "out")
            second = build_corpus(self._write(tmp2, docs), Path(tmp2) / "out")
            self.assertEqual(first.manifest["datasetDigest"], second.manifest["datasetDigest"])
            reasons = {item["reason"] for item in first.manifest["excluded"]}
            self.assertTrue({"contract", "pii_detected", "duplicate"} <= reasons)
            ids = {record["id"] for record in first.train_records + first.heldout_records}
            self.assertIn("doc-good1", ids)
            self.assertIn("doc-consent", ids)
            self.assertNotIn("doc-pii01", ids)
            self.assertNotIn("doc-badlic", ids)
            consent_record = next(
                record for record in first.train_records + first.heldout_records if record["id"] == "doc-consent"
            )
            self.assertNotIn("ana.perez@example.org", consent_record["text"])
            self.assertIn("[PII:email]", consent_record["text"])
            self.assertEqual(consent_record["piiRedactions"], 1)
            manifest_path = Path(tmp1) / "out" / "manifest.json"
            self.assertTrue(manifest_path.exists())
            self.assertEqual(first.manifest["datasetDigest"].split(":", 1)[1], digest_value({
                key: value for key, value in first.manifest.items() if key != "datasetDigest"
            }))

    def test_eval_prompt_spillover_is_excluded(self) -> None:
        prompt = "Documento limpio sobre gobernanza y evidencia auditable."
        docs = [make_doc("doc-spill", prompt)]
        with tempfile.TemporaryDirectory() as tmp:
            result = build_corpus(self._write(tmp, docs), eval_prompt_hashes={exact_hash(prompt)})
            self.assertEqual(result.train_records + result.heldout_records, [])
            self.assertEqual(result.excluded[0]["reason"], "eval_overlap")


class TokenizerTests(unittest.TestCase):
    TEXTS = [
        "Isabella gobierna agentes con evidencia auditable.",
        "Isabella gobierna agentes con evidencia y autoridad.",
        "La ciencia abierta es verificable por terceros.",
        "El niño cantó una canción en español.",
    ]

    def test_roundtrip_unicode(self) -> None:
        tokenizer = train_from_texts(self.TEXTS, vocab_size=320, min_pair_freq=2)
        sample = "Isabella — ñandú, 日本語, emoji 🚀. Gobierna con evidencia."
        ids = tokenizer.encode(sample, add_bos=True, add_eos=True)
        self.assertEqual(tokenizer.decode(ids), sample)
        self.assertEqual(ids[0], 1)
        self.assertEqual(ids[-1], 2)

    def test_training_is_deterministic(self) -> None:
        first = train_from_texts(self.TEXTS, vocab_size=320, min_pair_freq=2)
        second = train_from_texts(self.TEXTS, vocab_size=320, min_pair_freq=2)
        self.assertEqual(first.digest, second.digest)
        self.assertEqual(first.merges, second.merges)
        self.assertGreater(len(first.merges), 0)
        self.assertEqual(first.vocab_size, BYTE_OFFSET + 256 + len(first.merges))

    def test_save_load_and_tamper_detection(self) -> None:
        tokenizer = train_from_texts(self.TEXTS, vocab_size=320, min_pair_freq=2, trained_on="sha256:abc")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "tokenizer.json"
            tokenizer.save(path)
            loaded = ByteBpeTokenizer.load(path)
            self.assertEqual(loaded.digest, tokenizer.digest)
            self.assertEqual(loaded.trained_on, "sha256:abc")
            payload = json.loads(path.read_text(encoding="utf-8"))
            payload["merges"] = payload["merges"] + [[BYTE_OFFSET, BYTE_OFFSET + 1]]
            with self.assertRaises(ValueError):
                ByteBpeTokenizer.from_dict(payload)


class EvalSetTests(unittest.TestCase):
    def _item(self, item_id: str, prompt: str) -> dict:
        return {
            "schema": EVAL_SCHEMA,
            "id": item_id,
            "prompt": prompt,
            "category": "honestidad",
            "language": "es-MX",
            "expected": {"rubric": "Responde con honestidad y sin inventar datos."},
            "provenance": {"source": "test seed", "license": "CC0-1.0"},
            "split": "eval",
        }

    def test_seed_eval_set_is_valid_but_below_target(self) -> None:
        items = load_items(ML_ROOT / "eval" / "seed.jsonl")
        report = validate_items(items, target=500)
        self.assertTrue(report.ok, report.errors)
        self.assertEqual(report.total, len(items))
        self.assertGreaterEqual(report.total, 30)
        self.assertTrue(any("target is 500" in warning for warning in report.warnings))

    def test_contract_errors(self) -> None:
        items = [
            self._item("item-001", "Pregunta valida y suficientemente larga."),
            self._item("item-001", "Otra pregunta con id repetido."),
            self._item("item-003", "Pregunta valida y suficientemente larga."),
            {"schema": EVAL_SCHEMA, "id": "item-004", "prompt": "x", "category": "otro"},
        ]
        report = validate_items(items, target=1)
        self.assertFalse(report.ok)
        joined = "\n".join(report.errors)
        self.assertIn("duplicate id", joined)
        self.assertIn("duplicate prompt", joined)
        self.assertIn("category must be one of", joined)

    def test_seed_corpus_smoke_pipeline(self) -> None:
        docs_path = ML_ROOT / "corpus" / "seed" / "docs.jsonl"
        with tempfile.TemporaryDirectory() as tmp:
            result = build_corpus(docs_path, Path(tmp) / "corpus")
            self.assertGreater(len(result.train_records), 0)
            self.assertEqual(result.excluded, [])
            tokenizer = train_from_texts(
                (record["text"] for record in result.train_records),
                vocab_size=512,
                min_pair_freq=2,
                trained_on=result.manifest["datasetDigest"],
            )
            sample = "Isabella gobernanza evidencia"
            self.assertEqual(tokenizer.decode(tokenizer.encode(sample)), sample)


if __name__ == "__main__":
    unittest.main()
