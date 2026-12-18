import { describe, expect, it } from 'vitest';
import { SovereignRagStore } from '../../src/inference/rag';

describe('SovereignRagStore corpus ingestion', () => {
  it('chunks long documents and preserves source provenance in hits', () => {
    const rag = new SovereignRagStore();
    const text = Array.from({ length: 18 }, (_, index) =>
      `Section ${index}. Retrieval augmented generation uses evidence provenance and citation fidelity. `
    ).join('\n\n');

    const result = rag.addDocument({
      id: 'paper-rag-001',
      text,
      metadata: {
        title: 'RAG evidence study',
        source: 'arXiv',
        url: 'https://arxiv.org/abs/2005.11401',
        license: 'verify-at-source',
        epistemicStatus: 'E1_SOURCE_FOUND',
        language: 'en',
      },
    }, { maxChars: 300, overlapChars: 40 });

    expect(result.accepted).toBe(true);
    expect(result.chunksAdded).toBeGreaterThan(1);
    expect(rag.size()).toBe(1);
    expect(rag.chunkCount()).toBe(result.chunksAdded);

    const [hit] = rag.search('evidence provenance citation fidelity', 1);
    expect(hit?.id).toBe('paper-rag-001');
    expect(hit?.title).toBe('RAG evidence study');
    expect(hit?.source).toBe('arXiv');
    expect(hit?.epistemicStatus).toBe('E1_SOURCE_FOUND');
    expect(hit?.chunkId).toContain('paper-rag-001#');
  });

  it('rejects duplicate content even when a new identifier is supplied', () => {
    const rag = new SovereignRagStore();
    const first = rag.addDocument({ id: 'doc-a', text: 'A unique corpus document about evidence provenance.' });
    const duplicate = rag.addDocument({ id: 'doc-b', text: 'A unique corpus document about evidence provenance.' });

    expect(first.accepted).toBe(true);
    expect(duplicate.accepted).toBe(false);
    expect(duplicate.reason).toBe('duplicate-content');
    expect(rag.size()).toBe(1);
  });

  it('rejects empty, oversized, and invalid search requests without corrupting the index', () => {
    const rag = new SovereignRagStore();
    expect(rag.addDocument({ id: 'empty', text: '   ' }).reason).toBe('empty-content');
    expect(rag.addDocument({ id: 'large', text: 'x'.repeat(2_000_001) }).reason).toBe('too-large');
    rag.add('valid', 'Hybrid retrieval combines BM25 lexical search and hashed-token similarity.');
    expect(() => rag.search('hybrid retrieval', 0)).toThrow('RAG_INVALID_LIMIT');
    expect(rag.size()).toBe(1);
  });
});
