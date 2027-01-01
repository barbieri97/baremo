/** Configuração vinda do ambiente. Falta de segredo derruba a subida, não o uso. */

export interface Env {
  readonly databaseUrl: string
  readonly dataDir: string
  readonly secret: string
  readonly gatewayBaseUrl: string | undefined
  readonly gatewayModelsUrl: string
  readonly transcriptionMode: 'gateway' | 'simulada'
}

const GATEWAY_MODELS = 'https://ai-gateway.vercel.sh/v1/models'

let cached: Env | null = null

export function env(): Env {
  cached ??= read(process.env)
  return cached
}

/** Para os testes. */
export function setEnv(next: Env | null): void {
  cached = next
}

export function read(source: NodeJS.ProcessEnv): Env {
  const secret = source['BAREMO_SECRET'] ?? ''
  if (secret.length < 32) {
    throw new Error('Defina BAREMO_SECRET com pelo menos 32 caracteres (npm run segredos).')
  }
  const databaseUrl = source['DATABASE_URL'] ?? ''
  if (databaseUrl === '') throw new Error('Defina DATABASE_URL.')

  return {
    databaseUrl,
    dataDir: source['DATA_DIR'] || '.data',
    secret,
    gatewayBaseUrl: source['AI_GATEWAY_BASE_URL'] || undefined,
    gatewayModelsUrl: source['AI_GATEWAY_MODELS_URL'] || GATEWAY_MODELS,
    transcriptionMode: source['TRANSCRIPTION_MODE'] === 'simulada' ? 'simulada' : 'gateway'
  }
}
