/**
 * Importação do Baremo para desktop: `baremo.db` sozinho ou um `.zip` com ele e
 * a pasta `arquivos/`. O banco é lido numa cópia temporária; a gravação é uma
 * transação só, e reenviar o mesmo arquivo não duplica nem altera o que já veio.
 */

import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { getTableColumns } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import yauzl from 'yauzl'
import type { Entry, ZipFile } from 'yauzl'
import { getDatabase, inDatabase } from '../../db'
import type { BaremoDatabase } from '../../db'
import { run } from '../../db/gateway'
import * as tables from '../../db/schema'
import { uploadsDir } from '../../paths'
import { getProfile, listColors, saveProfile } from '../../repositories/config'
import { countWhere } from '../../repositories/helpers'
import { listCognitiveFunctions } from '../../repositories/trees'
import { conflict, invalid } from '../../rpc'
import { recordAudit } from '../audit'
import { exists, resolveBlobPath, storeFile } from '../attachments/storage'
import { ancestorPath } from '@shared/domain/tree'

export const MAX_DESKTOP_BYTES = 4 * 1024 * 1024 * 1024
/** Schema da versão 0.19, a última do desktop. */
const SCHEMA_VERSION = 6
const MAX_UNPACKED_BYTES = 12 * 1024 * 1024 * 1024
const TOKEN_TTL_MS = 60 * 60 * 1000
const BLOB = /(?:^|\/)arquivos\/[0-9a-f]{2}\/([0-9a-f]{64}(?:\.[a-z0-9]{1,8})?)$/

type SourceRow = Record<string, unknown>

/** Ordem em que as chaves estrangeiras permitem gravar. */
const TABLES: readonly [string, PgTable][] = [
  ['colors', tables.colors],
  ['cognitive_functions', tables.cognitiveFunctions],
  ['instruments', tables.instruments],
  ['instrument_secondary_functions', tables.instrumentSecondaryFunctions],
  ['classification_ranges', tables.classificationRanges],
  ['patients', tables.patients],
  ['assessments', tables.assessments],
  ['assessment_results', tables.assessmentResults],
  ['attachments', tables.attachments],
  ['documents', tables.documents],
  ['document_versions', tables.documentVersions],
  ['document_templates', tables.documentTemplates],
  ['ai_sessions', tables.aiSessions],
  ['ai_messages', tables.aiMessages],
  ['ai_tool_calls', tables.aiToolCalls],
  ['ai_skills', tables.aiSkills],
  ['audit_log', tables.auditLog]
]

interface Staged {
  readonly userId: string
  readonly folder: string
  readonly files: ReadonlyMap<string, string>
  readonly expiresAt: number
}
const staged = new Map<string, Staged>()

export interface DesktopPreview {
  readonly token: string
  readonly patients: number
  readonly assessments: number
  readonly results: number
  readonly documents: number
  readonly instruments: number
  readonly attachments: number
  readonly missingFiles: number
  /** Pacientes que já vieram numa importação anterior. */
  readonly alreadyImported: number
}

export async function stageDesktopImport(
  userId: string,
  file: { path: string }
): Promise<DesktopPreview> {
  for (const [token, item] of staged) {
    if (item.expiresAt < Date.now() || item.userId === userId) await discard(token)
  }

  const token = randomUUID()
  const folder = join(uploadsDir(), `desktop-${token}`)
  await mkdir(folder)
  try {
    const database = join(folder, 'baremo.db')
    const files = new Map<string, string>()
    if (await isZip(file.path)) await unpack(file.path, folder, files)
    else await rename(file.path, database)
    if (!(await exists(database))) {
      throw invalid(
        'O arquivo .zip não tem o baremo.db. Compacte a pasta de dados do Baremo inteira.'
      )
    }

    const preview = await withSource(database, async (read) => {
      const attachments = read('attachments')
      const ids = new Set(read('patients').map((row) => String(row['id'])))
      const known = await inDatabase((handle) =>
        handle.db.select({ id: tables.patients.id }).from(tables.patients)
      )
      return {
        token,
        patients: ids.size,
        assessments: read('assessments').length,
        results: read('assessment_results').length,
        documents: read('documents').length,
        instruments: read('instruments').length,
        attachments: attachments.length,
        missingFiles: attachments.filter((row) => !files.has(fileKey(row))).length,
        alreadyImported: known.filter((row) => ids.has(row.id)).length
      }
    })
    staged.set(token, { userId, folder, files, expiresAt: Date.now() + TOKEN_TTL_MS })
    return preview
  } catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
}

export async function applyDesktopImport(
  userId: string,
  token: string
): Promise<{ patients: number; files: number; missingFiles: number }> {
  const item = staged.get(token)
  if (!item || item.userId !== userId || item.expiresAt < Date.now()) {
    throw conflict('Esta importação expirou. Envie o arquivo de novo.')
  }
  // Sai da lista antes de gravar: dois cliques não importam duas vezes.
  staged.delete(token)

  try {
    return await withSource(join(item.folder, 'baremo.db'), async (read) => {
      const patients = await inDatabase((handle) => copyRows(handle, read))

      let files = 0
      let missingFiles = 0
      for (const row of read('attachments')) {
        const source = item.files.get(fileKey(row))
        const [sha256, extension] = [String(row['sha256']), String(row['extension'] ?? '')]
        if (source) {
          const stored = await storeFile(source, extension)
          // O conteúdo precisa bater com o que o banco diz.
          if (stored.sha256 === sha256) files++
          else missingFiles++
        } else if (!(await exists(resolveBlobPath(sha256, extension)))) missingFiles++
      }
      return { patients, files, missingFiles }
    })
  } finally {
    await rm(item.folder, { recursive: true, force: true })
  }
}

async function copyRows(
  handle: BaremoDatabase,
  read: (table: string) => SourceRow[]
): Promise<number> {
  const before = await countWhere(handle, tables.patients)
  const ids = await matchCatalog(handle, read)
  const templates = new Set(
    (await handle.db.select().from(tables.documentTemplates)).map(
      (row) => `${row.type}/${row.name}`
    )
  )

  for (const [name, table] of TABLES) {
    const columns = Object.entries(getTableColumns(table)).filter(([key]) => key !== 'userId')
    const values = sortParentsFirst(read(name))
      // Cor ou função que a conta já tem: as referências passam a apontar para ela.
      .filter((row) => !ids.has(String(row['id'])))
      .filter(
        (row) =>
          name !== 'document_templates' ||
          !templates.has(`${String(row['type'])}/${String(row['name'])}`)
      )
      .map((row) =>
        Object.fromEntries(
          columns
            .filter(([, column]) => row[column.name] !== undefined)
            .map(([key, column]) => {
              const value = row[column.name]
              if (column.columnType === 'PgBoolean') return [key, Boolean(value)]
              // O modelo antigo não existe na Gateway: a conversa usa o padrão da conta.
              if (name === 'ai_sessions' && key === 'model') return [key, '']
              if (key === 'contentJson') return [key, replaceIds(String(value), ids)]
              return [key, typeof value === 'string' ? (ids.get(value) ?? value) : value]
            })
        )
      )
    for (let start = 0; start < values.length; start += 500) {
      await run(
        handle.db
          .insert(table)
          .values(values.slice(start, start + 500) as never)
          .onConflictDoNothing()
      )
    }
  }

  const [profile] = read('professional_profile')
  if (profile && (await getProfile(handle)).name.trim() === '') {
    const text = (key: string): string => String(profile[key] ?? '')
    await saveProfile(handle, {
      name: text('name'),
      crp: text('crp'),
      specialty: text('specialty'),
      phone: text('phone'),
      email: text('email'),
      address: text('address'),
      logoDataUrl: text('logo_data_url') || null
    })
  }

  const imported = (await countWhere(handle, tables.patients)) - before
  await recordAudit(getDatabase(), {
    entity: 'patient',
    entityId: null,
    action: 'create',
    summary: `Dados do Baremo para desktop importados: ${imported} paciente(s) novo(s).`
  })
  return imported
}

/**
 * A conta já nasce com paleta e funções de exemplo, iguais às do desktop mas com
 * outros ids. Casa as cores pelo valor e as funções pelo caminho de nomes.
 */
async function matchCatalog(
  handle: BaremoDatabase,
  read: (table: string) => SourceRow[]
): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const match = (from: string, to: string | undefined): void => {
    if (to !== undefined && to !== from) ids.set(from, to)
  }

  const colors = new Map(
    (await listColors(handle)).map((color) => [color.hex.toUpperCase(), color.id])
  )
  for (const row of read('colors')) {
    match(String(row['id']), colors.get(String(row['hex']).toUpperCase()))
  }

  const pathOf = (
    nodes: readonly { id: string; parentId: string | null; name: string; order: number }[],
    id: string
  ): string =>
    ancestorPath(nodes, id)
      .map((node) => node.name.trim().toLocaleLowerCase('pt-BR'))
      .join('\u0000')
  const current = await listCognitiveFunctions(handle)
  const byPath = new Map(current.map((node) => [pathOf(current, node.id), node.id]))
  const source = read('cognitive_functions').map((row) => ({
    id: String(row['id']),
    parentId: row['parent_id'] === null ? null : String(row['parent_id']),
    name: String(row['name']),
    order: Number(row['order'])
  }))
  for (const node of source) match(node.id, byPath.get(pathOf(source, node.id)))
  return ids
}

function replaceIds(json: string, ids: ReadonlyMap<string, string>): string {
  return json.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    (id) => ids.get(id) ?? id
  )
}

function sortParentsFirst(rows: SourceRow[]): SourceRow[] {
  if (rows[0]?.['parent_id'] === undefined) return rows
  const byId = new Map(rows.map((row) => [row['id'], row]))
  const depth = (row: SourceRow): number => {
    let level = 0
    for (
      let at = byId.get(row['parent_id']);
      at && level <= rows.length;
      at = byId.get(at['parent_id'])
    ) {
      level++
    }
    return level
  }
  return rows
    .map((row) => ({ row, level: depth(row) }))
    .sort((a, b) => a.level - b.level)
    .map(({ row }) => row)
}

async function withSource<T>(
  path: string,
  operation: (read: (table: string) => SourceRow[]) => Promise<T>
): Promise<T> {
  const { DatabaseSync } = await import('node:sqlite')
  let database: InstanceType<typeof DatabaseSync> | null = null
  try {
    let version = 0
    try {
      database = new DatabaseSync(path)
      version = Number(database.prepare('PRAGMA user_version').get()?.['user_version'] ?? 0)
      const found = database
        .prepare(
          "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('patients', 'assessments')"
        )
        .get()
      if (Number(found?.['n']) !== 2) throw new Error('sem tabelas')
    } catch {
      throw invalid('Este arquivo não é um banco do Baremo.')
    }
    if (version < SCHEMA_VERSION) {
      throw conflict(
        'Este banco é de uma versão antiga. Atualize o Baremo do computador para a 0.19, abra-o uma vez e envie de novo.'
      )
    }
    if (version > SCHEMA_VERSION)
      throw conflict('Este banco é de uma versão desconhecida do Baremo.')

    const source = database
    const allowed = new Set([...TABLES.map(([name]) => name), 'professional_profile'])
    return await operation((table) => {
      if (!allowed.has(table)) throw new Error(`Tabela fora da importação: ${table}`)
      return source.prepare(`SELECT * FROM "${table}"`).all() as SourceRow[]
    })
  } finally {
    database?.close()
  }
}

function fileKey(row: SourceRow): string {
  const extension = String(row['extension'] ?? '')
  return extension ? `${String(row['sha256'])}.${extension}` : String(row['sha256'])
}

async function isZip(path: string): Promise<boolean> {
  const file = await open(path)
  try {
    const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0)
    return buffer.toString('latin1') === 'PK\u0003\u0004'
  } finally {
    await file.close()
  }
}

/** Extrai só o banco e os blobs, com nomes que nós escolhemos. */
async function unpack(path: string, folder: string, files: Map<string, string>): Promise<void> {
  const zip = await new Promise<ZipFile>((resolve, reject) =>
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (error, opened) =>
      error ? reject(invalid('Não foi possível abrir este .zip.')) : resolve(opened)
    )
  )
  let total = 0
  try {
    await new Promise<void>((resolve, reject) => {
      const extract = async (entry: Entry): Promise<void> => {
        const name = entry.fileName.replaceAll('\\', '/')
        const blob = BLOB.exec(name)?.[1]
        const isDatabase =
          /(?:^|\/)baremo\.db(-wal)?$/.exec(name) !== null && !name.includes('backups/')
        if (!blob && !isDatabase) return
        total += entry.uncompressedSize
        if (total > MAX_UNPACKED_BYTES) throw invalid('O conteúdo do .zip é grande demais.')
        const target = join(folder, blob ?? (name.endsWith('-wal') ? 'baremo.db-wal' : 'baremo.db'))
        const stream = await new Promise<NodeJS.ReadableStream>((done, fail) =>
          zip.openReadStream(entry, (error, opened) => (error ? fail(error) : done(opened)))
        )
        await pipeline(stream, createWriteStream(target))
        if (blob) files.set(blob, target)
      }
      zip.on('entry', (entry: Entry) => {
        extract(entry).then(() => zip.readEntry(), reject)
      })
      zip.on('end', resolve)
      zip.on('error', () => reject(invalid('Este .zip está danificado ou tem nomes inválidos.')))
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
}

async function discard(token: string): Promise<void> {
  const item = staged.get(token)
  staged.delete(token)
  if (item) await rm(item.folder, { recursive: true, force: true })
}
