/**
 * Cliente do servidor.
 *
 * As telas chamam `api('patients:list', { … })` e recebem o dado ou uma exceção,
 * com os tipos do contrato. Uploads, downloads e o chat têm funções próprias.
 */

import type {
  ChannelInput,
  ChannelName,
  ChannelOutput,
  IpcError,
  IpcErrorCode,
  IpcResult
} from '@shared/contracts'
import type { AiStreamEvent, ChatRequest } from '@shared/contracts/entities-ai'

/** Erro vindo do servidor, já com o código do contrato. */
export class BaremoError extends Error {
  constructor(
    readonly code: IpcError['code'] | 'unauthorized',
    message: string,
    readonly details?: unknown
  ) {
    super(message)
    this.name = 'BaremoError'
  }
}

let whenSignedOut: () => void = () => undefined

/** O que fazer quando a sessão cai no meio do uso. */
export function onSignedOut(listener: () => void): void {
  whenSignedOut = listener
}

const CODE_BY_STATUS: Readonly<Record<number, IpcErrorCode>> = {
  400: 'validation',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'validation'
}

function httpError(status: number, body: string): BaremoError {
  let message = 'Não foi possível falar com o servidor. Tente de novo.'
  let details: unknown
  try {
    const parsed = JSON.parse(body) as { message?: string; data?: unknown }
    if (parsed.message) message = parsed.message
    details = parsed.data
  } catch {
    // Resposta de um proxy, sem o nosso formato.
  }
  if (status === 401) {
    whenSignedOut()
    return new BaremoError('unauthorized', message)
  }
  return new BaremoError(CODE_BY_STATUS[status] ?? 'internal', message, details)
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new BaremoError('io', 'Sem conexão com o servidor. Confira a internet e tente de novo.')
  }
  if (!response.ok) throw httpError(response.status, await response.text())
  return response
}

function jsonBody(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }
}

export async function api<C extends ChannelName>(
  channel: C,
  ...[payload]: ChannelInput<C> extends void ? [] : [ChannelInput<C>]
): Promise<ChannelOutput<C>> {
  const response = await request(`/api/rpc/${channel}`, jsonBody({ input: payload }))
  const result = (await response.json()) as IpcResult<unknown>
  if (!result.ok) {
    throw new BaremoError(result.error.code, result.error.message, result.error.details)
  }
  return result.data as ChannelOutput<C>
}

export async function getJson<T>(path: string): Promise<T> {
  return (await (await request(path)).json()) as T
}

export async function postJson<T>(path: string, body: unknown = {}): Promise<T> {
  return (await (await request(path, jsonBody(body))).json()) as T
}

/**
 * Envia um arquivo. `XMLHttpRequest` porque só ele informa o progresso do envio,
 * e um áudio de sessão ou o banco do desktop levam minutos.
 */
export function upload<T>(
  path: string,
  file: File,
  options: { query?: Record<string, string | null>; onProgress?: (percent: number) => void } = {}
): Promise<T> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(options.query ?? {})) if (value) query.set(key, value)
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', query.size > 0 ? `${path}?${query}` : path)
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.setRequestHeader('x-nome-do-arquivo', encodeURIComponent(file.name))
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.((event.loaded / event.total) * 100)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText) as T)
      else reject(httpError(xhr.status, xhr.responseText))
    }
    xhr.onerror = () =>
      reject(new BaremoError('io', 'O envio foi interrompido. Confira a internet e tente de novo.'))
    xhr.send(file)
  })
}

/** Salva um arquivo gerado na própria tela. */
export function saveBlob(blob: Blob, fileName: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = fileName
  link.click()
  // O navegador ainda está lendo o endereço quando `click` retorna.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

async function saveResponse(response: Response): Promise<void> {
  const header = response.headers.get('content-disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1]
  saveBlob(await response.blob(), encoded ? decodeURIComponent(encoded) : 'arquivo')
}

export async function download(path: string): Promise<void> {
  await saveResponse(await request(path))
}

export async function downloadReport(input: {
  kind: 'results' | 'comparative' | 'document'
  assessmentId?: string
  comparisonAssessmentId?: string
  comparisonAssessmentIds?: string[]
  documentId?: string
}): Promise<void> {
  await saveResponse(await request('/api/relatorio', jsonBody(input)))
}

/** Um turno do chat. Resolve quando o servidor encerra; abortar cancela a geração. */
export async function streamChat(
  input: ChatRequest,
  onEvent: (event: AiStreamEvent) => void,
  signal: AbortSignal
): Promise<void> {
  const response = await request('/api/chat', { ...jsonBody(input), signal })
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += value
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() ?? ''
    for (const block of blocks) {
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      if (data) onEvent(JSON.parse(data) as AiStreamEvent)
    }
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Ocorreu um erro inesperado.'
}

/** Problemas por campo, quando o erro veio da validação da entrada. */
export function fieldIssues(error: unknown): { path: string; message: string }[] {
  if (!(error instanceof BaremoError) || error.code !== 'validation') return []
  return Array.isArray(error.details) ? (error.details as { path: string; message: string }[]) : []
}
