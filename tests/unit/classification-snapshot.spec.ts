/**
 * Snapshot de classificação (spec §4.8, ADR-004).
 *
 * O comportamento que estes testes travam é o mais fácil de quebrar por
 * "melhoria": alguém troca o snapshot por um JOIN vivo com a tabela de faixas,
 * o código fica mais curto, e editar uma tabela de normas passa a reclassificar
 * retroativamente avaliações já emitidas em laudo.
 *
 * Roda contra um banco real, atravessando repositórios e serviços.
 */

import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import type { BaremoDatabase } from '../../server/db/gateway'
import { seedIfEmpty } from '../../server/db/seed'
import { colors } from '../../server/db/schema'
import { createPatient } from '../../server/repositories/patients'
import { createInstrument } from '../../server/repositories/trees'
import { saveRanges, listRanges } from '../../server/repositories/classification-ranges'
import {
  createAssessment,
  listResults,
  previewReprocess,
  reprocessAssessment,
  saveResult
} from '../../server/repositories/assessments'

let handle: TestDatabase
let directory: string
let patientId: string
let assessmentId: string
let instrumentId: string
let colorLowId: string
let colorHighId: string

/** Série inicial: divide o percentil em duas metades. */
async function saveInitialRanges(): Promise<void> {
  await saveRanges(handle, instrumentId, 'percentile', [
    {
      classificationName: 'Inferior',
      minValue: 0,
      maxValue: 50,
      colorId: colorLowId,
      level: 1,
      inverted: false
    },
    {
      classificationName: 'Superior',
      minValue: 50,
      maxValue: 100,
      colorId: colorHighId,
      level: 5,
      inverted: false
    }
  ])
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-snapshot-'))
  handle = await openTestDatabase()
  await seedIfEmpty(handle)

  const palette = await handle.db.select().from(colors)
  colorLowId = palette[0]!.id
  colorHighId = palette[1]!.id

  patientId = (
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

  instrumentId = (
    await createInstrument(handle, {
      parentId: null,
      name: 'Instrumento de Teste',
      acronym: 'IT',
      cognitiveFunctionId: null,
      minAgeYears: null,
      maxAgeYears: null,
      reference: null,
      order: 0
    })
  ).id
  await saveInitialRanges()
})

afterAll(async () => {
  handle.close()
  rmSync(directory, { recursive: true, force: true })
})

async function saveScore(
  value: number,
  scoreType = 'percentile' as const
): Promise<ReturnType<typeof saveResult>> {
  return await saveResult(handle, null, {
    assessmentId,
    instrumentId,
    scoreType,
    value,
    status: 'applied',
    notes: null,
    override: null
  })
}

async function clearResults(): Promise<void> {
  for (const result of await listResults(handle, assessmentId)) {
    await handle.db.execute(sql`delete from assessment_results where id = ${result.id}`)
  }
}

describe('gravação com classificação automática', () => {
  it('resolve a classificação e a cor no momento da gravação', async () => {
    await clearResults()
    const result = await saveScore(30)

    expect(result.classificationName).toBe('Inferior')
    expect(result.colorHex).toBe((await handle.db.select().from(colors))[0]!.hex)
    expect(result.manuallyOverridden).toBe(false)
  })

  it('guarda o rastro da faixa que gerou a classificação', async () => {
    await clearResults()
    const result = await saveScore(80)

    const ranges = await listRanges(handle, instrumentId, 'percentile')
    const expected = ranges.find((range) => range.classificationName === 'Superior')

    expect(result.rangeId).toBe(expected!.id)
    expect(result.rangeVersion).toBe(expected!.version)
  })

  it('grava sem classificação quando nenhuma faixa cobre o valor', async () => {
    await clearResults()
    await saveRanges(handle, instrumentId, 'percentile', [])
    const result = await saveScore(30)

    expect(result.classificationName).toBeNull()
    expect(result.colorHex).toBeNull()

    await saveInitialRanges()
  })

  it('não classifica escore bruto', async () => {
    await clearResults()
    const result = await saveResult(handle, null, {
      assessmentId,
      instrumentId,
      scoreType: 'raw',
      value: 42,
      status: 'applied',
      notes: null,
      override: null
    })

    expect(result.classificationName).toBeNull()
  })

  it('recusa valor fora do domínio do tipo de escore', async () => {
    await clearResults()
    await expect(saveScore(150)).rejects.toThrow(/acima do máximo/i)
  })

  it('não exige valor quando o status não é "aplicado"', async () => {
    await clearResults()
    const result = await saveResult(handle, null, {
      assessmentId,
      instrumentId,
      scoreType: 'percentile',
      value: null,
      status: 'not_applied',
      notes: 'Paciente recusou',
      override: null
    })

    expect(result.value).toBeNull()
    expect(result.classificationName).toBeNull()
  })

  it('recusa duplicata de instrumento + tipo de escore na mesma avaliação', async () => {
    await clearResults()
    await saveScore(30)
    await expect(saveScore(40)).rejects.toThrow(/já existe um resultado/i)
  })
})

describe('imutabilidade do snapshot — ADR-004', () => {
  it('editar as faixas NÃO reclassifica resultados já gravados', async () => {
    await clearResults()
    await saveInitialRanges()
    const before = await saveScore(30)
    expect(before.classificationName).toBe('Inferior')

    // Reescreve a tabela invertendo completamente o significado das faixas.
    await saveRanges(handle, instrumentId, 'percentile', [
      {
        classificationName: 'Rebaixado',
        minValue: 0,
        maxValue: 20,
        colorId: colorLowId,
        level: 2,
        inverted: false
      },
      {
        classificationName: 'Preservado',
        minValue: 20,
        maxValue: 100,
        colorId: colorHighId,
        level: 4,
        inverted: false
      }
    ])

    const after = (await listResults(handle, assessmentId)).find((row) => row.id === before.id)

    // O laudo já emitido continua dizendo o que dizia.
    expect(after!.classificationName).toBe('Inferior')
    // E o nível congela junto: é a perna do snapshot que dá cor ao panorama.
    expect(after!.classificationLevel).toBe(1)
  })

  it('a versão da faixa sobe a cada gravação do conjunto', async () => {
    const first = (await listRanges(handle, instrumentId, 'percentile'))[0]!.version
    await saveInitialRanges()
    const second = (await listRanges(handle, instrumentId, 'percentile'))[0]!.version

    expect(second).toBeGreaterThan(first)
  })
})

describe('sobrescrita manual', () => {
  it('substitui o snapshot e marca a linha', async () => {
    await clearResults()
    const result = await saveResult(handle, null, {
      assessmentId,
      instrumentId,
      scoreType: 'percentile',
      value: 30,
      status: 'applied',
      notes: null,
      override: { classificationName: 'Avaliação clínica', colorHex: '#123456', level: 2 }
    })

    expect(result.classificationName).toBe('Avaliação clínica')
    expect(result.colorHex).toBe('#123456')
    expect(result.manuallyOverridden).toBe(true)
    // Sem faixa de origem: a classificação não veio de uma.
    expect(result.rangeId).toBeNull()
    // Mas o nível vai junto, senão a decisão do profissional sumiria do
    // panorama por função — que é onde ela mais precisa aparecer.
    expect(result.classificationLevel).toBe(2)
  })
})

describe('reprocessamento explícito', () => {
  it('mostra em prévia o que mudaria, sem alterar nada', async () => {
    await clearResults()
    await saveInitialRanges()
    const result = await saveScore(30)

    await saveRanges(handle, instrumentId, 'percentile', [
      {
        classificationName: 'Rebaixado',
        minValue: 0,
        maxValue: 20,
        colorId: colorLowId,
        level: 2,
        inverted: false
      },
      {
        classificationName: 'Preservado',
        minValue: 20,
        maxValue: 100,
        colorId: colorHighId,
        level: 4,
        inverted: false
      }
    ])

    const preview = await previewReprocess(handle, assessmentId)
    expect(preview).toHaveLength(1)
    expect(preview[0]).toMatchObject({
      from: 'Inferior',
      to: 'Preservado',
      fromLevel: 1,
      toLevel: 4
    })

    // A prévia não grava.
    const unchanged = (await listResults(handle, assessmentId)).find((row) => row.id === result.id)
    expect(unchanged!.classificationName).toBe('Inferior')
  })

  it('aplica as faixas atuais quando o usuário confirma', async () => {
    const outcome = await reprocessAssessment(handle, assessmentId)
    expect(outcome.updated).toBe(1)

    const [result] = await listResults(handle, assessmentId)
    expect(result!.classificationName).toBe('Preservado')
  })

  it('preserva os resultados sobrescritos manualmente', async () => {
    await clearResults()
    await saveInitialRanges()

    const manual = await saveResult(handle, null, {
      assessmentId,
      instrumentId,
      scoreType: 'percentile',
      value: 30,
      status: 'applied',
      notes: null,
      override: { classificationName: 'Decisão do profissional', colorHex: '#123456', level: 2 }
    })

    await saveRanges(handle, instrumentId, 'percentile', [
      {
        classificationName: 'Outra coisa',
        minValue: 0,
        maxValue: 100,
        colorId: colorHighId,
        level: 3,
        inverted: false
      }
    ])

    await reprocessAssessment(handle, assessmentId)

    const after = (await listResults(handle, assessmentId)).find((row) => row.id === manual.id)
    expect(after!.classificationName).toBe('Decisão do profissional')
  })

  it('conta os resultados que ficaram sem faixa correspondente', async () => {
    await clearResults()
    await saveInitialRanges()
    await saveScore(30)

    // Cobertura parcial: 30 fica de fora.
    await handle.db.execute(
      sql`delete from classification_ranges where instrument_id = ${instrumentId}`
    )
    await handle.db.execute(sql`
      insert into classification_ranges
        (id, instrument_id, score_type, classification_name, min_value, max_value, color_id, version)
      values (${randomUUID()}, ${instrumentId}, 'percentile', 'Alto', 60, 100, ${colorHighId}, 9)`)

    const outcome = await reprocessAssessment(handle, assessmentId)
    expect(outcome.unresolved).toBe(1)

    const [result] = await listResults(handle, assessmentId)
    expect(result!.classificationName).toBeNull()

    await saveInitialRanges()
  })
})

/**
 * O snapshot de um subteste que HERDA as faixas (§4.6).
 *
 * A pergunta que estes testes respondem é de onde vem o `rangeId` gravado
 * quando o instrumento não cadastrou faixa nenhuma. A resposta é: da faixa do
 * teste pai, que foi quem de fato classificou — e é por isso que `range_id` não
 * tem chave estrangeira nem aponta para o instrumento do resultado.
 */
describe('snapshot com faixas herdadas', () => {
  let subtestId: string

  beforeAll(async () => {
    subtestId = (
      await createInstrument(handle, {
        parentId: instrumentId,
        name: 'Subteste que herda',
        acronym: null,
        cognitiveFunctionId: null,
        minAgeYears: null,
        maxAgeYears: null,
        reference: null,
        order: 0
      })
    ).id
  })

  async function saveSubtestScore(value: number): Promise<ReturnType<typeof saveResult>> {
    return await saveResult(handle, null, {
      assessmentId,
      instrumentId: subtestId,
      scoreType: 'percentile',
      value,
      status: 'applied',
      notes: null,
      override: null
    })
  }

  it('classifica pela faixa do pai e guarda o id dessa faixa', async () => {
    await clearResults()
    await saveInitialRanges()

    const result = await saveSubtestScore(30)
    const parentRanges = await listRanges(handle, instrumentId, 'percentile')

    expect(result.classificationName).toBe('Inferior')
    expect(result.rangeId).toBe(parentRanges.find((range) => range.minValue === 0)!.id)
    expect(await listRanges(handle, subtestId, 'percentile')).toHaveLength(0)
  })

  it('o snapshot do subteste também não muda quando as faixas do pai mudam', async () => {
    await clearResults()
    await saveInitialRanges()
    const result = await saveSubtestScore(30)

    await saveRanges(handle, instrumentId, 'percentile', [
      {
        classificationName: 'Tudo junto',
        minValue: 0,
        maxValue: 100,
        colorId: colorHighId,
        level: 3,
        inverted: false
      }
    ])

    const stored = (await listResults(handle, assessmentId)).find((row) => row.id === result.id)
    expect(stored!.classificationName).toBe('Inferior')

    await saveInitialRanges()
  })
})
