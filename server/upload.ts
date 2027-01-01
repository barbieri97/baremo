/**
 * Recebe um arquivo por pedido, com os bytes no corpo e o nome num cabeçalho.
 * Vai direto para o disco: áudio de 200 MB não passa pela memória, e o nome não
 * aparece em log de acesso.
 */

import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { getHeader } from 'h3'
import type { H3Event } from 'h3'
import { uploadsDir } from './paths'
import { invalid } from './rpc'

export interface ReceivedFile {
  readonly path: string
  readonly name: string
}

/** O temporário é apagado quando `operation` termina, dê certo ou não. */
export async function withUpload<T>(
  event: H3Event,
  maxBytes: number,
  operation: (file: ReceivedFile) => Promise<T>
): Promise<T> {
  const tooLarge = (): Error =>
    invalid(`O arquivo passa do limite de ${Math.round(maxBytes / 1024 / 1024)} MB.`)
  if (Number(getHeader(event, 'content-length') ?? 0) > maxBytes) throw tooLarge()

  let name: string
  try {
    name = basename(decodeURIComponent(getHeader(event, 'x-nome-do-arquivo') ?? '')).slice(0, 400)
  } catch {
    name = ''
  }
  if (name === '') throw invalid('O envio veio sem o nome do arquivo.')

  const path = join(uploadsDir(), randomUUID())
  let received = 0
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      received += chunk.length
      done(received > maxBytes ? tooLarge() : null, chunk)
    }
  })
  try {
    await pipeline(event.node.req, limit, createWriteStream(path))
    if (received === 0) throw invalid('O arquivo está vazio.')
    return await operation({ path, name })
  } finally {
    await rm(path, { force: true })
  }
}
