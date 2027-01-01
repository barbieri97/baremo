/**
 * Tudo o que o servidor grava em disco. Cada conta tem a própria pasta: um hash
 * igual em duas contas são dois arquivos, e excluir a conta apaga a pasta.
 */

import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { currentUserId } from './db'
import { env } from './env'

const ACCOUNT_ID = /^[0-9a-f-]{36}$/

export function dataDir(): string {
  return resolve(env().dataDir)
}

export function userDir(userId: string = currentUserId()): string {
  if (!ACCOUNT_ID.test(userId)) throw new Error('Identificador de conta inválido.')
  return join(dataDir(), 'contas', userId)
}

export function attachmentsDir(): string {
  return ensureDir(join(userDir(), 'arquivos'))
}

/** `arquivos/<sha[0:2]>/<sha>.<ext>` — o caminho canônico de um blob. */
export function blobPath(sha256: string, extension: string): string {
  const suffix = extension ? `.${extension.replace(/^\./, '')}` : ''
  return join(attachmentsDir(), sha256.slice(0, 2), `${sha256}${suffix}`)
}

/** Originais da base de referências, separados dos anexos de pacientes. */
export function referencesDir(userId?: string): string {
  return ensureDir(join(userDir(userId), 'referencias'))
}

/** Áudio à espera de transcrição. */
export function audioDir(userId?: string): string {
  return ensureDir(join(userDir(userId), 'audio'))
}

/** Cache do modelo de embeddings local, baixado uma única vez. */
export function modelsDir(): string {
  return ensureDir(join(dataDir(), 'modelos'))
}

/** Uploads em andamento; esvaziada na subida. */
export function uploadsDir(): string {
  return ensureDir(join(dataDir(), 'temporarios'))
}

export function ensureDir(path: string): string {
  mkdirSync(path, { recursive: true })
  return path
}
