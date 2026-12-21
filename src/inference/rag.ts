import { createHash } from 'node:crypto';
import { embed, cosineSimilarity } from './embeddings';

export type RagEpistemicStatus =
  | 'E0_UNVERIFIED'
  | 'E1_SOURCE_FOUND'
  | 'E2_CORROBORATED'
  | 'E3_ACADEMICALLY_SUPPORTED'
  | 'E4_EMPIRICALLY_REPRODUCIBLE'
  | 'E5_VALIDATED'
  | 'E6_ESTABLISHED'
  | 'ED_DISPUTED'
  | 'EX_REJECTED'
  | 'DP_DEPRECATED';

export interface RagDocumentMetadata {
  readonly title?: string;
  readonly source?: string;
  readonly url?: string;
  readonly license?: string;
  readonly language?: string;
  readonly publishedAt?: string;
  readonly epistemicStatus?: RagEpistemicStatus;
  readonly tags?: readonly string[];
}

export interface RagDocument {
  readonly id: string;
  readonly documentId: string;
  readonly text: string;
  readonly embedding: Float32Array;
  readonly terms: readonly string[];
  readonly contentHash: string;
  readonly metadata: RagDocumentMetadata;
}

export interface RagHit {
  readonly id: string;
  readonly text: string;
  readonly score: number;
  readonly chunkId?: string;
  readonly contentHash?: string;
  readonly title?: string;
  readonly source?: string;
  readonly url?: string;
  readonly license?: string;
  readonly epistemicStatus?: RagEpistemicStatus;
}

export interface RagIngestResult {
  readonly accepted: boolean;
  readonly reason:
    | 'accepted'
    | 'empty-content'
    | 'duplicate-id'
    | 'duplicate-content'
    | 'too-large'
    | 'capacity-exceeded';
  readonly documentId: string;
  readonly chunksAdded: number;
  readonly contentHash?: string;
}

export interface RagChunkOptions {
  readonly maxChars?: number;
  readonly overlapChars?: number;
}

const MAX_DOCUMENT_CHARS = 2_000_000;
const DEFAULT_CHUNK_CHARS = 1_200;
const DEFAULT_OVERLAP_CHARS = 160;
const MAX_INDEXED_DOCUMENTS = 5_000;
const MAX_INDEXED_CHUNKS = 50_000;
const TOKEN_PATTERN = /[\p{L}\p{N}]{2,}/gu;
const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'not',
  'but',
  'you',
  'your',
  'into',
  'about',
  'their',
  'they',
  'them',
  'then',
  'una',
  'uno',
  'unos',
  'unas',
  'los',
  'las',
  'del',
  'por',
  'para',
  'con',
  'sin',
  'que',
  'como',
  'sus',
  'son',
  'ser',
  'está',
  'esta',
  'esto',
  'ese',
  'esa',
  'entre',
  'desde',
]);

function normalizeText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\u00a0 ]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function tokenize(text: string): string[] {
  return (
    text
      .toLocaleLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .match(TOKEN_PATTERN) ?? []
  ).filter((term) => !STOP_WORDS.has(term));
}

function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function chunkText(text: string, options: RagChunkOptions = {}): string[] {
  const maxChars = Math.max(
    300,
    Math.min(4_000, Math.floor(options.maxChars ?? DEFAULT_CHUNK_CHARS))
  );
  const overlapChars = Math.max(
    0,
    Math.min(Math.floor(maxChars / 3), Math.floor(options.overlapChars ?? DEFAULT_OVERLAP_CHARS))
  );
  if (text.length <= maxChars) return [text];

  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + maxChars);
    if (end < text.length) {
      const floor = start + Math.floor(maxChars * 0.6);
      const boundary = Math.max(
        text.lastIndexOf('\n\n', end),
        text.lastIndexOf('. ', end),
        text.lastIndexOf('? ', end),
        text.lastIndexOf('! ', end)
      );
      if (boundary >= floor) end = boundary + 1;
    }
    const part = text.slice(start, end).trim();
    if (part) chunks.push(part);
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlapChars);
  }
  return chunks;
}

/**
 * In-process retrieval index. The default vector is a deterministic hashed-token
 * representation, not a learned semantic embedding. Production deployments should
 * inject a validated embedding provider and persist admitted documents in a durable
 * backend; this class itself intentionally does not claim durable storage.
 */
export class SovereignRagStore {
  private readonly docs: RagDocument[] = [];
  private readonly documentIds = new Set<string>();
  private readonly contentHashes = new Set<string>();

  add(id: string, text: string, metadata: RagDocumentMetadata = {}): void {
    this.addOne(id, text, metadata);
  }

  addDocument(
    input: {
      readonly id: string;
      readonly text: string;
      readonly metadata?: RagDocumentMetadata;
    },
    options: RagChunkOptions = {}
  ): RagIngestResult {
    const id = input.id.trim();
    const text = normalizeText(input.text);
    if (!id) throw new Error('RAG_DOCUMENT_ID_REQUIRED');
    if (!text) {
      return { accepted: false, reason: 'empty-content', documentId: id, chunksAdded: 0 };
    }
    if (text.length > MAX_DOCUMENT_CHARS) {
      return { accepted: false, reason: 'too-large', documentId: id, chunksAdded: 0 };
    }
    if (this.documentIds.has(id)) {
      return { accepted: false, reason: 'duplicate-id', documentId: id, chunksAdded: 0 };
    }

    const contentHash = hashText(text);
    if (this.contentHashes.has(contentHash)) {
      return {
        accepted: false,
        reason: 'duplicate-content',
        documentId: id,
        chunksAdded: 0,
        contentHash,
      };
    }

    const chunks = chunkText(text, options);
    if (
      this.documentIds.size >= MAX_INDEXED_DOCUMENTS ||
      this.docs.length + chunks.length > MAX_INDEXED_CHUNKS
    ) {
      return { accepted: false, reason: 'capacity-exceeded', documentId: id, chunksAdded: 0 };
    }
    const metadata = Object.freeze({ ...(input.metadata ?? {}) });
    chunks.forEach((chunk, index) => {
      const chunkId = id + '#' + String(index + 1).padStart(4, '0');
      this.insertChunk(id, chunkId, chunk, metadata);
    });
    this.documentIds.add(id);
    this.contentHashes.add(contentHash);
    return {
      accepted: true,
      reason: 'accepted',
      documentId: id,
      chunksAdded: chunks.length,
      contentHash,
    };
  }

  private addOne(id: string, rawText: string, metadata: RagDocumentMetadata): void {
    const normalizedId = id.trim();
    const text = normalizeText(rawText);
    if (!normalizedId) throw new Error('RAG_DOCUMENT_ID_REQUIRED');
    if (!text) throw new Error('RAG_DOCUMENT_CONTENT_REQUIRED');
    if (text.length > MAX_DOCUMENT_CHARS) throw new Error('RAG_DOCUMENT_TOO_LARGE');
    if (this.documentIds.has(normalizedId)) return;

    const contentHash = hashText(text);
    if (this.contentHashes.has(contentHash)) return;
    this.insertChunk(normalizedId, normalizedId, text, Object.freeze({ ...metadata }));
    this.documentIds.add(normalizedId);
    this.contentHashes.add(contentHash);
  }

  private insertChunk(
    documentId: string,
    chunkId: string,
    text: string,
    metadata: RagDocumentMetadata
  ): void {
    this.docs.push(
      Object.freeze({
        id: chunkId,
        documentId,
        text,
        embedding: embed(text),
        terms: Object.freeze(tokenize(text)),
        contentHash: hashText(text),
        metadata,
      })
    );
  }

  search(query: string, k = 3): RagHit[] {
    const terms = tokenize(query);
    if (terms.length === 0 || this.docs.length === 0) return [];
    if (!Number.isInteger(k) || k < 1 || k > 100) throw new Error('RAG_INVALID_LIMIT');

    const queryVector = embed(query);
    const averageLength =
      this.docs.reduce((sum, doc) => sum + doc.terms.length, 0) / this.docs.length || 1;
    const documentFrequency = new Map<string, number>();
    for (const term of new Set(terms)) {
      documentFrequency.set(
        term,
        this.docs.reduce((count, doc) => count + (doc.terms.includes(term) ? 1 : 0), 0)
      );
    }

    const bestByDocument = new Map<string, RagHit>();
    for (const doc of this.docs) {
      const frequencies = new Map<string, number>();
      for (const term of doc.terms) {
        frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
      }

      let bm25 = 0;
      for (const term of new Set(terms)) {
        const tf = frequencies.get(term) ?? 0;
        if (tf === 0) continue;
        const df = documentFrequency.get(term) ?? 0;
        const idf = Math.log(1 + (this.docs.length - df + 0.5) / (df + 0.5));
        const k1 = 1.2;
        const b = 0.75;
        bm25 +=
          idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.terms.length / averageLength))));
      }

      const lexicalScore = bm25 / (bm25 + 4);
      const vectorScore = Math.max(0, cosineSimilarity(queryVector, doc.embedding));
      const score = Number((0.78 * lexicalScore + 0.22 * vectorScore).toFixed(6));
      if (score <= 0) continue;

      const hit: RagHit = Object.freeze({
        id: doc.documentId,
        text: doc.text,
        score,
        chunkId: doc.id,
        contentHash: doc.contentHash,
        title: doc.metadata.title,
        source: doc.metadata.source,
        url: doc.metadata.url,
        license: doc.metadata.license,
        epistemicStatus: doc.metadata.epistemicStatus,
      });
      const current = bestByDocument.get(doc.documentId);
      if (!current || hit.score > current.score) bestByDocument.set(doc.documentId, hit);
    }

    return [...bestByDocument.values()].sort((a, b) => b.score - a.score).slice(0, k);
  }

  size(): number {
    return this.documentIds.size;
  }

  chunkCount(): number {
    return this.docs.length;
  }
}

export const sovereignRag = new SovereignRagStore();

sovereignRag.add(
  'isabella-identity',
  'Isabella Villaseñor AI es un runtime de inteligencia artificial gobernada, anclado en Real del Monte, Hidalgo, México. Invariante: CAPABILITY ≠ AUTHORITY ≠ EXECUTION ≠ EVIDENCE ≠ LEARNING ≠ PRODUCTION.',
  {
    title: 'Identidad y límites de Isabella',
    source: 'Repositorio Isabella',
    epistemicStatus: 'E5_VALIDATED',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'governance',
  'Gobernanza CROWN, AEGIS Triple Blockade, BookPI hash-chain SHA-3, IKES memoria epistémica E0-E6, Veritas verificador de evidencia.',
  {
    title: 'Gobernanza y trazabilidad',
    source: 'Repositorio Isabella',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'territory',
  'Real del Monte (Mineral del Monte), Hidalgo, México, 2660 msnm. Panteón Inglés (1851), Mina de Acosta (1727), Mina La Dificultad (1865), Museo del Paste (2012).',
  {
    title: 'Territorio de referencia',
    source: 'Corpus local Isabella',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'monetization',
  'Monetización con Profit Guard: precio mínimo = costo * (1 + margen bps/10000). Nunca por debajo del costo. Split 75/25 soberanía.',
  {
    title: 'Reglas declaradas de monetización',
    source: 'Corpus local Isabella',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'llm',
  'Implementación verificable en este repositorio: Isabella usa un LLM fundacional con rutas de proveedor, recuperación local, límites de tokens, caché y fallback determinista. La disponibilidad y selección de proveedores depende de la configuración del entorno; no equivale a inferencia siempre local ni a autonomía irrestricta.',
  {
    title: 'Arquitectura de inferencia',
    source: 'Repositorio Isabella',
    epistemicStatus: 'E5_VALIDATED',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'source-isabella-genesis-paper',
  'Fuente documental: ISABELLA AI GENESIS — Documento Técnico Final Unificado. Describe una propuesta de arquitectura federada, soberanía tecnológica, auditoría abierta, gobernanza distribuida, resiliencia y acceso abierto. Es una visión técnica del documento; las cifras, nodos, garantías criptográficas y despliegues descritos no se consideran hechos operativos sin evidencia verificable independiente.',
  {
    title: 'Isabella AI Genesis',
    source: 'Documento de diseño',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'source-atlas-architecture',
  'Fuente documental: notas de ATLAS Trascendence/TAMV del repositorio compilacion-isabella. Propone un registro canónico de documentos, identidades, versiones, hashes, eventos auditables, observabilidad, publicación científica y federación por contratos. Las integraciones con ORCID, Zenodo, Figshare, OpenAIRE, GitHub y los servicios propuestos deben tratarse como objetivos hasta comprobar su estado en el código o en un sistema conectado.',
  {
    title: 'ATLAS Trascendence',
    source: 'Notas arquitectónicas',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'source-tamv-heptafederation',
  'Fuente documental: ecosistemacivil.txt y documentos del repositorio compilacion-isabella. TAMV presenta un marco conceptual heptafederado con dominios de gobernanza, identidad y seguridad, cómputo, cognición, simulación, economía e interoperabilidad/cultura-territorio. Los dominios organizan la visión arquitectónica; no implican por sí solos que existan siete redes operativas.',
  {
    title: 'TAMV heptafederación',
    source: 'Documentación de diseño',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'source-governance-principles',
  'Invariante arquitectónico: capacidad no equivale a autoridad, ejecución, evidencia, aprendizaje ni estado de producción. La arquitectura documental prioriza mínimo privilegio, validación, trazabilidad, separación de dominios, revisión humana para decisiones de impacto y tratamiento de sistemas externos como no confiables por defecto. Toda respuesta debe distinguir políticas implementadas de políticas propuestas.',
  {
    title: 'Principios de gobernanza',
    source: 'Canon arquitectónico',
    epistemicStatus: 'E5_VALIDATED',
    language: 'es-MX',
  }
);
sovereignRag.add(
  'source-atlas-document-lifecycle',
  'Propuesta ATLAS: un documento canónico puede tener identificador, namespace, versión, estado draft/validated/published/archived, metadatos normalizados y hash del contenido. El flujo de publicación o federación debería validar permisos, preservar historial y emitir eventos auditables; estos elementos describen el diseño fuente y no confirman que un depósito externo haya ocurrido.',
  {
    title: 'Ciclo de vida documental ATLAS',
    source: 'Notas arquitectónicas',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'es-MX',
  }
);

sovereignRag.add(
  'source-llmjp-corpus-methods',
  'Resumen de LLM-jp (2024), A Cross-organizational Project for the Research and Development of Fully Open Japanese LLMs. El documento describe construcción de corpus multilingües con filtrado por idioma y calidad, deduplicación de documentos con SimHash, normalización estructural, tokenización y exploración de recuperación dispersa y densa para atribución de corpus. Aplicación a Isabella: versionar los artefactos originales, preservar hashes y procedencia, detectar duplicados y medir recuperación léxica y densa por separado. La escala de preentrenamiento descrita por el paper no debe confundirse con el objetivo de RAG sobre 200 documentos. Esta entrada es un resumen de fuente, no el texto completo ni una implementación de sus herramientas.',
  {
    title: 'LLM-jp — corpus construction and attribution (source summary)',
    source: 'arXiv preprint',
    url: 'https://arxiv.org/abs/2407.03963',
    license: 'verify-at-source',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'en',
    tags: ['corpus-quality', 'deduplication', 'tokenization', 'retrieval', 'provenance'],
  }
);
sovereignRag.add(
  'source-llm-jepa-representation-learning',
  'Resumen de Huang, LeCun y Balestriero (2025), LLM-JEPA: Large Language Models Meet Joint Embedding Predictive Architectures. El preprint propone combinar la pérdida generativa de siguiente token con predicción en espacio de embeddings usando dos vistas del mismo conocimiento, por ejemplo descripción en lenguaje natural y código. Sus resultados son experimentales y se reportan en tareas/modelos seleccionados. Aplicación a Isabella: construir pares alineados consulta-evidencia, intención-cambio de código y afirmación-prueba para futuras evaluaciones; solo considerar entrenamiento JEPA tras reproducir resultados, medir costes y disponer de un pipeline de entrenamiento compatible. Ingestar documentos no actualiza los pesos del LLM. Esta entrada es un resumen de fuente, no el texto completo ni evidencia de que JEPA esté implementado.',
  {
    title: 'LLM-JEPA — representation learning (source summary)',
    source: 'arXiv preprint',
    url: 'https://arxiv.org/abs/2509.14252',
    license: 'verify-at-source',
    epistemicStatus: 'E1_SOURCE_FOUND',
    language: 'en',
    tags: ['jepa', 'representation-learning', 'training-evaluation', 'preprint'],
  }
);
