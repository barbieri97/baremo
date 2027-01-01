/**
 * Como um anexo chega ao modelo: o arquivo em si, quando o modelo lê aquele
 * tipo, ou o texto extraído no servidor.
 */

import { readFile } from 'node:fs/promises'
import { extractText, NoTextError } from '../services/knowledge/extract'
import { spreadsheetToText } from '../services/catalog/spreadsheet'
import type { AiModelInfo } from '@shared/contracts/entities-ai'

/** Em base64 cresce 4/3, e o pedido inteiro tem teto. */
const MAX_INLINE_BYTES = 12 * 1024 * 1024
const MAX_TEXT_CHARS = 200_000

const SPREADSHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export type FileContent =
  | { readonly kind: 'file'; readonly mime: string; readonly data: Buffer }
  | { readonly kind: 'text'; readonly text: string; readonly truncated: boolean }

export async function readForModel(
  path: string,
  mime: string,
  sizeBytes: number,
  model: Pick<AiModelInfo, 'readsPdf' | 'readsImages' | 'name'>
): Promise<FileContent> {
  if (mime.startsWith('image/')) {
    if (!model.readsImages) {
      throw new Error(
        `O modelo ${model.name} não lê imagens. Escolha um modelo com leitura de imagem.`
      )
    }
    if (sizeBytes > MAX_INLINE_BYTES)
      throw new Error('A imagem passa do limite de 12 MB para leitura.')
    return { kind: 'file', mime, data: await readFile(path) }
  }

  if (mime === 'application/pdf') {
    if (model.readsPdf && sizeBytes <= MAX_INLINE_BYTES) {
      return { kind: 'file', mime, data: await readFile(path) }
    }
    try {
      return asText(
        (await extractText(path, mime)).pages
          .map(({ page, text }) => `[página ${page}]\n${text}`)
          .join('\n\n')
      )
    } catch (error) {
      if (!(error instanceof NoTextError)) throw error
      throw new Error(
        `Este PDF é escaneado e não tem texto. O modelo ${model.name} não lê PDF; escolha um que leia.`
      )
    }
  }

  if (mime === SPREADSHEET) return asText(await spreadsheetToText(path))
  if (mime === DOCX || mime.startsWith('text/')) {
    return asText((await extractText(path, mime)).pages.map((page) => page.text).join('\n\n'))
  }

  throw new Error(
    'Este tipo de arquivo não pode ser lido pelo assistente. Áudio precisa ser transcrito antes.'
  )
}

function asText(text: string): FileContent {
  return {
    kind: 'text',
    text: text.slice(0, MAX_TEXT_CHARS),
    truncated: text.length > MAX_TEXT_CHARS
  }
}
