/** No comparativo, a variação sempre anda para a frente no tempo. */

import { afterAll, beforeAll, expect, it } from 'vitest'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import { createAssessment, saveResult } from '../../server/repositories/assessments'
import { createPatient } from '../../server/repositories/patients'
import { createInstrument } from '../../server/repositories/trees'
import { buildComparativeReport } from '../../server/services/reports'

let handle: TestDatabase
const ids: string[] = []

beforeAll(async () => {
  handle = await openTestDatabase()
  const patient = await createPatient(handle, {
    fullName: 'Paciente Fictício',
    birthDate: '2015-01-10',
    sex: 'unspecified',
    education: null,
    handedness: 'unspecified',
    guardian: null,
    contact: null,
    notes: null
  })
  const instrument = await createInstrument(handle, {
    parentId: null,
    name: 'Teste fictício',
    acronym: null,
    cognitiveFunctionId: null,
    minAgeYears: null,
    maxAgeYears: null,
    reference: null,
    order: 0
  })
  for (const [date, value] of [
    ['2026-03-10', 10],
    ['2026-11-18', 40]
  ] as const) {
    const assessment = await createAssessment(handle, {
      patientId: patient.id,
      date,
      referralReason: null,
      complaint: null,
      notes: null
    })
    ids.push(assessment.id)
    await saveResult(handle, null, {
      assessmentId: assessment.id,
      instrumentId: instrument.id,
      scoreType: 'percentile',
      value,
      status: 'applied',
      notes: null,
      override: null
    })
  }
})

afterAll(() => handle.close())

it.each([
  ['antiga primeiro', [0, 1]],
  ['recente primeiro', [1, 0]]
])('A é a mais antiga: %s', async (_, [first, second]) => {
  const report = await buildComparativeReport(handle, ids[first!]!, ids[second!]!)
  expect([report.assessmentDateA, report.assessmentDateB]).toEqual(['10/03/2026', '18/11/2026'])
  const [entry] = report.rows[0]!.entries
  expect([entry!.a?.value, entry!.b?.value]).toEqual([10, 40])
  expect(report.assessmentDate).toBe('18/11/2026')
})
