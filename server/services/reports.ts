/**
 * Montagem dos dados dos relatórios (spec §7.1).
 *
 * Separa a consulta ao banco da geração de HTML: os templates recebem um
 * view-model pronto e não fazem I/O. É o que permite testar a montagem sem
 * Chromium e o serializador sem banco.
 */

import { first } from '../db/gateway'
import { eq, inArray } from 'drizzle-orm'
import type { BaremoDatabase } from '../db/gateway'
import { assessments, patients } from '../db/schema'
import { getProfile } from '../repositories/config'
import { listResultsForAssessments } from '../repositories/assessments'
import type { ResultRow } from '../repositories/assessments'
import { listCognitiveFunctions } from '../repositories/trees'
import type { CognitiveFunction } from '@shared/contracts/entities'
import { notFound } from '../rpc'
import { ageAt, formatAge, formatIsoDate } from '@shared/domain/dates'
import { flatten } from '@shared/domain/tree'
import { HANDEDNESS_LABELS, SEX_LABELS } from '@shared/labels'
import type { Handedness, Sex } from '@shared/labels'

/**
 * `ReportContext` e `PatientHeader` vivem no contrato, e não aqui.
 *
 * São a saída do canal `results:overview` além de serem o cabeçalho dos
 * relatórios: uma definição só evita que o schema validado na fronteira e o
 * tipo usado pelos templates divirjam.
 */
import type { PatientHeader, ReportContext } from '@shared/contracts/results'
export type { PatientHeader, ReportContext }

export interface ComparativeRow {
  readonly label: string
  readonly depth: number
  readonly entries: readonly {
    readonly instrumentName: string
    readonly scoreType: string
    readonly a: ResultRow | null
    readonly b: ResultRow | null
  }[]
}

export interface ComparativeReport extends ReportContext {
  readonly assessmentDateA: string
  readonly assessmentDateB: string
  readonly rows: readonly ComparativeRow[]
}

async function buildContext(handle: BaremoDatabase, assessmentId: string): Promise<ReportContext> {
  const assessment = await first(
    handle.db.select().from(assessments).where(eq(assessments.id, assessmentId))
  )
  if (!assessment) throw notFound('Avaliação não encontrada.')

  const patient = await first(
    handle.db.select().from(patients).where(eq(patients.id, assessment.patientId))
  )
  if (!patient) throw notFound('Paciente não encontrado.')

  const age = patient.birthDate !== null ? ageAt(patient.birthDate, assessment.date) : null

  return {
    profile: await getProfile(handle),
    patient: {
      fullName: patient.fullName,
      birthDate: patient.birthDate !== null ? formatIsoDate(patient.birthDate) : null,
      ageAtAssessment: age !== null ? formatAge(age) : null,
      sex: SEX_LABELS[patient.sex as Sex] ?? SEX_LABELS.unspecified,
      education: patient.education,
      guardian: patient.guardian,
      contact: patient.contact,
      notes: patient.notes,
      handedness:
        HANDEDNESS_LABELS[patient.handedness as Handedness] ?? HANDEDNESS_LABELS.unspecified
    },
    assessmentDate: formatIsoDate(assessment.date),
    referralReason: assessment.referralReason,
    complaint: assessment.complaint,
    notes: assessment.notes
  }
}

/**
 * Relatório comparativo (§7.1.4): duas avaliações do mesmo paciente.
 *
 * A é sempre a mais antiga, seja qual for a ordem escolhida: a variação é B − A, e
 * invertida mostraria uma melhora como queda. O cabeçalho usa a mais recente.
 */
export async function buildComparativeReport(
  handle: BaremoDatabase,
  firstId: string,
  secondId: string
): Promise<ComparativeReport> {
  const dated = await handle.db
    .select({ id: assessments.id, date: assessments.date })
    .from(assessments)
    .where(inArray(assessments.id, [firstId, secondId]))
  const dateOf = (id: string): string => dated.find((item) => item.id === id)?.date ?? ''
  const [assessmentIdA, assessmentIdB] =
    dateOf(firstId) <= dateOf(secondId) ? [firstId, secondId] : [secondId, firstId]
  const earlier = await buildContext(handle, assessmentIdA)
  const context = await buildContext(handle, assessmentIdB)

  const results = await listResultsForAssessments(handle, [assessmentIdA, assessmentIdB])
  const functions = await listCognitiveFunctions(handle)

  const byFunction = groupBy(results, (result) => result.cognitiveFunctionId)
  const flat = flatten(functions)

  const rows: ComparativeRow[] = []

  const collect = (functionId: string | null, label: string, depth: number): void => {
    const bucket = byFunction.get(functionId) ?? []
    if (bucket.length === 0) return

    // Pareia por instrumento + tipo de escore: comparar percentil com T-score
    // não diria nada.
    const pairs = new Map<
      string,
      { instrumentName: string; scoreType: string; a: ResultRow | null; b: ResultRow | null }
    >()

    for (const result of bucket) {
      const key = `${result.instrumentId}::${result.scoreType}`
      const entry = pairs.get(key) ?? {
        instrumentName: result.instrumentName,
        scoreType: result.scoreType,
        a: null,
        b: null
      }
      if (result.assessmentId === assessmentIdA) entry.a = result
      else entry.b = result
      pairs.set(key, entry)
    }

    rows.push({ label, depth, entries: [...pairs.values()] })
  }

  for (const { node, depth } of flat) {
    collect(node.id, (node as CognitiveFunction).name, depth)
  }
  collect(null, 'Sem função cognitiva associada', 0)

  return {
    ...context,
    assessmentDateA: earlier.assessmentDate,
    assessmentDateB: context.assessmentDate,
    rows
  }
}

function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>()
  for (const item of items) {
    const k = key(item)
    const bucket = map.get(k)
    if (bucket) bucket.push(item)
    else map.set(k, [item])
  }
  return map
}

export { buildContext }
