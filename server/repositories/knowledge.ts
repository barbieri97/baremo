/**
 * Base de referências do assistente: documentos, trechos e busca híbrida.
 *
 * É a bibliografia da conta, sem vínculo com paciente; por isso fica fora do
 * `AgentReadRepository`. A busca funde dois sinais por Reciprocal Rank Fusion:
 * vetorial (pgvector, mesmo sentido com outras palavras) e lexical (tsvector sem
 * acento, para o termo exato de uma norma ou sigla de teste).
 */

import { transaction, first, run } from '../db/gateway'
import { randomUUID } from 'node:crypto'
import { count, desc, eq, sql } from 'drizzle-orm'
import { rows } from '../db/gateway'
import type { BaremoDatabase } from '../db/gateway'
import { knowledgeChunks, knowledgeDocuments } from '../db/schema'
import type { Chunk } from '../services/knowledge/chunk'
import type { KnowledgeDocument, KnowledgeStatus } from '@shared/contracts/entities-knowledge'
import { KNOWLEDGE_STATUSES } from '@shared/contracts/entities-knowledge'
import { nowIso } from './helpers'

type Row = typeof knowledgeDocuments.$inferSelect

/** Candidatos buscados em cada lista antes da fusão. */
const CANDIDATES = 20
/** Constante do RRF; 60 é o valor do artigo original e o padrão de mercado. */
const RRF_K = 60

export const DEFAULT_SEARCH_LIMIT = 6
export const MAX_SEARCH_LIMIT = 10

export class KnowledgeDocumentNotFoundError extends Error {
  constructor() {
    super('Documento de referência não encontrado.')
    this.name = 'KnowledgeDocumentNotFoundError'
  }
}

export class DuplicateKnowledgeDocumentError extends Error {
  constructor(readonly existingTitle: string) {
    super(`Este arquivo já está na base de referências, como "${existingTitle}".`)
    this.name = 'DuplicateKnowledgeDocumentError'
  }
}

function toDocument(row: Row): KnowledgeDocument {
  const status = (KNOWLEDGE_STATUSES as readonly string[]).includes(row.status)
    ? (row.status as KnowledgeStatus)
    : 'failed'
  return { ...row, status }
}

export async function listKnowledgeDocuments(handle: BaremoDatabase): Promise<KnowledgeDocument[]> {
  return (
    await handle.db.select().from(knowledgeDocuments).orderBy(desc(knowledgeDocuments.createdAt))
  ).map(toDocument)
}

export async function getKnowledgeDocument(
  handle: BaremoDatabase,
  id: string
): Promise<KnowledgeDocument> {
  const row = await first(
    handle.db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, id))
  )
  if (!row) throw new KnowledgeDocumentNotFoundError()
  return toDocument(row)
}

/** Documentos prontos para busca — é o que decide se a tool aparece no prompt. */
export async function countReadyKnowledgeDocuments(handle: BaremoDatabase): Promise<number> {
  const [row] = await handle.db
    .select({ value: count() })
    .from(knowledgeDocuments)
    .where(eq(knowledgeDocuments.status, 'ready'))
  return row?.value ?? 0
}

export async function createKnowledgeDocument(
  handle: BaremoDatabase,
  input: {
    title: string
    originalName: string
    sha256: string
    extension: string
    mime: string
    sizeBytes: number
  }
): Promise<KnowledgeDocument> {
  const existing = await first(
    handle.db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.sha256, input.sha256))
  )
  if (existing) throw new DuplicateKnowledgeDocumentError(existing.title)

  const now = nowIso()
  const row = { id: randomUUID(), ...input, status: 'pending', createdAt: now, updatedAt: now }
  await run(handle.db.insert(knowledgeDocuments).values(row))
  return await getKnowledgeDocument(handle, row.id)
}

export async function setKnowledgeStatus(
  handle: BaremoDatabase,
  id: string,
  status: KnowledgeStatus,
  error: string | null = null
): Promise<void> {
  await run(
    handle.db
      .update(knowledgeDocuments)
      .set({ status, error, updatedAt: nowIso() })
      .where(eq(knowledgeDocuments.id, id))
  )
}

/**
 * Troca todos os trechos do documento de uma vez, numa transação: uma
 * reindexação que falhe no meio deixa o documento com os trechos antigos, nunca
 * com metade de cada.
 */
export async function replaceKnowledgeChunks(
  handle: BaremoDatabase,
  documentId: string,
  input: {
    chunks: readonly Chunk[]
    vectors: readonly Float32Array[]
    pageCount: number | null
    embeddingModel: string
  }
): Promise<void> {
  if (input.chunks.length !== input.vectors.length) {
    throw new Error('Quantidade de vetores diferente da de trechos.')
  }

  await transaction(handle, async () => {
    await run(handle.db.delete(knowledgeChunks).where(eq(knowledgeChunks.documentId, documentId)))

    // Em lotes: o protocolo do Postgres limita os parâmetros por comando.
    for (let start = 0; start < input.chunks.length; start += 200) {
      await run(
        handle.db.insert(knowledgeChunks).values(
          input.chunks.slice(start, start + 200).map((chunk, offset) => ({
            documentId,
            ordinal: chunk.ordinal,
            page: chunk.page,
            text: chunk.text,
            embedding: input.vectors[start + offset]!
          }))
        )
      )
    }

    await run(
      handle.db
        .update(knowledgeDocuments)
        .set({
          status: 'ready',
          error: null,
          chunkCount: input.chunks.length,
          pageCount: input.pageCount,
          embeddingModel: input.embeddingModel,
          updatedAt: nowIso()
        })
        .where(eq(knowledgeDocuments.id, documentId))
    )
  })()
}

export async function renameKnowledgeDocument(
  handle: BaremoDatabase,
  id: string,
  title: string
): Promise<KnowledgeDocument> {
  await getKnowledgeDocument(handle, id)
  await run(
    handle.db
      .update(knowledgeDocuments)
      .set({ title: title.trim(), updatedAt: nowIso() })
      .where(eq(knowledgeDocuments.id, id))
  )
  return await getKnowledgeDocument(handle, id)
}

export async function deleteKnowledgeDocument(
  handle: BaremoDatabase,
  id: string
): Promise<KnowledgeDocument> {
  const document = await getKnowledgeDocument(handle, id)
  await run(handle.db.delete(knowledgeDocuments).where(eq(knowledgeDocuments.id, id)))
  return document
}

export interface KnowledgeHit {
  readonly chunkId: number
  readonly documentId: string
  readonly title: string
  readonly page: number | null
  readonly text: string
  /** Pontuação do RRF; só serve para ordenar. */
  readonly score: number
}

export async function searchKnowledge(
  handle: BaremoDatabase,
  input: {
    embedding: Float32Array
    text: string
    /** Só trechos vetorizados por este modelo são comparáveis com a pergunta. */
    model: string
    /** Vizinho vetorial mais distante que isto não conta como relevante. */
    maxDistance: number
    limit?: number
  }
): Promise<KnowledgeHit[]> {
  const limit = Math.min(
    Math.max(1, Math.round(input.limit ?? DEFAULT_SEARCH_LIMIT)),
    MAX_SEARCH_LIMIT
  )

  // O KNN sempre devolve os k vizinhos, mesmo quando nenhum tem relação com a
  // pergunta; o corte por distância é o que permite uma busca voltar vazia.
  const vector = `[${Array.from(input.embedding).join(',')}]`
  const neighbours = await rows<{ id: number; distance: number }>(
    handle,
    sql`SELECT c.id, (c.embedding <=> ${vector}::vector)::float8 AS distance
          FROM knowledge_chunks c
          JOIN knowledge_documents d ON d.id = c.document_id
         WHERE d.status = 'ready' AND d.embedding_model = ${input.model}
         ORDER BY distance
         LIMIT ${CANDIDATES}`
  )
  const vectorIds = neighbours
    .filter((row) => row.distance <= input.maxDistance)
    .map((row) => row.id)

  const terms = searchTerms(input.text)
  const lexical =
    terms.length === 0
      ? []
      : await rows<{ id: number }>(
          handle,
          sql`WITH consulta AS (
                 SELECT to_tsquery('simple', string_agg(quote_literal(sem_acento(termo)), ' | ')) AS q
                   FROM unnest(string_to_array(${terms.join(' ')}, ' ')) AS termo)
               SELECT c.id
                 FROM knowledge_chunks c
                 JOIN knowledge_documents d ON d.id = c.document_id, consulta
                WHERE d.status = 'ready' AND d.embedding_model = ${input.model}
                  AND c.search @@ consulta.q
                ORDER BY ts_rank(c.search, consulta.q) DESC, c.id
                LIMIT ${CANDIDATES}`
        )
  const lexicalIds = lexical.map((row) => row.id)

  const scores = new Map<number, number>()
  for (const ids of [vectorIds, lexicalIds]) {
    ids.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1)))
  }
  if (scores.size === 0) return []

  const found = await rows<Omit<KnowledgeHit, 'score'>>(
    handle,
    sql`SELECT c.id AS "chunkId", c.document_id AS "documentId", d.title AS title,
               c.page AS page, c.text AS text
          FROM knowledge_chunks c
          JOIN knowledge_documents d ON d.id = c.document_id
         WHERE c.id IN (${sql.join(
           [...scores.keys()].map((id) => sql`${id}`),
           sql`, `
         )})`
  )

  return found
    .map((row) => ({ ...row, score: scores.get(row.chunkId) ?? 0 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/**
 * Termos da pergunta para a busca lexical, ligados por OR na consulta: um trecho
 * não precisa conter todos. Só letras e números passam, então nada do texto é
 * lido como sintaxe do `tsquery`. Palavras de uma ou duas letras ficam de fora.
 */
export function searchTerms(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((term) => term.length >= 3 || /\d/.test(term))
    )
  ].slice(0, 32)
}
