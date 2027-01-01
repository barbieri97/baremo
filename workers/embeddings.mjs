/**
 * Thread de embeddings: gerar vetores de um PDF grande ocupa a CPU por segundos,
 * e no processo do servidor isso travaria todos os pedidos.
 *
 * O modelo é baixado do Hugging Face na primeira vez e fica em cache no volume.
 * Nenhum texto sai do servidor.
 *
 *   ← { id, model, texts, kind }
 *   → { id, vectors } | { id, error } | { type: 'progress', file, percent }
 */

import { parentPort, workerData } from 'node:worker_threads'
import { env, pipeline } from '@huggingface/transformers'

env.cacheDir = workerData.modelsDir
env.allowLocalModels = false

const extractors = new Map()

function extractorFor(model) {
  let extractor = extractors.get(model)
  if (extractor === undefined) {
    extractor = pipeline('feature-extraction', model, {
      dtype: 'q8',
      progress_callback: (info) => {
        if (info.status !== 'progress') return
        parentPort.postMessage({
          type: 'progress',
          file: info.file ?? null,
          percent: typeof info.progress === 'number' ? info.progress : null
        })
      }
    })
    // Uma falha (rede fora no primeiro download) não pode ficar presa no cache.
    extractor.catch(() => extractors.delete(model))
    extractors.set(model, extractor)
  }
  return extractor
}

// Uma requisição por vez: o onnxruntime já paraleliza internamente.
let queue = Promise.resolve()

parentPort.on('message', (request) => {
  queue = queue.then(async () => {
    try {
      const extractor = await extractorFor(request.model)
      const prefixed = request.texts.map((text) => `${request.kind}: ${text}`)
      const output = await extractor(prefixed, { pooling: 'mean', normalize: true })
      parentPort.postMessage({ id: request.id, vectors: output.tolist() })
    } catch (error) {
      parentPort.postMessage({
        id: request.id,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  })
})
