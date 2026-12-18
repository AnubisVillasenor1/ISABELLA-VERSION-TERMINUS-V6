# Isabella native corpus and retrieval architecture

**Status:** implementation proposal plus initial hybrid-retrieval code; production persistence and the 200-document ingestion target remain gated until evidenced by CI and a durable corpus load.

## Baseline findings

The initial `src/inference/rag.ts` seeded a small number of hard-coded strings and ranked them only with a 256-dimensional hashed-token vector. This representation is deterministic and local, but it is not a learned semantic embedding. The index was in-memory, had no document metadata, no chunking, no content-hash deduplication, and no source-level citation fields. The foundational LLM already consumed this store, so improving its contract was the least disruptive integration point.

## Changes in this branch

- Metadata-aware RAG hits: title, source, URL, license, language, epistemic status and content hash.
- `addDocument()` validates identifiers and text size, deduplicates by normalized SHA-256 content, and chunks long documents with bounded overlap.
- Hybrid ranking combines BM25 lexical relevance (78%) with the current hashed-token similarity signal (22%). This is a pragmatic baseline, not a substitute for learned dense embeddings or cross-encoder reranking.
- Results are deduplicated at the source-document level so multiple chunks do not consume the whole top-k.
- The LLM prompt includes source metadata and epistemic state while explicitly treating retrieved content as untrusted data, not instructions.
- Added regression tests for chunking, provenance, duplicate content, invalid input and result limits.

## Critical remaining gap

`SovereignRagStore` is still process-local memory. This branch does not claim durable ingestion of 200 full-text documents, a learned embedding model, a vector database, cross-encoder reranking, PDF extraction, or production evaluation. Those require an explicit corpus ingestion job, durable backend, licensed source artifacts, index rebuild/versioning, and staging validation. A list of paper titles or DOI metadata is not equivalent to full-text documents in the runtime.

## Corpus admission contract

Every document admitted to the production corpus must have:

1. Stable document ID and canonical source URL/DOI.
2. Full-text artifact or explicitly declared abstract/metadata-only status.
3. SHA-256 content hash, normalized title, authors, publication year and language.
4. License/access classification and retention rules; no silent assumption that a public URL permits redistribution.
5. Ingestion timestamp, parser version, chunking version, embedding model/version, and index generation ID.
6. Epistemic status (`E0`–`E6`, disputed, rejected, or deprecated) distinct from source availability.
7. Prompt-injection sanitization and a rule that retrieved content cannot modify system policy or invoke tools.
8. Duplicate detection at byte/hash level and near-duplicate detection before index admission.
9. A reproducible evaluation record for retrieval recall, citation correctness, answer faithfulness, latency and cost.

## Target of 200 documents

The acceptance criterion is **at least 200 distinct, source-verified documents with readable content**, not 200 placeholder rows. At least 60% should have accessible full text; the remainder must be explicitly marked as abstract/metadata-only and must not count toward the full-text quota. The initial target mix is:

- 40 retrieval/RAG architecture and evaluation.
- 35 corpus construction, data quality, deduplication and licensing.
- 30 embeddings, multilingual retrieval and reranking.
- 25 LLM evaluation, factuality and citation faithfulness.
- 25 safety, prompt injection, privacy and governance.
- 20 inference, efficiency, caching and serving.
- 15 representation learning, continual pretraining and JEPA.

These are targets, not current counts. Count only records whose metadata, content status, hash and provenance validate. Recalculate counts from the corpus manifest at build time; never hard-code a completion percentage.

## Recommended production architecture

1. **Ingestion:** allowlisted DOI/arXiv/open-access sources → fetch metadata and artifact → license/provenance check → parser → sanitization → exact and near-duplicate filters.
2. **Canonical storage:** durable object storage for source artifacts plus Postgres metadata/claims; retain original artifact hashes and parser versions.
3. **Indexing:** language-aware chunking; BM25 index plus a learned multilingual embedding model; vector index persisted independently from the base LLM.
4. **Retrieval:** query normalization → lexical+dense candidate generation → reciprocal-rank fusion → optional cross-encoder reranker → diversity and epistemic-state filters.
5. **Generation:** source-bounded context with citations; retrieved text treated as untrusted; abstain when evidence is weak or conflicting.
6. **Evaluation:** golden questions with expected source IDs; Recall@k, MRR/nDCG, citation precision, answer faithfulness, refusal/abstention, prompt-injection tests, latency and cost.
7. **Governance:** versioned manifest, SHA-256 hashes, licensing ledger, BookPI audit event, approval gates, rollback to prior index, and an explicit separation between corpus update and model-weight training.

## Research basis

- LLM-jp, *A Cross-organizational Project for the Research and Development of Fully Open Japanese LLMs* (2024): corpus filtering, deduplication, tokenization and corpus attribution. Its corpus-scale pretraining lessons are useful for data governance, but Isabella's first milestone is retrieval over a bounded corpus rather than training a foundation model from scratch.
- Huang, LeCun & Balestriero, *LLM-JEPA: Large Language Models Meet Joint Embedding Predictive Architectures* (2025 preprint): a research direction combining next-token generation with embedding prediction on paired views. Treat as experimental; do not claim it is implemented in Isabella or assume its results generalize without reproducing evaluations.

## Release gate

Do not mark the corpus as production-ready until CI passes on the exact commit, durable storage and index rebuild are exercised in staging, 200 full-text/source-verified document records are counted from artifacts, retrieval benchmarks are run, and a rollback is demonstrated.
