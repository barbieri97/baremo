/** Importação do catálogo por rascunho e modelos publicados pelo admin. */

import { randomUUID } from 'node:crypto'
import { asc, eq } from 'drizzle-orm'
import { getDatabase, inDatabase } from '../db'
import { first } from '../db/gateway'
import { catalogTemplates } from '../db/schema'
import { conflict, invalid, notFound, registerHandler } from '../rpc'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { classifyError, generateStructured } from '../ai/gateway'
import { readForModel } from '../ai/file-reading'
import { supportsStructuredOutput } from '../ai/models'
import { addTokenUsage } from '../repositories/ai-config'
import { logAdminAction } from '../services/accounts'
import { recordAudit } from '../services/audit'
import { extractCatalogRows } from '../services/catalog/ai-extract'
import { buildDraft, findIssues } from '../services/catalog/draft'
import { buildCatalogFile } from '../services/catalog/export'
import { applyCatalogImport, parseCatalogFile, planCatalogImport } from '../services/catalog/import'
import { readCatalogSheet } from '../services/catalog/spreadsheet'
import { detectType } from '../services/knowledge/extract'
import { requireAi } from './ai'
import { APP_VERSION } from '../version'
import type { CatalogDraft } from '@shared/contracts/catalog'
import type { CatalogTemplate } from '@shared/contracts/account'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function registerCatalogHandlers(): void {
  registerHandler('catalog:reviewDraft', async ({ draft }) => {
    const issues = findIssues(draft.catalog)
    return {
      issues,
      plan: issues.length > 0 ? null : await planCatalogImport(getDatabase(), draft.catalog)
    }
  })

  registerHandler('catalog:applyDraft', async ({ draft }) => {
    if (findIssues(draft.catalog).length > 0) {
      throw conflict('Corrija os itens destacados antes de importar.')
    }
    const handle = getDatabase()
    const plan = await applyCatalogImport(handle, draft.catalog)
    await recordAudit(handle, {
      entity: 'catalog',
      entityId: null,
      action: 'create',
      summary: `Catálogo importado de "${draft.fileName}": ${plan.instruments.created} instrumento(s) novo(s), ${plan.instruments.updated} atualizado(s), ${plan.rangeSets.created + plan.rangeSets.updated} conjunto(s) de faixas.`
    })
    return plan
  })

  // ─── Modelos ─────────────────────────────────────────────────────────────

  registerHandler('templates:list', async () =>
    (
      await getDatabase().db.select().from(catalogTemplates).orderBy(asc(catalogTemplates.name))
    ).map(toTemplate)
  )

  registerHandler('templates:open', async ({ id }): Promise<CatalogDraft> => {
    const row = await first(
      getDatabase().db.select().from(catalogTemplates).where(eq(catalogTemplates.id, id))
    )
    if (!row) throw notFound('Modelo não encontrado.')
    return {
      fileName: row.name,
      source: 'modelo',
      catalog: parseCatalogFile(row.contentJson),
      notes: []
    }
  })

  registerHandler(
    'admin:publishTemplate',
    async ({ id, name, description, instrumentIds }, caller) => {
      const catalog = await buildCatalogFile(getDatabase(), APP_VERSION, instrumentIds)
      if (catalog.instruments.length === 0) {
        throw conflict('Seu catálogo está vazio. Cadastre os testes antes de publicar.')
      }
      const values = {
        name,
        description,
        contentJson: JSON.stringify(catalog),
        instrumentCount: catalog.instruments.filter((item) => item.parentId === null).length,
        functionCount: catalog.cognitiveFunctions?.length ?? 0,
        updatedAt: new Date().toISOString()
      }
      const db = getDatabase().db
      const [row] =
        id === null
          ? await db
              .insert(catalogTemplates)
              .values({ id: randomUUID(), ...values })
              .returning()
          : await db
              .update(catalogTemplates)
              .set(values)
              .where(eq(catalogTemplates.id, id))
              .returning()
      if (!row) throw notFound('Modelo não encontrado.')
      await logAdminAction(db, caller, `Modelo de catálogo "${name}" publicado.`)
      return toTemplate(row)
    },
    { role: 'admin' }
  )

  registerHandler(
    'admin:deleteTemplate',
    async ({ id }, caller) => {
      const [row] = await getDatabase()
        .db.delete(catalogTemplates)
        .where(eq(catalogTemplates.id, id))
        .returning()
      if (!row) throw notFound('Modelo não encontrado.')
      await logAdminAction(getDatabase().db, caller, `Modelo de catálogo "${row.name}" removido.`)
      return { ok: true as const }
    },
    { role: 'admin' }
  )
}

function toTemplate(row: typeof catalogTemplates.$inferSelect): CatalogTemplate {
  const { id, name, description, instrumentCount, functionCount, updatedAt } = row
  return { id, name, description, instrumentCount, functionCount, updatedAt }
}

/**
 * Arquivo enviado → rascunho. Planilha modelo e JSON do Baremo são lidos direto;
 * o resto vai para a IA da conta.
 */
export async function draftFromUpload(file: { path: string; name: string }): Promise<CatalogDraft> {
  const extension = extname(file.name).toLowerCase()
  if (extension === '.json') {
    return {
      fileName: file.name,
      source: 'arquivo',
      catalog: parseCatalogFile(await readFile(file.path, 'utf8')),
      notes: []
    }
  }
  if (extension === '.xls') throw invalid('Salve a planilha como .xlsx e envie de novo.')

  const isSheet = extension === '.xlsx' || extension === '.csv'
  if (isSheet) {
    const sheet = await readCatalogSheet(file.path, file.name).catch(() => {
      throw invalid('Não foi possível abrir esta planilha. Confira se ela é .xlsx ou .csv.')
    })
    if (sheet) {
      return await inDatabase((handle) =>
        buildDraft(handle, sheet.rows, {
          fileName: file.name,
          source: 'arquivo',
          notes: sheet.notes
        })
      )
    }
  }

  const { apiKey, model } = await requireAi().catch((error: unknown) => {
    if (!isSheet) throw error
    throw conflict(
      'Esta planilha não segue o modelo do Baremo. Baixe a planilha modelo ou configure a IA para ler outros formatos.'
    )
  })
  if (!(await supportsStructuredOutput(model.id))) {
    throw conflict(
      `O modelo ${model.name} não devolve dados estruturados. Escolha outro nas configurações.`
    )
  }
  const bytes = await readFile(file.path)
  const mime = isSheet
    ? extension === '.csv'
      ? 'text/csv'
      : XLSX
    : (
        await detectType(file.name, bytes).catch(() => {
          throw invalid(
            'Use planilha (.xlsx, .csv), PDF, DOCX, TXT ou o JSON exportado pelo Baremo.'
          )
        })
      ).mime
  const content = await readForModel(file.path, mime, bytes.length, model).catch(
    (error: unknown) => {
      throw invalid(error instanceof Error ? error.message : 'Não foi possível ler o arquivo.')
    }
  )

  try {
    const { rows, notes } = await extractCatalogRows(content, async (request) => {
      const { value, tokens } = await generateStructured({ apiKey, model: model.id, ...request })
      await inDatabase((handle) => addTokenUsage(handle, tokens))
      return value
    })
    if (rows.length === 0) throw invalid('Nenhum teste foi encontrado neste arquivo.')
    return await inDatabase((handle) =>
      buildDraft(handle, rows, { fileName: file.name, source: 'ia', notes })
    )
  } catch (error) {
    if (error instanceof Error && error.name === 'HandlerError') throw error
    throw conflict(classifyError(error).message)
  }
}

export async function exportCatalog(): Promise<string> {
  return await inDatabase(async (handle) =>
    JSON.stringify(await buildCatalogFile(handle, APP_VERSION), null, 2)
  )
}
