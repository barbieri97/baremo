/**
 * Chamadas à Vercel AI Gateway. É o único arquivo do servidor que conhece o AI
 * SDK; o ciclo de ferramentas continua manual, no orquestrador.
 */

import { createGateway, GatewayError } from '@ai-sdk/gateway'
import type { GatewayProvider } from '@ai-sdk/gateway'
import { generateText, jsonSchema, Output, streamText, tool } from 'ai'
import type { JSONSchema7, ModelMessage, ToolSet } from 'ai'
import type { z } from 'zod'
import { env } from '../env'
import type { ToolDeclaration } from './types'
import type { AiStreamEvent } from '@shared/contracts/entities-ai'

export type AiErrorCode = Extract<AiStreamEvent, { kind: 'error' }>['code']

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly args: Record<string, unknown>
}

export interface ModelRequest {
  readonly apiKey: string
  readonly model: string
  readonly system: string
  readonly messages: ModelMessage[]
  readonly tools: readonly ToolDeclaration[]
  readonly signal: AbortSignal
  readonly onText: (text: string) => void
}

export interface ModelReply {
  readonly text: string
  readonly toolCalls: readonly ToolCall[]
  readonly stop: 'end' | 'tool_calls' | 'truncated' | 'safety'
  readonly inputTokens: number
  readonly outputTokens: number
  /** Turno do modelo no formato nativo, para voltar inteiro na próxima chamada. */
  readonly messages: readonly ModelMessage[]
}

export type GenerateReply = (request: ModelRequest) => Promise<ModelReply>

export function gatewayFor(apiKey: string): GatewayProvider {
  const { gatewayBaseUrl } = env()
  return createGateway({ apiKey, ...(gatewayBaseUrl ? { baseURL: gatewayBaseUrl } : {}) })
}

/** Dado de saúde: só provedores que não treinam com o que recebem. */
export const PRIVACY_OPTIONS = { gateway: { disallowPromptTraining: true } }

export const generateReply: GenerateReply = async (request) => {
  const tools: ToolSet = Object.fromEntries(
    request.tools.map((declaration) => [
      declaration.name,
      tool({
        description: declaration.description,
        inputSchema: jsonSchema<Record<string, unknown>>(declaration.parameters as JSONSchema7)
      })
    ])
  )

  const result = streamText({
    model: gatewayFor(request.apiKey)(request.model),
    instructions: request.system,
    messages: request.messages,
    tools,
    abortSignal: request.signal,
    providerOptions: PRIVACY_OPTIONS,
    // O erro é lançado abaixo; o padrão do SDK despejaria o pedido no log.
    onError: () => undefined
  })

  const toolCalls: ToolCall[] = []
  let text = ''

  for await (const part of result.fullStream) {
    if (part.type === 'text-delta') {
      text += part.text
      request.onText(part.text)
    } else if (part.type === 'tool-call') {
      toolCalls.push({
        id: part.toolCallId,
        name: part.toolName,
        args: isRecord(part.input) ? part.input : {}
      })
    } else if (part.type === 'error') {
      throw part.error
    } else if (part.type === 'abort') {
      throw new DOMException('Cancelado.', 'AbortError')
    }
  }

  const [finishReason, usage, response] = await Promise.all([
    result.finishReason,
    result.usage,
    result.response
  ])

  // Cortada no meio, a chamada de ferramenta vem com argumentos incompletos.
  const truncated = finishReason === 'length'
  return {
    text,
    toolCalls: truncated ? [] : toolCalls,
    stop:
      finishReason === 'content-filter'
        ? 'safety'
        : truncated
          ? 'truncated'
          : toolCalls.length > 0
            ? 'tool_calls'
            : 'end',
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    messages: response.messages
  }
}

/** Resposta única no formato do schema, sem ferramentas. */
export async function generateStructured<T>(request: {
  apiKey: string
  model: string
  system: string
  messages: ModelMessage[]
  schema: z.ZodType<T>
  signal?: AbortSignal
}): Promise<{ value: T; tokens: number }> {
  const result = await generateText({
    model: gatewayFor(request.apiKey)(request.model),
    instructions: request.system,
    messages: request.messages,
    output: Output.object({ schema: request.schema }),
    abortSignal: request.signal,
    providerOptions: PRIVACY_OPTIONS
  })
  return {
    value: result.output,
    tokens: (result.usage.inputTokens ?? 0) + (result.usage.outputTokens ?? 0)
  }
}

/** Confere a chave sem gastar tokens. */
export async function testKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  try {
    if (env().gatewayBaseUrl) {
      const response = await fetch(env().gatewayModelsUrl, {
        headers: { authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15_000)
      })
      return response.ok
        ? { ok: true, message: 'Conexão com o servidor de IA configurado funcionou.' }
        : { ok: false, message: `O servidor de IA respondeu ${response.status}.` }
    }
    const { balance } = await gatewayFor(apiKey).getCredits()
    const amount = Number(balance)
    return {
      ok: true,
      message: Number.isFinite(amount)
        ? `Chave válida. Saldo na Vercel: US$ ${amount.toFixed(2).replace('.', ',')}.`
        : 'Chave válida.'
    }
  } catch (error) {
    return { ok: false, message: classifyError(error).message }
  }
}

/** Mensagem por tipo de falha, com o que a pessoa pode fazer. */
export function classifyError(error: unknown): { code: AiErrorCode; message: string } {
  const cause = rootCause(error)
  const raw = cause instanceof Error ? cause.message : String(cause)
  const status = statusOf(cause)

  if ((cause instanceof Error && cause.name === 'AbortError') || /\babort/i.test(raw)) {
    return { code: 'cancelled', message: 'Consulta cancelada.' }
  }
  if (status === 401) {
    return {
      code: 'invalid_key',
      message: 'A chave da Vercel AI Gateway foi recusada. Confira a chave nas configurações.'
    }
  }
  if (status === 402 || /insufficient (funds|credit)|credit balance/i.test(raw)) {
    return {
      code: 'no_credits',
      message:
        'Sua conta na Vercel está sem créditos para a AI Gateway. Adicione saldo e tente de novo.'
    }
  }
  if (status === 429) {
    return {
      code: 'rate_limited',
      message: 'Limite de uso atingido. Aguarde alguns instantes e tente de novo.'
    }
  }
  if (status === 404) {
    return {
      code: 'unknown',
      message: 'Este modelo não está mais disponível. Escolha outro e tente de novo.'
    }
  }
  if (
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|fetch failed|cannot connect/i.test(raw)
  ) {
    return {
      code: 'offline',
      message:
        'Não foi possível alcançar o serviço de IA. O restante do Baremo continua funcionando.'
    }
  }
  return { code: 'unknown', message: `Falha ao consultar a IA: ${raw.slice(0, 300)}` }
}

/** O SDK embrulha a falha final em `RetryError.lastError`. */
function rootCause(error: unknown): unknown {
  const last = (error as { lastError?: unknown } | null)?.lastError
  return last === undefined ? error : rootCause(last)
}

function statusOf(error: unknown): number | null {
  if (GatewayError.isInstance(error)) return error.statusCode
  const status = (error as { statusCode?: unknown } | null)?.statusCode
  return typeof status === 'number' ? status : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
