/**
 * Funções cognitivas múltiplas por instrumento (SPEC
 * `docs/specs/funcoes-cognitivas-multiplas.md`).
 *
 * O que fica travado aqui:
 *  - F3: sem principal própria, herda principal E secundárias do ancestral mais
 *    próximo com principal; com principal própria, nada vem do pai;
 *  - F1/F4: sem repetição, e secundária exige principal;
 *  - F2: agrupar resultados usa só a principal — um subteste sem função própria
 *    aparece no grupo do pai, com a etiqueta das secundárias.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import type { BaremoDatabase } from '../../server/db/gateway'
import { seedIfEmpty } from '../../server/db/seed'
import { instrumentSecondaryFunctions } from '../../server/db/schema'
import { createPatient } from '../../server/repositories/patients'
import {
  cognitiveFunctionImpact,
  createCognitiveFunction,
  createInstrument,
  deleteCognitiveFunction,
  getInstrument,
  updateInstrument
} from '../../server/repositories/trees'
import { createAssessment, listResults, saveResult } from '../../server/repositories/assessments'
import { buildResultsOverview } from '../../server/services/results-overview'
import { renderResultsReport } from '../../server/pdf/templates'
import {
  alsoAssessesLabel,
  resolveFunctions,
  validateFunctions
} from '../../shared/domain/instrument-functions'
import type { InstrumentInput } from '../../shared/contracts/entities'

// ─── Domínio puro ────────────────────────────────────────────────────────────

describe('resolveFunctions', () => {
  const tree = [
    { id: 'teste', parentId: null, cognitiveFunctionId: 'inibicao' },
    { id: 'indice', parentId: 'teste', cognitiveFunctionId: null },
    { id: 'subteste', parentId: 'indice', cognitiveFunctionId: null },
    { id: 'proprio', parentId: 'teste', cognitiveFunctionId: 'memoria' },
    { id: 'solto', parentId: null, cognitiveFunctionId: null },
    { id: 'filho-solto', parentId: 'solto', cognitiveFunctionId: null }
  ]
  const links = [
    { instrumentId: 'teste', cognitiveFunctionId: 'fonologia', order: 1 },
    { instrumentId: 'teste', cognitiveFunctionId: 'fluencia', order: 0 }
  ]

  it('função própria: principal e secundárias do próprio nó, na ordem', async () => {
    expect(resolveFunctions('teste', tree, links)).toEqual({
      primaryId: 'inibicao',
      secondaryIds: ['fluencia', 'fonologia'],
      inheritedFrom: null
    })
  })

  it('sem função própria: herda do ancestral mais próximo, várias gerações acima', async () => {
    expect(resolveFunctions('subteste', tree, links)).toEqual({
      primaryId: 'inibicao',
      secondaryIds: ['fluencia', 'fonologia'],
      inheritedFrom: 'teste'
    })
  })

  it('sem nenhuma função na linhagem: tudo vazio', async () => {
    expect(resolveFunctions('filho-solto', tree, links)).toEqual({
      primaryId: null,
      secondaryIds: [],
      inheritedFrom: null
    })
  })

  it('principal própria bloqueia as secundárias do pai', async () => {
    expect(resolveFunctions('proprio', tree, links)).toEqual({
      primaryId: 'memoria',
      secondaryIds: [],
      inheritedFrom: null
    })
  })

  it('instrumento desconhecido não quebra', async () => {
    expect(resolveFunctions('nao-existe', tree, links).primaryId).toBeNull()
  })
})

describe('validateFunctions', () => {
  it('aceita principal sem secundárias e nenhuma das duas', async () => {
    expect(validateFunctions('a', [])).toBeNull()
    expect(validateFunctions(null, [])).toBeNull()
  })

  it('recusa secundária sem principal (F4)', async () => {
    expect(validateFunctions(null, ['b'])).toBe('secondary_without_primary')
  })

  it('recusa secundária repetindo a principal ou outra secundária (F1)', async () => {
    expect(validateFunctions('a', ['a'])).toBe('duplicate')
    expect(validateFunctions('a', ['b', 'b'])).toBe('duplicate')
  })

  it('monta a etiqueta', async () => {
    expect(alsoAssessesLabel([])).toBeNull()
    expect(alsoAssessesLabel([{ name: 'Fluência verbal' }, 'Fonologia'])).toBe(
      'Também avalia: Fluência verbal, Fonologia'
    )
  })
})

// ─── Banco real ──────────────────────────────────────────────────────────────

let handle: TestDatabase
let directory: string
let assessmentId: string
const fn: Record<string, string> = {}
const ids: Record<string, string> = {}

function base(overrides: Partial<InstrumentInput>): InstrumentInput {
  return {
    parentId: null,
    name: 'Instrumento',
    acronym: null,
    cognitiveFunctionId: null,
    minAgeYears: null,
    maxAgeYears: null,
    reference: null,
    order: 0,
    ...overrides
  }
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-functions-'))
  handle = await openTestDatabase()
  await seedIfEmpty(handle)

  for (const name of ['Controle inibitório', 'Fluência verbal', 'Fonologia', 'Velocidade']) {
    fn[name] = (
      await createCognitiveFunction(handle, {
        parentId: null,
        name: `Teste · ${name}`,
        description: null,
        order: 0
      })
    ).id
  }

  ids['fdt'] = (
    await createInstrument(
      handle,
      base({
        name: 'FDT',
        cognitiveFunctionId: fn['Controle inibitório']!,
        secondaryFunctionIds: [fn['Fluência verbal']!, fn['Fonologia']!]
      })
    )
  ).id
  ids['leitura'] = (
    await createInstrument(handle, base({ name: 'Leitura', parentId: ids['fdt']! }))
  ).id
  ids['velocidade'] = (
    await createInstrument(
      handle,
      base({ name: 'Velocidade', parentId: ids['fdt']!, cognitiveFunctionId: fn['Velocidade']! })
    )
  ).id

  const patientId = (
    await createPatient(handle, {
      fullName: 'Paciente de Teste',
      birthDate: '1990-01-01',
      sex: 'unspecified',
      education: null,
      handedness: 'unspecified',
      guardian: null,
      contact: null,
      notes: null
    })
  ).id
  assessmentId = (
    await createAssessment(handle, {
      patientId,
      date: '2026-01-15',
      referralReason: null,
      complaint: null,
      notes: null
    })
  ).id

  for (const key of ['leitura', 'velocidade']) {
    await saveResult(handle, null, {
      assessmentId,
      instrumentId: ids[key]!,
      scoreType: 'percentile',
      value: 40,
      status: 'applied',
      notes: null,
      override: null
    })
  }
})

afterAll(async () => {
  handle.close()
  rmSync(directory, { recursive: true, force: true })
})

describe('repositório de instrumentos', () => {
  it('grava as secundárias na ordem escolhida', async () => {
    expect((await getInstrument(handle, ids['fdt']!)).secondaryFunctionIds).toEqual([
      fn['Fluência verbal'],
      fn['Fonologia']
    ])
  })

  it('atualizar sem o campo mantém as secundárias', async () => {
    const current = await getInstrument(handle, ids['fdt']!)
    await updateInstrument(
      handle,
      ids['fdt']!,
      base({ name: 'FDT', cognitiveFunctionId: current.cognitiveFunctionId })
    )
    expect((await getInstrument(handle, ids['fdt']!)).secondaryFunctionIds).toHaveLength(2)
  })

  it('recusa secundária repetindo a principal e secundária sem principal', async () => {
    await expect(
      (async () =>
        await createInstrument(
          handle,
          base({
            cognitiveFunctionId: fn['Fonologia']!,
            secondaryFunctionIds: [fn['Fonologia']!]
          })
        ))()
    ).rejects.toThrow(/não pode repetir/)
    await expect(
      (async () =>
        await createInstrument(handle, base({ secondaryFunctionIds: [fn['Fonologia']!] })))()
    ).rejects.toThrow(/função principal/)
  })

  it('tirar a principal sem informar as secundárias derruba as secundárias (F4)', async () => {
    const id = (
      await createInstrument(
        handle,
        base({
          name: 'Temporário',
          cognitiveFunctionId: fn['Velocidade']!,
          secondaryFunctionIds: [fn['Fonologia']!]
        })
      )
    ).id
    await updateInstrument(handle, id, base({ name: 'Temporário' }))
    expect((await getInstrument(handle, id)).secondaryFunctionIds).toEqual([])
  })
})

describe('resultados usam a principal efetiva', () => {
  it('subteste sem função cai no grupo do pai, com as secundárias do pai', async () => {
    const rows = await listResults(handle, assessmentId)
    const leitura = rows.find((row) => row.instrumentId === ids['leitura'])!
    expect(leitura.cognitiveFunctionId).toBe(fn['Controle inibitório'])
    expect(leitura.functionInherited).toBe(true)
    expect(leitura.secondaryFunctions.map((item) => item.id)).toEqual([
      fn['Fluência verbal'],
      fn['Fonologia']
    ])

    const velocidade = rows.find((row) => row.instrumentId === ids['velocidade'])!
    expect(velocidade.cognitiveFunctionId).toBe(fn['Velocidade'])
    expect(velocidade.functionInherited).toBe(false)
    expect(velocidade.secondaryFunctions).toEqual([])
  })

  it('a visão geral agrupa pela principal herdada, não pelas secundárias', async () => {
    const overview = await buildResultsOverview(handle, assessmentId, [])
    const inhibition = overview.functions.find((item) => item.id === fn['Controle inibitório'])
    expect(inhibition?.points.map((point) => point.instrumentId)).toEqual([ids['leitura']])
    expect(overview.functions.find((item) => item.id === null)).toBeUndefined()
    // As secundárias NÃO ganham grupo próprio (F2).
    expect(overview.functions.find((item) => item.id === fn['Fluência verbal'])).toBeUndefined()
    expect(inhibition?.points[0]?.secondaryFunctions.map((item) => item.name)).toEqual([
      'Teste · Fluência verbal',
      'Teste · Fonologia'
    ])
  })

  it('o PDF de resultados mostra a etiqueta abaixo do instrumento', async () => {
    const overview = await buildResultsOverview(handle, assessmentId, [])
    const html = renderResultsReport(overview, {
      radar: null,
      functionRadars: {},
      comparison: {},
      evolution: {}
    })
    expect(html).toContain('class="also-assesses"')
    expect(html).toContain('Também avalia: Teste · Fluência verbal, Teste · Fonologia')
  })
})

describe('exclusão de função cognitiva', () => {
  it('o impacto conta os vínculos secundários, e a exclusão os remove', async () => {
    const impact = await cognitiveFunctionImpact(handle, fn['Fonologia']!)
    expect(impact.counts).toContainEqual({
      entity: 'Instrumentos que perderão a função secundária',
      count: 1
    })

    await deleteCognitiveFunction(handle, fn['Fonologia']!)
    expect((await getInstrument(handle, ids['fdt']!)).secondaryFunctionIds).toEqual([
      fn['Fluência verbal']
    ])
    expect(await handle.db.select().from(instrumentSecondaryFunctions)).toHaveLength(1)
  })
})
