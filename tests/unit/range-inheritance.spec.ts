/**
 * Herança das faixas de classificação (spec §4.6).
 *
 * Dois blocos: a resolução pura, que é onde mora a regra, e o comportamento de
 * ponta a ponta contra um banco real — porque a parte fácil de quebrar não é a
 * regra, é esquecer de aplicá-la em um dos caminhos que classificam um
 * resultado.
 */

import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import type { BaremoDatabase } from '../../server/db/gateway'
import { seedIfEmpty } from '../../server/db/seed'
import { colors } from '../../server/db/schema'
import { createInstrument, getInstrument, listInstruments } from '../../server/repositories/trees'
import {
  describeRangeOrigin,
  detachRanges,
  listRanges,
  listResolvedRanges,
  listResolvedRangesForInstruments,
  listResolvedScoreTypes,
  rangeOwnerOf,
  reattachRanges,
  saveRanges
} from '../../server/repositories/classification-ranges'
import {
  loadRanges,
  loadRangesForInstruments,
  rangeKey
} from '../../server/services/classification'
import {
  indexRangeOwnerNodes,
  resolveRangeOwner,
  resolveRangeOwners
} from '../../shared/domain/inheritance'
import type { RangeOwnerNode } from '../../shared/domain/inheritance'
import type { ClassificationRangeDraft } from '../../shared/contracts/entities'

// ─── Resolução pura ──────────────────────────────────────────────────────────

function nodes(...entries: RangeOwnerNode[]): Map<string, RangeOwnerNode> {
  return indexRangeOwnerNodes(entries)
}

describe('resolveRangeOwner', () => {
  it('um instrumento que não herda é dono das próprias faixas', async () => {
    const tree = nodes({ id: 'raiz', parentId: null, inheritsRanges: false })
    expect(resolveRangeOwner(tree, 'raiz')).toBe('raiz')
  })

  it('o filho que herda resolve para o pai', async () => {
    const tree = nodes(
      { id: 'raiz', parentId: null, inheritsRanges: false },
      { id: 'filho', parentId: 'raiz', inheritsRanges: true }
    )
    expect(resolveRangeOwner(tree, 'filho')).toBe('raiz')
  })

  it('o neto sobe até o avô quando o pai também herda', async () => {
    const tree = nodes(
      { id: 'raiz', parentId: null, inheritsRanges: false },
      { id: 'filho', parentId: 'raiz', inheritsRanges: true },
      { id: 'neto', parentId: 'filho', inheritsRanges: true }
    )
    expect(resolveRangeOwner(tree, 'neto')).toBe('raiz')
  })

  it('um índice composto personalizado passa a valer para o que está abaixo dele', async () => {
    const tree = nodes(
      { id: 'raiz', parentId: null, inheritsRanges: false },
      { id: 'indice', parentId: 'raiz', inheritsRanges: false },
      { id: 'subteste', parentId: 'indice', inheritsRanges: true }
    )
    expect(resolveRangeOwner(tree, 'subteste')).toBe('indice')
  })

  /**
   * É o estado "não classifico, mesmo o pai classificando". Sem ele, apagar as
   * faixas de um subteste o devolveria à herança sem ninguém ter pedido.
   */
  it('quem não herda corta a cadeia mesmo sem ter faixas', async () => {
    const tree = nodes(
      { id: 'raiz', parentId: null, inheritsRanges: false },
      { id: 'mudo', parentId: 'raiz', inheritsRanges: false },
      { id: 'neto', parentId: 'mudo', inheritsRanges: true }
    )
    expect(resolveRangeOwner(tree, 'neto')).toBe('mudo')
  })

  it('uma raiz marcada como herdeira resolve para si mesma: não há de quem herdar', async () => {
    const tree = nodes({ id: 'raiz', parentId: null, inheritsRanges: true })
    expect(resolveRangeOwner(tree, 'raiz')).toBe('raiz')
  })

  it('para no último ancestral existente quando o pai declarado sumiu', async () => {
    const tree = nodes({ id: 'orfao', parentId: 'fantasma', inheritsRanges: true })
    expect(resolveRangeOwner(tree, 'orfao')).toBe('orfao')
  })

  it('não trava diante de um ciclo gravado à mão no banco', async () => {
    const tree = nodes(
      { id: 'a', parentId: 'b', inheritsRanges: true },
      { id: 'b', parentId: 'a', inheritsRanges: true }
    )
    expect(['a', 'b']).toContain(resolveRangeOwner(tree, 'a'))
  })

  it('resolve vários de uma vez', async () => {
    const tree = nodes(
      { id: 'raiz', parentId: null, inheritsRanges: false },
      { id: 'filho', parentId: 'raiz', inheritsRanges: true },
      { id: 'proprio', parentId: 'raiz', inheritsRanges: false }
    )
    expect([...resolveRangeOwners(tree, ['filho', 'proprio'])]).toEqual([
      ['filho', 'raiz'],
      ['proprio', 'proprio']
    ])
  })
})

// ─── Ponta a ponta ───────────────────────────────────────────────────────────

let handle: TestDatabase
let directory: string
let colorLowId: string
let colorHighId: string
let rootId: string
let childId: string
let grandChildId: string

async function instrument(name: string, parentId: string | null): Promise<string> {
  return (
    await createInstrument(handle, {
      parentId,
      name,
      acronym: null,
      cognitiveFunctionId: null,
      minAgeYears: null,
      maxAgeYears: null,
      reference: null,
      order: 0
    })
  ).id
}

function halves(boundary: number): ClassificationRangeDraft[] {
  return [
    {
      classificationName: 'Inferior',
      minValue: 0,
      maxValue: boundary,
      colorId: colorLowId,
      level: 1,
      inverted: false
    },
    {
      classificationName: 'Superior',
      minValue: boundary,
      maxValue: 100,
      colorId: colorHighId,
      level: 5,
      inverted: false
    }
  ]
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-heranca-'))
  handle = await openTestDatabase()
  await seedIfEmpty(handle)

  const palette = await handle.db.select().from(colors)
  colorLowId = palette[0]!.id
  colorHighId = palette[1]!.id
})

afterAll(async () => {
  handle.close()
  rmSync(directory, { recursive: true, force: true })
})

/** Cada teste parte de uma árvore limpa: pai → filho → neto, faixas só no pai. */
async function buildTree(): Promise<void> {
  rootId = await instrument('Teste', null)
  childId = await instrument('Subteste', rootId)
  grandChildId = await instrument('Sub-subteste', childId)
  await saveRanges(handle, rootId, 'percentile', halves(50))
}

afterEach(async () => {
  await handle.db.execute(sql`delete from classification_ranges`)
  await handle.db.execute(sql`delete from instruments`)
})

describe('herança no banco', () => {
  it('o subteste nasce herdando: nada a cadastrar', async () => {
    await buildTree()

    const origin = await describeRangeOrigin(handle, childId)
    expect(origin.inherited).toBe(true)
    expect(origin.ownerId).toBe(rootId)
    expect(origin.ownerName).toBe('Teste')
    expect(origin.canInherit).toBe(true)

    expect(await listRanges(handle, childId, 'percentile')).toHaveLength(0)
    expect((await listResolvedRanges(handle, childId, 'percentile')).ranges).toHaveLength(2)
    expect(await listResolvedScoreTypes(handle, childId)).toEqual(['percentile'])
  })

  it('um subteste criado DEPOIS das faixas do pai já classifica', async () => {
    await buildTree()
    const novo = await instrument('Subteste novo', rootId)

    expect(await loadRanges(handle, novo, 'percentile')).toHaveLength(2)
  })

  it('editar o pai muda o que o filho e o neto enxergam', async () => {
    await buildTree()
    await saveRanges(handle, rootId, 'percentile', halves(70))

    for (const id of [childId, grandChildId]) {
      expect((await loadRanges(handle, id, 'percentile')).map((range) => range.maxValue)).toEqual([
        70, 100
      ])
    }
  })

  it('a raiz é dona de si mesma e não pode voltar a herdar', async () => {
    await buildTree()

    expect(await rangeOwnerOf(handle, rootId)).toBe(rootId)
    expect((await describeRangeOrigin(handle, rootId)).canInherit).toBe(false)
    await expect((async () => await reattachRanges(handle, rootId))()).rejects.toThrow(
      /raiz de um teste/
    )
  })

  it('personalizar copia as faixas e isola o subteste dos irmãos', async () => {
    await buildTree()
    const irmao = await instrument('Irmão', rootId)

    await detachRanges(handle, childId)
    expect((await describeRangeOrigin(handle, childId)).inherited).toBe(false)
    expect(await listRanges(handle, childId, 'percentile')).toHaveLength(2)

    await saveRanges(handle, childId, 'percentile', halves(30))

    expect((await loadRanges(handle, childId, 'percentile'))[0]!.maxValue).toBe(30)
    expect((await loadRanges(handle, rootId, 'percentile'))[0]!.maxValue).toBe(50)
    expect((await loadRanges(handle, irmao, 'percentile'))[0]!.maxValue).toBe(50)
  })

  /**
   * A herança é tudo-ou-nada: personalizar olhando o percentil não pode
   * derrubar silenciosamente o escore-z que o instrumento tinha um instante
   * antes.
   */
  it('personalizar traz TODOS os tipos de escore do dono, não só o que está na tela', async () => {
    await buildTree()
    await saveRanges(handle, rootId, 'zScore', [
      {
        classificationName: 'Único',
        minValue: -5,
        maxValue: 5,
        colorId: colorLowId,
        level: 3,
        inverted: false
      }
    ])

    await detachRanges(handle, childId)

    expect((await listResolvedScoreTypes(handle, childId)).sort()).toEqual(['percentile', 'zScore'])
    expect(await listRanges(handle, childId, 'zScore')).toHaveLength(1)
  })

  it('a cópia personalizada nasce na versão 1: o histórico dela começa agora', async () => {
    await buildTree()
    await saveRanges(handle, rootId, 'percentile', halves(60))
    expect((await listRanges(handle, rootId, 'percentile'))[0]!.version).toBe(2)

    await detachRanges(handle, childId)
    expect((await listRanges(handle, childId, 'percentile'))[0]!.version).toBe(1)
  })

  it('personalizar um índice no meio da árvore vale para o que está abaixo', async () => {
    await buildTree()
    await detachRanges(handle, childId)
    await saveRanges(handle, childId, 'percentile', halves(30))

    expect(await rangeOwnerOf(handle, grandChildId)).toBe(childId)
    expect((await loadRanges(handle, grandChildId, 'percentile'))[0]!.maxValue).toBe(30)
  })

  it('voltar a herdar descarta as faixas próprias e reacompanha o pai', async () => {
    await buildTree()
    await detachRanges(handle, childId)
    await saveRanges(handle, childId, 'percentile', halves(30))

    const origin = await reattachRanges(handle, childId)

    expect(origin.inherited).toBe(true)
    expect(origin.ownerId).toBe(rootId)
    expect(await listRanges(handle, childId, 'percentile')).toHaveLength(0)
    expect((await loadRanges(handle, childId, 'percentile'))[0]!.maxValue).toBe(50)
  })

  /**
   * Salvar é reivindicar a posse. Um conjunto vazio de um instrumento PRÓPRIO é
   * "não classifico" — se religasse a herança, não haveria como dizer isso.
   */
  it('salvar um conjunto vazio não devolve o subteste à herança', async () => {
    await buildTree()
    await detachRanges(handle, childId)
    await saveRanges(handle, childId, 'percentile', [])

    expect((await getInstrument(handle, childId)).inheritsRanges).toBe(false)
    expect(await loadRanges(handle, childId, 'percentile')).toHaveLength(0)
  })

  it('gravar faixas em quem herdava já o torna dono, sem passar por personalizar', async () => {
    await buildTree()
    await saveRanges(handle, childId, 'percentile', halves(30))

    expect((await getInstrument(handle, childId)).inheritsRanges).toBe(false)
    expect((await loadRanges(handle, rootId, 'percentile'))[0]!.maxValue).toBe(50)
  })

  it('o lote devolve as faixas chaveadas pelo instrumento pedido, não pelo dono', async () => {
    await buildTree()

    const byKey = await loadRangesForInstruments(handle, [rootId, childId, grandChildId])
    for (const id of [rootId, childId, grandChildId]) {
      expect(byKey.get(rangeKey(id, 'percentile'))).toHaveLength(2)
    }

    const listed = await listResolvedRangesForInstruments(handle, [childId])
    expect(listed).toHaveLength(2)
    expect(listed[0]!.instrumentId).toBe(childId)
    expect(listed[0]!.ownerInstrumentId).toBe(rootId)
  })

  it('mover o subteste para outro pai troca as faixas herdadas', async () => {
    await buildTree()
    const outroTeste = await instrument('Outro teste', null)
    await saveRanges(handle, outroTeste, 'percentile', halves(90))

    await handle.db.execute(
      sql`update instruments set parent_id = ${outroTeste} where id = ${childId}`
    )

    expect(await rangeOwnerOf(handle, childId)).toBe(outroTeste)
    expect((await loadRanges(handle, childId, 'percentile'))[0]!.maxValue).toBe(90)
  })

  it('a árvore continua sendo a mesma tabela: herdar não cria instrumento nenhum', async () => {
    await buildTree()
    await detachRanges(handle, childId)

    expect(await listInstruments(handle)).toHaveLength(3)
  })
})
