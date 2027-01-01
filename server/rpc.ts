/**
 * Fronteira das operações.
 *
 * Toda operação do contrato passa por aqui, sempre nesta ordem: papel exigido,
 * validação da entrada com Zod, transação em nome da conta, execução. O retorno
 * é um envelope `IpcResult`: exceção vira erro estruturado, nunca stack trace.
 */

import type { z } from 'zod'
import { contracts } from '@shared/contracts'
import type { ChannelName, ChannelOutput, IpcError, IpcResult } from '@shared/contracts'
import { asUser, withUser } from './db'

/** Erro de domínio com código — o jeito de um handler recusar sem estourar. */
export class HandlerError extends Error {
  constructor(
    readonly code: IpcError['code'],
    message: string,
    readonly details?: unknown
  ) {
    super(message)
    this.name = 'HandlerError'
  }
}

export const notFound = (message = 'Registro não encontrado.'): HandlerError =>
  new HandlerError('not_found', message)

export const conflict = (message: string, details?: unknown): HandlerError =>
  new HandlerError('conflict', message, details)

export const forbidden = (message: string): HandlerError => new HandlerError('forbidden', message)

export const invalid = (message: string, details?: unknown): HandlerError =>
  new HandlerError('validation', message, details)

/** Conta autenticada, já conferida no banco neste pedido. */
export interface Caller {
  readonly id: string
  readonly name: string
  readonly role: 'user' | 'admin'
  readonly mustChangePassword: boolean
}

export interface HandlerOptions {
  /** Papel mínimo. O padrão exige login. */
  readonly role?: 'user' | 'admin'
  /** `false` para quem chama rede externa ou demora: abre transações curtas por conta própria. */
  readonly transaction?: boolean
}

export type Handler<C extends ChannelName> = (
  input: z.output<(typeof contracts)[C]['input']>,
  caller: Caller
) => ChannelOutput<C> | Promise<ChannelOutput<C>>

interface Registration {
  readonly handler: (input: never, caller: Caller) => unknown
  readonly options: HandlerOptions
}

const registered = new Map<ChannelName, Registration>()

export function registerHandler<C extends ChannelName>(
  channel: C,
  handler: Handler<C>,
  options: HandlerOptions = {}
): void {
  if (registered.has(channel)) throw new Error(`Operação registrada duas vezes: ${channel}`)
  registered.set(channel, { handler: handler as Registration['handler'], options })
}

export async function invoke(
  channel: string,
  rawInput: unknown,
  caller: Caller
): Promise<IpcResult<unknown>> {
  const registration = registered.get(channel as ChannelName)
  if (!registration) return fail({ code: 'not_found', message: 'Operação desconhecida.' })

  const { handler, options } = registration
  if (caller.mustChangePassword) {
    return fail({ code: 'forbidden', message: 'Crie uma senha nova para continuar.' })
  }
  if (options.role === 'admin' && caller.role !== 'admin') {
    return fail({ code: 'forbidden', message: 'Esta área é só do administrador.' })
  }

  const contract = contracts[channel as ChannelName]
  const parsed = contract.input.safeParse(rawInput)
  if (!parsed.success) {
    return fail({
      code: 'validation',
      message: 'Dados inválidos para esta operação.',
      details: describeIssues(parsed.error)
    })
  }

  try {
    const run = async (): Promise<unknown> => handler(parsed.data as never, caller)
    const data =
      options.transaction === false ? await asUser(caller.id, run) : await withUser(caller.id, run)

    if (process.env['NODE_ENV'] !== 'production') {
      const output = contract.output.safeParse(data)
      if (!output.success) {
        console.error(`[rpc] saída fora do contrato em ${channel}:`, describeIssues(output.error))
      }
    }
    return { ok: true, data }
  } catch (error) {
    return fail(toError(error, channel))
  }
}

function fail(error: IpcError): IpcResult<never> {
  return { ok: false, error }
}

export interface FieldIssue {
  readonly path: string
  readonly message: string
}

/** Achata os problemas do Zod em `campo → mensagem`, como os formulários precisam. */
export function describeIssues(error: z.ZodError<unknown>): FieldIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message
  }))
}

/** Detalhe de exceção fica no log do servidor e não atravessa a fronteira. */
export function toError(error: unknown, origin: string): IpcError {
  if (error instanceof HandlerError) {
    return { code: error.code, message: error.message, details: error.details }
  }
  // Chave estrangeira: o id não existe nesta conta. 23503 é do Postgres.
  const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : null
  if (cause?.code === '23503') {
    return { code: 'not_found', message: 'Registro não encontrado ou ainda em uso.' }
  }
  console.error(`[rpc] erro não tratado em ${origin}:`, error)
  return { code: 'internal', message: 'Ocorreu um erro inesperado. Tente de novo.' }
}

/** Confere, na subida, que todo canal do contrato tem handler. */
export function assertAllChannelsRegistered(): void {
  const missing = registeredGap()
  if (missing.length > 0) throw new Error(`Operações sem handler: ${missing.join(', ')}`)
}

export function registeredGap(): string[] {
  return (Object.keys(contracts) as ChannelName[]).filter((channel) => !registered.has(channel))
}
