/** Lista de modelos da Gateway, filtrada pelo que o app consegue usar. */

import { z } from 'zod'
import { env } from '../env'
import type { AiModelInfo } from '@shared/contracts/entities-ai'

const CACHE_MS = 10 * 60 * 1000

const price = z.coerce.number().nullish().catch(null)

const modelSchema = z.object({
  id: z.string(),
  name: z.string().catch(''),
  owned_by: z.string().catch(''),
  type: z.string().catch('language'),
  context_window: z.number().nullish().catch(null),
  tags: z.array(z.string()).catch([]),
  modalities: z
    .object({ input: z.array(z.string()).catch([]) })
    .nullish()
    .catch(null),
  pricing: z
    .object({ input: price, output: price, transcription_duration_cost_per_second: price })
    .nullish()
    .catch(null),
  zdr: z.string().nullish().catch(null)
})
type GatewayModel = z.infer<typeof modelSchema>

/** Só entram modelos cujo formato de falantes sabemos ler. */
export const DIARIZATION_MODELS = ['microsoft/mai-transcribe-2', 'elevenlabs/scribe-v3'] as const

let cache: { at: number; models: GatewayModel[] } | null = null

export function clearModelCache(): void {
  cache = null
}

async function fetchModels(): Promise<GatewayModel[]> {
  if (cache !== null && Date.now() - cache.at < CACHE_MS) return cache.models

  const response = await fetch(env().gatewayModelsUrl, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`A lista de modelos respondeu ${response.status}.`)
  const body = z.object({ data: z.array(z.unknown()) }).parse(await response.json())

  const models = body.data.flatMap((item) => {
    const parsed = modelSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
  cache = { at: Date.now(), models }
  return models
}

export async function listModels(kind: 'chat' | 'transcription'): Promise<AiModelInfo[]> {
  const models = await fetchModels()
  return models
    .filter((model) =>
      kind === 'chat'
        ? model.type === 'language' && model.tags.includes('tool-use')
        : (DIARIZATION_MODELS as readonly string[]).includes(model.id)
    )
    .map(toInfo)
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name))
}

export async function findModel(id: string): Promise<AiModelInfo | null> {
  const model = (await fetchModels()).find((item) => item.id === id)
  return model ? toInfo(model) : null
}

export async function supportsStructuredOutput(id: string): Promise<boolean> {
  return (
    (await fetchModels()).find((item) => item.id === id)?.tags.includes('structured-output') ??
    false
  )
}

function toInfo(model: GatewayModel): AiModelInfo {
  const input = model.modalities?.input ?? []
  const perMillion = (value: number | null | undefined): number | null =>
    value === null || value === undefined ? null : Math.round(value * 1e6 * 1e4) / 1e4
  const perSecond = model.pricing?.transcription_duration_cost_per_second

  return {
    id: model.id,
    name: model.name || model.id,
    provider: model.owned_by || model.id.split('/')[0]!,
    contextWindow: model.context_window ?? null,
    inputPrice: perMillion(model.pricing?.input),
    outputPrice: perMillion(model.pricing?.output),
    hourPrice: perSecond ? Math.round(perSecond * 3600 * 100) / 100 : null,
    readsImages: input.includes('image') || model.tags.includes('vision'),
    readsPdf: input.includes('pdf') || model.tags.includes('file-input'),
    zeroDataRetention: model.zdr === 'all' || model.zdr === 'some'
  }
}
