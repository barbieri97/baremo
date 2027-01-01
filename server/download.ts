import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createError, getHeader, sendStream, setResponseHeaders, setResponseStatus } from 'h3'
import type { H3Event } from 'h3'

/** Nome com acento no formato que todo navegador aceita. */
export function disposition(kind: 'inline' | 'attachment', name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16)}`
  )
  return `${kind}; filename="${plain}"; filename*=UTF-8''${encoded}`
}

/** Envia um arquivo do disco, com suporte a trechos para áudio e vídeo. */
export async function sendFile(event: H3Event, path: string): Promise<void> {
  const info = await stat(path).catch(() => null)
  if (!info) throw createError({ statusCode: 404, message: 'O arquivo não está mais no servidor.' })

  const range = /^bytes=(\d+)-(\d*)$/.exec(getHeader(event, 'range') ?? '')
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1
  if (start > end) throw createError({ statusCode: 416, message: 'Trecho inválido.' })

  if (range) setResponseStatus(event, 206)
  setResponseHeaders(event, {
    'accept-ranges': 'bytes',
    'content-length': end - start + 1,
    ...(range ? { 'content-range': `bytes ${start}-${end}/${info.size}` } : {})
  })
  await sendStream(event, createReadStream(path, { start, end }))
}
