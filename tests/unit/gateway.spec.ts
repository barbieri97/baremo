/** O cliente da AI Gateway contra um servidor falso que fala o mesmo protocolo. */

import { createServer } from 'node:http'
import type { IncomingHttpHeaders, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { classifyError, generateReply } from '../../server/ai/gateway'
import { setEnv } from '../../server/env'

let server: Server
let status = 200
let parts: unknown[] = []
let seen: { url: string; headers: IncomingHttpHeaders; body: Record<string, unknown> }

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = ''
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()))
    request.on('end', () => {
      seen = { url: request.url ?? '', headers: request.headers, body: JSON.parse(raw) }
      if (status !== 200) {
        response.writeHead(status, { 'content-type': 'application/json' })
        const type = status === 401 ? 'authentication_error' : 'internal_server_error'
        response.end(JSON.stringify({ error: { message: 'recusado', type } }))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const part of parts) response.write(`data: ${JSON.stringify(part)}\n\n`)
      response.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  setEnv({
    databaseUrl: '',
    dataDir: '',
    secret: '',
    gatewayBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v4/ai`,
    gatewayModelsUrl: '',
    transcriptionMode: 'simulada'
  })
})

afterAll(() => {
  setEnv(null)
  server.close()
})

const finish = (unified: string) => ({
  type: 'finish',
  finishReason: { unified, raw: unified },
  usage: {
    inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 5, text: 5, reasoning: 0 }
  }
})

const ask = (onText: (text: string) => void = () => undefined) =>
  generateReply({
    apiKey: 'chave-da-pessoa',
    model: 'empresa/modelo',
    system: 'Instruções',
    messages: [{ role: 'user', content: 'Oi' }],
    tools: [
      {
        name: 'listar',
        description: 'Lista',
        parameters: { type: 'object', properties: { limite: { type: 'number' } } }
      }
    ],
    signal: new AbortController().signal,
    onText
  })

describe('cliente da AI Gateway', () => {
  it('entrega o texto aos poucos, com a chave e o modelo da pessoa', async () => {
    status = 200
    parts = [
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: '1' },
      { type: 'text-delta', id: '1', delta: 'Olá, ' },
      { type: 'text-delta', id: '1', delta: 'tudo bem?' },
      { type: 'text-end', id: '1' },
      finish('stop')
    ]
    const pieces: string[] = []
    const reply = await ask((text) => pieces.push(text))

    expect(pieces).toEqual(['Olá, ', 'tudo bem?'])
    expect(reply).toMatchObject({ text: 'Olá, tudo bem?', stop: 'end' })
    expect([reply.inputTokens, reply.outputTokens]).toEqual([12, 5])
    expect(seen.url).toBe('/v4/ai/language-model')
    expect(seen.headers.authorization).toBe('Bearer chave-da-pessoa')
    expect(JSON.stringify(seen.headers)).toContain('empresa/modelo')
    // Dado de saúde: nunca sem a recusa de treinamento.
    expect(seen.body['providerOptions']).toMatchObject({
      gateway: { disallowPromptTraining: true }
    })
  })

  it('devolve o pedido de ferramenta com os argumentos lidos', async () => {
    status = 200
    parts = [
      { type: 'stream-start', warnings: [] },
      { type: 'tool-call', toolCallId: 'a', toolName: 'listar', input: '{"limite":3}' },
      finish('tool-calls')
    ]
    const reply = await ask()
    expect(reply.stop).toBe('tool_calls')
    expect(reply.toolCalls).toEqual([{ id: 'a', name: 'listar', args: { limite: 3 } }])
  })

  it('explica a chave recusada sem repetir a chave', async () => {
    status = 401
    const error = await ask().catch((cause: unknown) => cause)
    const { code, message } = classifyError(error)
    expect(code).toBe('invalid_key')
    expect(message).not.toContain('chave-da-pessoa')
  })
})
