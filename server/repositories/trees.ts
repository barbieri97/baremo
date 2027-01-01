/**
 * Funções cognitivas (§4.3) e instrumentos (§4.4).
 *
 * As duas árvores compartilham forma e regras — profundidade ilimitada,
 * ordenação por nível, validação contra ciclos ao reparentar — então
 * compartilham também a implementação. O que difere é o modal de impacto e a
 * política de exclusão, que estão separados por entidade no fim do arquivo.
 */

import { transaction, run, first } from '../db/gateway'
import { randomUUID } from 'node:crypto'
import { asc, eq, inArray, sql } from 'drizzle-orm'
import { rows } from '../db/gateway'
import type { BaremoDatabase } from '../db/gateway'
import {
  assessmentResults,
  classificationRanges,
  cognitiveFunctions,
  instrumentSecondaryFunctions,
  instruments
} from '../db/schema'
import type {
  CognitiveFunction,
  CognitiveFunctionInput,
  Instrument,
  InstrumentInput
} from '@shared/contracts/entities'
import { conflict, notFound } from '../rpc'
import {
  REPARENT_ERROR_MESSAGES,
  descendantIds,
  placeAmongSiblings,
  validateReparent
} from '@shared/domain/tree'
import {
  FUNCTION_VALIDATION_MESSAGES,
  indexSecondaryLinks,
  validateFunctions
} from '@shared/domain/instrument-functions'
import { countWhere } from './helpers'
import type { Impact } from './helpers'

// ─── Funções cognitivas ──────────────────────────────────────────────────────

export async function listCognitiveFunctions(handle: BaremoDatabase): Promise<CognitiveFunction[]> {
  return (await handle.db
    .select()
    .from(cognitiveFunctions)
    .orderBy(asc(cognitiveFunctions.order), asc(cognitiveFunctions.name))) as CognitiveFunction[]
}

export async function createCognitiveFunction(
  handle: BaremoDatabase,
  input: CognitiveFunctionInput
): Promise<CognitiveFunction> {
  await assertParentExists(handle, cognitiveFunctions, input.parentId)

  const id = randomUUID()
  await run(
    handle.db.insert(cognitiveFunctions).values({
      id,
      ...input,
      order: input.order || (await nextOrder(handle, 'cognitive_functions', input.parentId))
    })
  )

  return await getCognitiveFunction(handle, id)
}

export async function getCognitiveFunction(
  handle: BaremoDatabase,
  id: string
): Promise<CognitiveFunction> {
  const row = await first(
    handle.db.select().from(cognitiveFunctions).where(eq(cognitiveFunctions.id, id))
  )
  if (!row) throw notFound('Função cognitiva não encontrada.')
  return row as CognitiveFunction
}

export async function updateCognitiveFunction(
  handle: BaremoDatabase,
  id: string,
  input: CognitiveFunctionInput
): Promise<CognitiveFunction> {
  assertReparentAllowed(handle, await listCognitiveFunctions(handle), id, input.parentId)

  const result = await run(
    handle.db.update(cognitiveFunctions).set(input).where(eq(cognitiveFunctions.id, id))
  )
  if (result.changes === 0) throw notFound('Função cognitiva não encontrada.')

  return await getCognitiveFunction(handle, id)
}

/** `order` é a posição entre os irmãos; os outros são renumerados em volta. */
export async function moveCognitiveFunction(
  handle: BaremoDatabase,
  id: string,
  parentId: string | null,
  order: number
): Promise<void> {
  const nodes = await listCognitiveFunctions(handle)
  assertReparentAllowed(handle, nodes, id, parentId)
  for (const change of placeAmongSiblings(nodes, id, parentId, order)) {
    await run(
      handle.db
        .update(cognitiveFunctions)
        .set({ parentId, order: change.order })
        .where(eq(cognitiveFunctions.id, change.id))
    )
  }
}

/**
 * §6.3 — "A exclusão desta Função Cognitiva removerá o vínculo com N subtestes."
 * O vínculo cai (SET NULL na FK), os instrumentos permanecem.
 */
export async function cognitiveFunctionImpact(handle: BaremoDatabase, id: string): Promise<Impact> {
  const node = await getCognitiveFunction(handle, id)
  const subtree = [id, ...descendantIds(await listCognitiveFunctions(handle), id)]

  const linkedInstruments = await subtree.reduce(
    async (total, functionId) =>
      (await total) +
      (await countWhere(handle, instruments, eq(instruments.cognitiveFunctionId, functionId))),
    Promise.resolve(0)
  )
  const secondaryLinks = await subtree.reduce(
    async (total, functionId) =>
      (await total) +
      (await countWhere(
        handle,
        instrumentSecondaryFunctions,
        eq(instrumentSecondaryFunctions.cognitiveFunctionId, functionId)
      )),
    Promise.resolve(0)
  )

  return {
    label: node.name,
    counts: [
      { entity: 'Subfunções que serão excluídas junto', count: subtree.length - 1 },
      { entity: 'Instrumentos que perderão o vínculo', count: linkedInstruments },
      // Só aparece quando há o que contar: a maioria das funções não é secundária
      // de nada, e uma linha "0" a mais só alonga o aviso.
      ...(secondaryLinks > 0
        ? [{ entity: 'Instrumentos que perderão a função secundária', count: secondaryLinks }]
        : [])
    ]
  }
}

export async function deleteCognitiveFunction(handle: BaremoDatabase, id: string): Promise<void> {
  await getCognitiveFunction(handle, id)
  // A cascata da FK remove as subfunções e os vínculos secundários; o vínculo
  // principal dos instrumentos vira NULL.
  await run(handle.db.delete(cognitiveFunctions).where(eq(cognitiveFunctions.id, id)))
}

// ─── Instrumentos ────────────────────────────────────────────────────────────

export async function listInstruments(handle: BaremoDatabase): Promise<Instrument[]> {
  const rows = await handle.db
    .select()
    .from(instruments)
    .orderBy(asc(instruments.order), asc(instruments.name))
  const secondary = indexSecondaryLinks(await listSecondaryFunctionLinks(handle))
  return rows.map((row) => ({ ...row, secondaryFunctionIds: secondary.get(row.id) ?? [] }))
}

export async function getInstrument(handle: BaremoDatabase, id: string): Promise<Instrument> {
  const row = await first(handle.db.select().from(instruments).where(eq(instruments.id, id)))
  if (!row) throw notFound('Instrumento não encontrado.')
  const secondary = indexSecondaryLinks(await listSecondaryFunctionLinks(handle, [id]))
  return { ...row, secondaryFunctionIds: secondary.get(id) ?? [] }
}

/** Vínculos secundários crus — de todos os instrumentos ou só dos pedidos. */
export async function listSecondaryFunctionLinks(
  handle: BaremoDatabase,
  instrumentIds?: readonly string[]
): Promise<{ instrumentId: string; cognitiveFunctionId: string; order: number }[]> {
  const query = handle.db.select().from(instrumentSecondaryFunctions)
  if (instrumentIds === undefined) return await query
  if (instrumentIds.length === 0) return []
  return await query.where(inArray(instrumentSecondaryFunctions.instrumentId, [...instrumentIds]))
}

export async function createInstrument(
  handle: BaremoDatabase,
  input: InstrumentInput
): Promise<Instrument> {
  await assertParentExists(handle, instruments, input.parentId)
  const { secondaryFunctionIds, ...columns } = input
  const secondary = secondaryFunctionIds ?? []
  await assertFunctionsValid(handle, columns.cognitiveFunctionId, secondary)

  const id = randomUUID()
  await transaction(handle, async () => {
    await run(
      handle.db.insert(instruments).values({
        id,
        ...columns,
        order: columns.order || (await nextOrder(handle, 'instruments', columns.parentId))
      })
    )
    await writeSecondaryFunctions(handle, id, secondary)
  })()

  return await getInstrument(handle, id)
}

/**
 * Atualiza os dados do instrumento e, quando `secondaryFunctionIds` vier, as
 * secundárias — na mesma transação. Sem o campo, as secundárias ficam como
 * estão, a menos que a principal tenha sido removida (F4): aí elas caem junto.
 */
export async function updateInstrument(
  handle: BaremoDatabase,
  id: string,
  input: InstrumentInput
): Promise<Instrument> {
  assertReparentAllowed(handle, await listInstruments(handle), id, input.parentId)
  const { secondaryFunctionIds, ...columns } = input

  const secondary =
    secondaryFunctionIds ??
    (columns.cognitiveFunctionId === null
      ? []
      : (indexSecondaryLinks(await listSecondaryFunctionLinks(handle, [id])).get(id) ?? []))
  await assertFunctionsValid(handle, columns.cognitiveFunctionId, secondary)

  await transaction(handle, async () => {
    const result = await run(
      handle.db.update(instruments).set(columns).where(eq(instruments.id, id))
    )
    if (result.changes === 0) throw notFound('Instrumento não encontrado.')
    await writeSecondaryFunctions(handle, id, secondary)
  })()

  return await getInstrument(handle, id)
}

/** Substitui as secundárias de um instrumento. Quem chama valida F1/F4. */
export async function writeSecondaryFunctions(
  handle: BaremoDatabase,
  instrumentId: string,
  functionIds: readonly string[]
): Promise<void> {
  await run(
    handle.db
      .delete(instrumentSecondaryFunctions)
      .where(eq(instrumentSecondaryFunctions.instrumentId, instrumentId))
  )
  if (functionIds.length === 0) return
  await run(
    handle.db.insert(instrumentSecondaryFunctions).values(
      functionIds.map((cognitiveFunctionId, order) => ({
        instrumentId,
        cognitiveFunctionId,
        order
      }))
    )
  )
}

/** F1 (sem repetição), F4 (secundária exige principal) e existência das funções. */
async function assertFunctionsValid(
  handle: BaremoDatabase,
  primaryId: string | null,
  secondaryIds: readonly string[]
): Promise<void> {
  const error = validateFunctions(primaryId, secondaryIds)
  if (error !== null) throw conflict(FUNCTION_VALIDATION_MESSAGES[error])

  for (const functionId of primaryId === null ? secondaryIds : [primaryId, ...secondaryIds]) {
    if (
      (await countWhere(handle, cognitiveFunctions, eq(cognitiveFunctions.id, functionId))) === 0
    ) {
      throw notFound('Função cognitiva não encontrada.')
    }
  }
}

export async function moveInstrument(
  handle: BaremoDatabase,
  id: string,
  parentId: string | null,
  order: number
): Promise<void> {
  const nodes = await listInstruments(handle)
  assertReparentAllowed(handle, nodes, id, parentId)
  for (const change of placeAmongSiblings(nodes, id, parentId, order)) {
    await run(
      handle.db
        .update(instruments)
        .set({ parentId, order: change.order })
        .where(eq(instruments.id, change.id))
    )
  }
}

export async function instrumentImpact(handle: BaremoDatabase, id: string): Promise<Impact> {
  const node = await getInstrument(handle, id)
  const subtree = [id, ...descendantIds(await listInstruments(handle), id)]

  const totals = await subtree.reduce(
    async (acc, instrumentId) => ({
      results:
        (await acc).results +
        (await countWhere(
          handle,
          assessmentResults,
          eq(assessmentResults.instrumentId, instrumentId)
        )),
      ranges:
        (await acc).ranges +
        (await countWhere(
          handle,
          classificationRanges,
          eq(classificationRanges.instrumentId, instrumentId)
        ))
    }),
    Promise.resolve({ results: 0, ranges: 0 })
  )

  return {
    label: node.name,
    counts: [
      { entity: 'Subtestes que serão excluídos junto', count: subtree.length - 1 },
      { entity: 'Faixas de classificação que serão excluídas', count: totals.ranges },
      { entity: 'Resultados já registrados que impedem a exclusão', count: totals.results }
    ]
  }
}

/**
 * Excluir um instrumento apaga suas faixas, mas NUNCA resultados já lançados:
 * isso destruiria dado clínico de uma avaliação possivelmente já emitida em
 * laudo. Com resultados vinculados, a exclusão é recusada com a contagem.
 */
export async function deleteInstrument(handle: BaremoDatabase, id: string): Promise<void> {
  await getInstrument(handle, id)
  const subtree = [id, ...descendantIds(await listInstruments(handle), id)]

  const results = await subtree.reduce(
    async (total, instrumentId) =>
      (await total) +
      (await countWhere(
        handle,
        assessmentResults,
        eq(assessmentResults.instrumentId, instrumentId)
      )),
    Promise.resolve(0)
  )

  if (results > 0) {
    throw conflict(
      `Este instrumento (ou um de seus subtestes) tem ${results} resultado(s) lançado(s) em avaliações. ` +
        'Remova esses resultados antes de excluir o instrumento.'
    )
  }

  await run(handle.db.delete(instruments).where(eq(instruments.id, id)))
}

// ─── Regras compartilhadas ───────────────────────────────────────────────────

async function assertParentExists(
  handle: BaremoDatabase,
  table: typeof cognitiveFunctions | typeof instruments,
  parentId: string | null
): Promise<void> {
  if (parentId === null) return
  const exists = await countWhere(handle, table, eq(table.id, parentId))
  if (exists === 0) throw notFound('O item pai informado não existe.')
}

function assertReparentAllowed(
  handle: BaremoDatabase,
  nodes: readonly { id: string; parentId: string | null; order: number }[],
  id: string,
  parentId: string | null
): void {
  const error = validateReparent(nodes, id, parentId)
  if (error !== null) throw conflict(REPARENT_ERROR_MESSAGES[error])
}

/** Coloca o novo nó no fim da lista de irmãos. */
async function nextOrder(
  handle: BaremoDatabase,
  table: 'cognitive_functions' | 'instruments',
  parentId: string | null
): Promise<number> {
  const found = await rows<{ next: number }>(
    handle,
    sql`SELECT coalesce(max("order"), -1) + 1 AS next
          FROM ${sql.identifier(table)}
         WHERE parent_id IS NOT DISTINCT FROM ${parentId}`
  )
  return found[0]?.next ?? 0
}
