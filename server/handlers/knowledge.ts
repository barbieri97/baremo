/**
 * Base de referências do assistente. Cada conta tem a própria fila; o modelo de
 * embeddings é um só, numa thread. A tela acompanha por `knowledge:overview`.
 */

import { asUser, currentUserId, getDatabase, withUser } from '../db'
import { conflict, notFound, registerHandler } from '../rpc'
import { referencesDir } from '../paths'
import {
  DuplicateKnowledgeDocumentError,
  KnowledgeDocumentNotFoundError,
  listKnowledgeDocuments,
  renameKnowledgeDocument
} from '../repositories/knowledge'
import { KnowledgeIndexer } from '../services/knowledge/ingest'
import { WorkerEmbedder } from '../services/knowledge/worker-embedder'
import type { Embedder, ModelProgress } from '../services/knowledge/embedder'

let worker: WorkerEmbedder | null = null
let modelDownload: ModelProgress | null = null
const indexers = new Map<string, KnowledgeIndexer>()

/** Único embedder do servidor: a pergunta do chat usa o mesmo modelo. */
export const embedder: Embedder = {
  get model() {
    return ensureWorker().model
  },
  get maxDistance() {
    return ensureWorker().maxDistance
  },
  embed: async (texts, kind) => {
    const vectors = await ensureWorker().embed(texts, kind)
    // O download só acabou de fato quando o primeiro lote de vetores sai.
    modelDownload = null
    return vectors
  }
}

function ensureWorker(): WorkerEmbedder {
  worker ??= new WorkerEmbedder((progress) => (modelDownload = progress))
  return worker
}

export function disposeEmbedder(): void {
  worker?.dispose()
  worker = null
}

export function indexerFor(userId: string = currentUserId()): KnowledgeIndexer {
  let indexer = indexers.get(userId)
  if (!indexer) {
    indexer = new KnowledgeIndexer(
      (operation) => withUser(userId, operation),
      embedder,
      () => referencesDir(userId)
    )
    indexers.set(userId, indexer)
  }
  return indexer
}

/** Na subida, o que ficou na fila volta a indexar. */
export async function resumeIndexing(userIds: readonly string[]): Promise<void> {
  for (const id of userIds) await asUser(id, () => indexerFor(id).resumePending())
}

export function registerKnowledgeHandlers(): void {
  registerHandler('knowledge:overview', async () => ({
    documents: (await listKnowledgeDocuments(getDatabase())).map((document) => ({
      ...document,
      needsReindex:
        document.status === 'ready' &&
        document.embeddingModel !== null &&
        document.embeddingModel !== embedder.model
    })),
    progress: indexerFor().progress,
    unavailable: null,
    modelDownload
  }))

  registerHandler('knowledge:rename', ({ id, title }) =>
    withKnowledgeErrors(() => renameKnowledgeDocument(getDatabase(), id, title))
  )

  registerHandler(
    'knowledge:reindex',
    ({ id }) => withKnowledgeErrors(() => indexerFor().reindex(id)),
    { transaction: false }
  )

  registerHandler(
    'knowledge:delete',
    async ({ id }) => {
      await withKnowledgeErrors(() => indexerFor().remove(id))
      return { ok: true as const }
    },
    { transaction: false }
  )
}

async function withKnowledgeErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof KnowledgeDocumentNotFoundError) throw notFound(error.message)
    if (error instanceof DuplicateKnowledgeDocumentError) throw conflict(error.message)
    throw error
  }
}
