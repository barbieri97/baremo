/** Sessão em cookie selado e as conferências que toda rota autenticada faz. */

import { createHmac } from 'node:crypto'
import {
  createError,
  getHeader,
  getMethod,
  getRequestHost,
  getRequestIP,
  getRequestProtocol,
  useSession
} from 'h3'
import type { H3Event } from 'h3'
import { env } from './env'
import { HandlerError } from './rpc'
import type { Caller } from './rpc'
import { activeUser } from './services/accounts'

interface SessionData {
  userId?: string
  version?: number
}

const MAX_AGE = 60 * 60 * 24 * 7

function session(event: H3Event) {
  return useSession<SessionData>(event, {
    name: 'baremo-sessao',
    password: createHmac('sha256', env().secret).update('sessao').digest('hex'),
    maxAge: MAX_AGE,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: getRequestProtocol(event, { xForwardedProto: true }) === 'https'
    }
  })
}

export async function startSession(
  event: H3Event,
  user: { id: string; sessionVersion: number }
): Promise<void> {
  await (await session(event)).update({ userId: user.id, version: user.sessionVersion })
}

export async function endSession(event: H3Event): Promise<void> {
  await (await session(event)).clear()
}

export async function sessionUser(event: H3Event): ReturnType<typeof activeUser> {
  const { userId, version } = (await session(event)).data
  return userId && version !== undefined ? await activeUser(userId, version) : null
}

/** Conta autenticada, conferida no banco a cada pedido. */
export async function requireCaller(
  event: H3Event,
  options: { allowPasswordChange?: boolean } = {}
): Promise<Caller> {
  const user = await sessionUser(event)
  if (!user) throw createError({ statusCode: 401, message: 'Entre para continuar.' })
  if (user.mustChangePassword && !options.allowPasswordChange) {
    throw createError({ statusCode: 403, message: 'Crie uma senha nova para continuar.' })
  }
  return {
    id: user.id,
    name: user.name,
    role: user.role === 'admin' ? 'admin' : 'user',
    mustChangePassword: user.mustChangePassword
  }
}

/** Escrita só a partir do próprio site. `SameSite` ajuda, mas não basta sozinho. */
export function assertSameOrigin(event: H3Event): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(getMethod(event))) return
  const origin = getHeader(event, 'origin')
  const host = getRequestHost(event, { xForwardedHost: true })
  let allowed = getHeader(event, 'sec-fetch-site') === 'same-origin'
  if (origin) {
    try {
      allowed = new URL(origin).host === host
    } catch {
      allowed = false
    }
  }
  if (!allowed) throw createError({ statusCode: 403, message: 'Origem não permitida.' })
}

// ─── Limite de tentativas ────────────────────────────────────────────────────

const attempts = new Map<string, { count: number; resetAt: number }>()

/** Conta tentativas em memória: basta para uma instância só. */
export function limitAttempts(
  event: H3Event,
  scope: string,
  max: number,
  minutes: number
): () => void {
  const now = Date.now()
  if (attempts.size > 10_000) {
    for (const [key, entry] of attempts) if (entry.resetAt < now) attempts.delete(key)
  }
  const key = `${scope}|${getRequestIP(event) ?? ''}`
  const entry = attempts.get(key)
  const current =
    entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + minutes * 60_000 }
  if (current.count >= max) {
    throw createError({
      statusCode: 429,
      message: `Muitas tentativas. Aguarde ${Math.ceil((current.resetAt - now) / 60_000)} min.`
    })
  }
  current.count++
  attempts.set(key, current)
  return () => attempts.delete(key)
}

const STATUS: Readonly<Record<HandlerError['code'], number>> = {
  validation: 400,
  not_found: 404,
  conflict: 409,
  forbidden: 403,
  io: 500,
  internal: 500
}

/** Converte erro de domínio em resposta HTTP, para as rotas fora do RPC. */
export async function respond<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof HandlerError) {
      throw createError({
        statusCode: STATUS[error.code],
        message: error.message,
        data: error.details
      })
    }
    if (error instanceof Error && 'statusCode' in error) throw error
    console.error('[api] erro não tratado:', error)
    throw createError({ statusCode: 500, message: 'Ocorreu um erro inesperado. Tente de novo.' })
  }
}
