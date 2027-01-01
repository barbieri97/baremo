/**
 * `registrar_resultados` — pré-visualização e gravação dos escores propostos pelo
 * assistente (spec §10.6).
 *
 * O que importa aqui: a proposta passa pelas mesmas validações do formulário,
 * só grava o que o profissional marcou, nunca sobrescreve sem escolha explícita
 * e jamais alcança uma avaliação de outro paciente.
 */

import { run, first } from '../../server/db/gateway'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import type { BaremoDatabase } from '../../server/db/gateway'
import {
  assessmentResults,
  assessments,
  attachments,
  classificationRanges,
  cognitiveFunctions,
  colors,
  instruments,
  patients
} from '../../server/db/schema'
import { applyResultImport, previewResultImport } from '../../server/services/ai-result-import'
import { listResults } from '../../server/repositories/assessments'

let handle: TestDatabase
let directory: string

const COLOR_ID = randomUUID()
const FUNCTION_ID = randomUUID()
const DIGITS = randomUUID()
const CODING = randomUUID()
const PATIENT_A = randomUUID()
const PATIENT_B = randomUUID()
const ATTACHMENT_A = randomUUID()
const ATTACHMENT_B = randomUUID()

/** Avaliação vazia do paciente A, recriada a cada teste. */
let assessmentA: string
let assessmentB: string

async function insertPatient(id: string, fullName: string): Promise<void> {
  await run(
    handle.db.insert(patients).values({
      id,
      fullName,
      birthDate: '1990-01-01',
      sex: 'unspecified',
      education: null,
      handedness: 'right',
      guardian: null,
      contact: null,
      notes: null,
      createdAt: new Date().toISOString(),
      archivedAt: null
    })
  )
}

async function insertAssessment(patientId: string, date: string): Promise<string> {
  const id = randomUUID()
  await run(
    handle.db.insert(assessments).values({
      id,
      patientId,
      date,
      referralReason: null,
      complaint: null,
      notes: null,
      createdAt: new Date().toISOString(),
      archivedAt: null
    })
  )
  return id
}

async function insertAttachment(id: string, patientId: string, name: string): Promise<void> {
  await run(
    handle.db.insert(attachments).values({
      id,
      patientId,
      assessmentId: null,
      originalName: name,
      sha256: 'a'.repeat(64),
      extension: 'pdf',
      detectedMime: 'application/pdf',
      sizeBytes: 1024,
      description: null,
      tags: '[]',
      createdAt: new Date().toISOString(),
      archivedAt: null
    })
  )
}

async function insertRange(
  instrumentId: string,
  name: string,
  min: number,
  max: number
): Promise<void> {
  await run(
    handle.db.insert(classificationRanges).values({
      id: randomUUID(),
      instrumentId,
      scoreType: 'scaledScore',
      classificationName: name,
      minValue: min,
      maxValue: max,
      colorId: COLOR_ID,
      version: 1
    })
  )
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-ai-import-'))
  handle = await openTestDatabase()

  await run(
    handle.db
      .insert(colors)
      .values({ id: COLOR_ID, name: 'Azul', hex: '#2B6CB0', order: 0, isSeed: true })
  )
  await run(
    handle.db
      .insert(cognitiveFunctions)
      .values({ id: FUNCTION_ID, parentId: null, name: 'Memória', description: null, order: 0 })
  )

  for (const [id, name, acronym] of [
    [DIGITS, 'Dígitos', 'DG'],
    [CODING, 'Códigos', 'CD']
  ] as const) {
    await run(
      handle.db.insert(instruments).values({
        id,
        parentId: null,
        name,
        acronym,
        cognitiveFunctionId: FUNCTION_ID,
        minAgeYears: null,
        maxAgeYears: null,
        reference: null,
        order: 0
      })
    )
    await insertRange(id, 'Inferior', 1, 7.99)
    await insertRange(id, 'Média', 8, 12.99)
    await insertRange(id, 'Superior', 13, 19)
  }

  await insertPatient(PATIENT_A, 'Ana Alves')
  await insertPatient(PATIENT_B, 'Bruno Barros')
  await insertAttachment(ATTACHMENT_A, PATIENT_A, 'wisc-ana.pdf')
  await insertAttachment(ATTACHMENT_B, PATIENT_B, 'wisc-bruno-sigiloso.pdf')
})

beforeEach(async () => {
  assessmentA = await insertAssessment(PATIENT_A, '2026-03-10')
  assessmentB = await insertAssessment(PATIENT_B, '2026-03-11')
})

afterAll(async () => {
  handle.close()
  rmSync(directory, { recursive: true, force: true })
})

function item(instrumentoId: string, valor: unknown, tipoEscore = 'scaledScore'): object {
  return { instrumentoId, tipoEscore, valor }
}

describe('previewResultImport', () => {
  it('classifica cada linha pelas faixas cadastradas, como o formulário', async () => {
    const preview = await previewResultImport(handle, PATIENT_A, {
      avaliacaoId: assessmentA,
      arquivoOrigemId: ATTACHMENT_A,
      resultados: [item(DIGITS, 10), item(CODING, 5)]
    })

    expect(preview.rows.map((row) => [row.status, row.classificationName])).toEqual([
      ['new', 'Média'],
      ['new', 'Inferior']
    ])
    expect(preview.rows[0]!.instrumentName).toBe('Dígitos (DG)')
    expect(preview.description).toContain('wisc-ana.pdf')
    expect(preview.description).toContain('10/03/2026')
  })

  it('marca como inválidas as linhas que o formulário também recusaria', async () => {
    const preview = await previewResultImport(handle, PATIENT_A, {
      avaliacaoId: assessmentA,
      resultados: [
        item(randomUUID(), 10),
        item(DIGITS, 25),
        item(DIGITS, 10, 'qi'),
        item(CODING, 'dez'),
        item(CODING, 9),
        item(CODING, 11)
      ]
    })

    const statuses = preview.rows.map((row) => row.status)
    expect(statuses).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'new', 'invalid'])
    expect(preview.rows[0]!.error).toMatch(/não encontrado/)
    expect(preview.rows[1]!.error).toMatch(/máximo/)
    expect(preview.rows[5]!.error).toMatch(/repetido/)
  })

  it('aponta a sobrescrita de um resultado já gravado, com o valor anterior', async () => {
    await applyResultImport(
      handle,
      PATIENT_A,
      { avaliacaoId: assessmentA, resultados: [item(DIGITS, 6)] },
      null
    )

    const preview = await previewResultImport(handle, PATIENT_A, {
      avaliacaoId: assessmentA,
      resultados: [item(DIGITS, 14)]
    })

    expect(preview.rows[0]).toMatchObject({
      status: 'overwrite',
      existingValue: 6,
      existingClassification: 'Inferior',
      classificationName: 'Superior'
    })
  })

  it('exige exatamente uma forma de avaliação e uma data válida', async () => {
    const resultados = [item(DIGITS, 10)]

    await expect(
      (async () => await previewResultImport(handle, PATIENT_A, { resultados }))()
    ).rejects.toThrow(/exatamente um/)
    await expect(
      (async () =>
        await previewResultImport(handle, PATIENT_A, {
          avaliacaoId: assessmentA,
          novaAvaliacao: { data: '2026-04-01' },
          resultados
        }))()
    ).rejects.toThrow(/exatamente um/)
    await expect(
      (async () =>
        await previewResultImport(handle, PATIENT_A, {
          novaAvaliacao: { data: '01/04/2026' },
          resultados
        }))()
    ).rejects.toThrow(/AAAA-MM-DD/)
    await expect(
      (async () =>
        await previewResultImport(handle, PATIENT_A, {
          avaliacaoId: assessmentA,
          resultados: []
        }))()
    ).rejects.toThrow(/Nenhum resultado/)
  })
})

describe('applyResultImport', () => {
  it('grava só as linhas aceitas, com a nota de origem', async () => {
    const summary = await applyResultImport(
      handle,
      PATIENT_A,
      {
        avaliacaoId: assessmentA,
        arquivoOrigemId: ATTACHMENT_A,
        resultados: [item(DIGITS, 10), item(CODING, 5)]
      },
      [1]
    )

    const saved = await listResults(handle, assessmentA)
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      instrumentId: CODING,
      value: 5,
      status: 'applied',
      classificationName: 'Inferior'
    })
    expect(saved[0]!.notes).toContain('wisc-ana.pdf')
    expect(summary).toMatch(/1 resultado\(s\) novo\(s\)/)
  })

  it('sem seleção explícita, grava as novas e nunca sobrescreve', async () => {
    await applyResultImport(
      handle,
      PATIENT_A,
      { avaliacaoId: assessmentA, resultados: [item(DIGITS, 6)] },
      null
    )

    await applyResultImport(
      handle,
      PATIENT_A,
      { avaliacaoId: assessmentA, resultados: [item(DIGITS, 14), item(CODING, 9)] },
      null
    )

    const byInstrument = new Map(
      (await listResults(handle, assessmentA)).map((row) => [row.instrumentId, row])
    )
    expect(byInstrument.get(DIGITS)!.value).toBe(6)
    expect(byInstrument.get(CODING)!.value).toBe(9)
  })

  it('sobrescreve no mesmo registro quando a linha é marcada, preservando a nota antiga', async () => {
    await applyResultImport(
      handle,
      PATIENT_A,
      { avaliacaoId: assessmentA, resultados: [item(DIGITS, 6)] },
      null
    )
    const before = (await listResults(handle, assessmentA))[0]!
    await run(
      handle.db
        .update(assessmentResults)
        .set({ notes: 'Aplicado com pausa.' })
        .where(eq(assessmentResults.id, before.id))
    )

    const summary = await applyResultImport(
      handle,
      PATIENT_A,
      { avaliacaoId: assessmentA, resultados: [item(DIGITS, 14)] },
      [0]
    )

    const after = await listResults(handle, assessmentA)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: before.id, value: 14, classificationName: 'Superior' })
    expect(after[0]!.notes).toContain('Aplicado com pausa.')
    expect(summary).toMatch(/1 substituído/)
  })

  it('cria a avaliação nova do paciente da sessão só quando há o que gravar', async () => {
    const count = async (): Promise<number> =>
      (await handle.db.select().from(assessments).where(eq(assessments.patientId, PATIENT_A)))
        .length
    const initial = await count()

    await applyResultImport(
      handle,
      PATIENT_A,
      { novaAvaliacao: { data: '2026-05-20' }, resultados: [item(DIGITS, 30)] },
      [0]
    )
    expect(await count()).toBe(initial)

    const summary = await applyResultImport(
      handle,
      PATIENT_A,
      { novaAvaliacao: { data: '2026-05-20', motivo: 'Reteste' }, resultados: [item(DIGITS, 10)] },
      [0]
    )
    expect(await count()).toBe(initial + 1)
    expect(summary).toContain('20/05/2026')

    const created = await first(
      handle.db.select().from(assessments).where(eq(assessments.date, '2026-05-20'))
    )
    expect(created).toMatchObject({ patientId: PATIENT_A, referralReason: 'Reteste' })
    expect(await listResults(handle, created!.id)).toHaveLength(1)
  })
})

describe('isolamento por paciente', () => {
  it('recusa pré-visualizar ou gravar numa avaliação de outro paciente', async () => {
    const args = { avaliacaoId: assessmentB, resultados: [item(DIGITS, 10)] }

    await expect(
      (async () => await previewResultImport(handle, PATIENT_A, args))()
    ).rejects.toThrow(/não pertence/)
    await expect(
      (async () => await applyResultImport(handle, PATIENT_A, args, [0]))()
    ).rejects.toThrow(/não pertence/)
    expect(await listResults(handle, assessmentB)).toHaveLength(0)
  })

  it('não revela o nome de um arquivo de outro prontuário', async () => {
    const preview = await previewResultImport(handle, PATIENT_A, {
      avaliacaoId: assessmentA,
      arquivoOrigemId: ATTACHMENT_B,
      resultados: [item(DIGITS, 10)]
    })
    expect(preview.description).not.toContain('bruno')

    await applyResultImport(
      handle,
      PATIENT_A,
      { avaliacaoId: assessmentA, arquivoOrigemId: ATTACHMENT_B, resultados: [item(DIGITS, 10)] },
      [0]
    )
    expect((await listResults(handle, assessmentA))[0]!.notes).not.toContain('bruno')
  })
})
