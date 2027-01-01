/** Atalhos de cadastro: teste completo numa vez só e cópia de um existente. */

import { randomUUID } from 'node:crypto'
import { inArray } from 'drizzle-orm'
import type { BaremoDatabase } from '../../db/gateway'
import { atomic, run } from '../../db/gateway'
import { classificationRanges, instruments } from '../../db/schema'
import { saveRanges } from '../../repositories/classification-ranges'
import {
  createInstrument,
  getInstrument,
  listInstruments,
  writeSecondaryFunctions
} from '../../repositories/trees'
import { conflict } from '../../rpc'
import type {
  ClassificationRangeDraft,
  Instrument,
  InstrumentInput
} from '@shared/contracts/entities'
import { descendantIds } from '@shared/domain/tree'
import type { ScoreType } from '@shared/domain/score-types'

export async function createFullInstrument(
  handle: BaremoDatabase,
  input: {
    input: InstrumentInput
    subtests: readonly string[]
    scoreType: ScoreType | null
    ranges: readonly ClassificationRangeDraft[]
  }
): Promise<Instrument> {
  const names = input.subtests.map((name) => name.toLocaleLowerCase('pt-BR'))
  if (new Set(names).size !== names.length) throw conflict('Há subtestes com nomes repetidos.')

  return await atomic(handle, async () => {
    const parent = await createInstrument(handle, input.input)
    for (const [order, name] of input.subtests.entries()) {
      await createInstrument(handle, {
        ...input.input,
        parentId: parent.id,
        name,
        acronym: null,
        reference: null,
        order
      })
    }
    if (input.scoreType !== null && input.ranges.length > 0) {
      await saveRanges(handle, parent.id, input.scoreType, [...input.ranges])
    }
    return await getInstrument(handle, parent.id)
  })
}

export async function duplicateInstrument(handle: BaremoDatabase, id: string): Promise<Instrument> {
  const all = await listInstruments(handle)
  const source = await getInstrument(handle, id)
  const ids = [id, ...descendantIds(all, id)]
  const newIds = new Map(ids.map((old) => [old, randomUUID()]))
  const siblings = new Set(
    all.filter((node) => node.parentId === source.parentId).map((node) => node.name)
  )
  let name = `${source.name} (cópia)`
  for (let copy = 2; siblings.has(name); copy++) name = `${source.name} (cópia ${copy})`

  return await atomic(handle, async () => {
    const byId = new Map(all.map((node) => [node.id, node]))
    // `descendantIds` desce a árvore, então o pai sempre entra antes do filho.
    for (const old of ids) {
      const { secondaryFunctionIds, ...node } = byId.get(old)!
      await run(
        handle.db.insert(instruments).values({
          ...node,
          id: newIds.get(old)!,
          parentId: old === id ? source.parentId : newIds.get(node.parentId!)!,
          name: old === id ? name : node.name,
          order: old === id ? source.order + 1 : node.order
        })
      )
      await writeSecondaryFunctions(handle, newIds.get(old)!, secondaryFunctionIds)
    }
    const ranges = await handle.db
      .select()
      .from(classificationRanges)
      .where(inArray(classificationRanges.instrumentId, ids))
    if (ranges.length > 0) {
      await run(
        handle.db.insert(classificationRanges).values(
          ranges.map((range) => ({
            ...range,
            id: randomUUID(),
            instrumentId: newIds.get(range.instrumentId)!,
            version: 1
          }))
        )
      )
    }
    return await getInstrument(handle, newIds.get(id)!)
  })
}
