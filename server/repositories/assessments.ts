/**
 * Avaliações e resultados (spec §4.7, §4.8).
 *
 * O reteste é uma nova avaliação, e não a edição da anterior — é o que viabiliza
 * a comparação longitudinal do §7.1.4 e preserva o que já foi emitido em laudo.
 */

import { transaction, first, run } from '../db/gateway'
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { BaremoDatabase } from '../db/gateway'
import { assessmentResults, assessments, attachments, documents, instruments } from '../db/schema'
import { loadFunctionResolver } from './function-resolver'
import type { Assessment, AssessmentInput, AssessmentResultInput } from '@shared/contracts/entities'
import type { ScoreType } from '@shared/domain/score-types'
import { SCORE_TYPE_DOMAINS, validateScoreValue } from '@shared/domain/score-types'
import { toClassificationLevel } from '@shared/domain/levels'
import type { ClassificationLevel } from '@shared/domain/levels'
import { conflict, HandlerError, notFound } from '../rpc'
import { inOrder, countWhere, nowIso } from './helpers'
import type { Impact } from './helpers'
import {
  classify,
  EMPTY_SNAPSHOT,
  loadRanges,
  loadRangesForInstruments,
  rangeKey
} from '../services/classification'
import type { ClassificationSnapshot } from '../services/classification'
import { requiresValue } from '@shared/labels'
import type { ResultStatus } from '@shared/labels'

// ─── Avaliações ──────────────────────────────────────────────────────────────

export interface AssessmentWithCount extends Assessment {
  readonly resultCount: number
}

export async function listAssessmentsByPatient(
  handle: BaremoDatabase,
  patientId: string,
  includeArchived: boolean
): Promise<AssessmentWithCount[]> {
  const condition = includeArchived
    ? eq(assessments.patientId, patientId)
    : and(eq(assessments.patientId, patientId), isNull(assessments.archivedAt))

  return (await handle.db
    .select({
      id: assessments.id,
      patientId: assessments.patientId,
      date: assessments.date,
      referralReason: assessments.referralReason,
      complaint: assessments.complaint,
      notes: assessments.notes,
      createdAt: assessments.createdAt,
      archivedAt: assessments.archivedAt,
      // Nomes por extenso: numa consulta de uma tabela só, o Drizzle escreve
      // `"id"` sem a tabela, e dentro da subconsulta ele seria o do resultado.
      resultCount: sql<number>`(
        select count(*)::int from assessment_results r
         where r.assessment_id = "assessments"."id"
      )`
    })
    .from(assessments)
    .where(condition)
    .orderBy(desc(assessments.date), desc(assessments.createdAt))) as AssessmentWithCount[]
}

export async function getAssessment(handle: BaremoDatabase, id: string): Promise<Assessment> {
  const row = await first(handle.db.select().from(assessments).where(eq(assessments.id, id)))
  if (!row) throw notFound('Avaliação não encontrada.')
  return row as Assessment
}

export async function createAssessment(
  handle: BaremoDatabase,
  input: AssessmentInput
): Promise<Assessment> {
  const id = randomUUID()
  await run(
    handle.db.insert(assessments).values({ id, ...input, createdAt: nowIso(), archivedAt: null })
  )
  return await getAssessment(handle, id)
}

export async function updateAssessment(
  handle: BaremoDatabase,
  id: string,
  input: AssessmentInput
): Promise<Assessment> {
  const existing = await getAssessment(handle, id)
  if (existing.patientId !== input.patientId) {
    throw conflict('Uma avaliação não pode ser transferida para outro paciente.')
  }

  await run(handle.db.update(assessments).set(input).where(eq(assessments.id, id)))
  return await getAssessment(handle, id)
}

export async function setAssessmentArchived(
  handle: BaremoDatabase,
  id: string,
  archived: boolean
): Promise<Assessment> {
  const result = await run(
    handle.db
      .update(assessments)
      .set({ archivedAt: archived ? nowIso() : null })
      .where(eq(assessments.id, id))
  )
  if (result.changes === 0) throw notFound('Avaliação não encontrada.')
  return await getAssessment(handle, id)
}

export async function assessmentImpact(handle: BaremoDatabase, id: string): Promise<Impact> {
  const assessment = await getAssessment(handle, id)

  return {
    label: `Avaliação de ${assessment.date}`,
    counts: [
      {
        entity: 'Resultados registrados',
        count: await countWhere(handle, assessmentResults, eq(assessmentResults.assessmentId, id))
      },
      {
        entity: 'Documentos vinculados',
        count: await countWhere(handle, documents, eq(documents.assessmentId, id))
      },
      {
        entity: 'Arquivos vinculados (perderão o vínculo)',
        count: await countWhere(handle, attachments, eq(attachments.assessmentId, id))
      }
    ]
  }
}

export async function deleteAssessment(handle: BaremoDatabase, id: string): Promise<void> {
  await getAssessment(handle, id)
  await run(handle.db.delete(assessments).where(eq(assessments.id, id)))
}

// ─── Resultados ──────────────────────────────────────────────────────────────

export interface ResultRow {
  id: string
  assessmentId: string
  instrumentId: string
  scoreType: ScoreType
  value: number | null
  status: ResultStatus
  classificationName: string | null
  colorHex: string | null
  rangeId: string | null
  rangeVersion: number | null
  classificationLevel: ClassificationLevel | null
  manuallyOverridden: boolean
  notes: string | null
  instrumentName: string
  instrumentAcronym: string | null
  /** Função PRINCIPAL efetiva, já com a herança (F3). */
  cognitiveFunctionId: string | null
  cognitiveFunctionName: string | null
  /** Etiqueta "também avalia: …" — nunca usada para agrupar (F2). */
  secondaryFunctions: { id: string; name: string }[]
  functionInherited: boolean
}

export async function listResults(
  handle: BaremoDatabase,
  assessmentId: string
): Promise<ResultRow[]> {
  return (
    await handle.db
      .select({
        id: assessmentResults.id,
        assessmentId: assessmentResults.assessmentId,
        instrumentId: assessmentResults.instrumentId,
        scoreType: assessmentResults.scoreType,
        value: assessmentResults.value,
        status: assessmentResults.status,
        classificationName: assessmentResults.classificationName,
        colorHex: assessmentResults.colorHex,
        rangeId: assessmentResults.rangeId,
        rangeVersion: assessmentResults.rangeVersion,
        classificationLevel: assessmentResults.classificationLevel,
        manuallyOverridden: assessmentResults.manuallyOverridden,
        notes: assessmentResults.notes,
        instrumentName: instruments.name,
        instrumentAcronym: instruments.acronym
      })
      .from(assessmentResults)
      .innerJoin(instruments, eq(instruments.id, assessmentResults.instrumentId))
      .where(eq(assessmentResults.assessmentId, assessmentId))
      .orderBy(asc(instruments.order), asc(instruments.name))
  ).map(await withEffectiveFunctions(handle)) as ResultRow[]
}

/**
 * Completa a linha com a função principal EFETIVA (herdada quando o instrumento
 * não tem a sua) e com as secundárias — em vez de um join direto na coluna.
 */
async function withEffectiveFunctions<
  T extends { instrumentId: string; classificationLevel: number | null }
>(
  handle: BaremoDatabase
): Promise<
  (row: T) => Omit<T, 'classificationLevel'> & {
    classificationLevel: ClassificationLevel | null
    cognitiveFunctionId: string | null
    cognitiveFunctionName: string | null
    secondaryFunctions: { id: string; name: string }[]
    functionInherited: boolean
  }
> {
  const resolve = await loadFunctionResolver(handle)
  return (row) => {
    const functions = resolve(row.instrumentId)
    return {
      ...row,
      classificationLevel: toClassificationLevel(row.classificationLevel),
      cognitiveFunctionId: functions.primaryId,
      cognitiveFunctionName: functions.primaryName,
      secondaryFunctions: functions.secondaryFunctions,
      functionInherited: functions.functionInherited
    }
  }
}

async function getResultRow(handle: BaremoDatabase, id: string): Promise<ResultRow> {
  const row = await first(
    handle.db
      .select({ assessmentId: assessmentResults.assessmentId })
      .from(assessmentResults)
      .where(eq(assessmentResults.id, id))
  )
  if (!row) throw notFound('Resultado não encontrado.')

  const found = (await listResults(handle, row.assessmentId)).find((result) => result.id === id)
  if (!found) throw notFound('Resultado não encontrado.')
  return found
}

/**
 * Grava um resultado, resolvendo a classificação no momento da gravação.
 *
 * O snapshot (ADR-004) acontece aqui e em nenhum outro lugar: `classify` devolve
 * nome e cor, que viram coluna. Uma sobrescrita manual substitui o snapshot e
 * marca `manuallyOverridden`, o que faz o reprocessamento posterior respeitá-la.
 */
export async function saveResult(
  handle: BaremoDatabase,
  id: string | null,
  input: AssessmentResultInput
): Promise<ResultRow> {
  await getAssessment(handle, input.assessmentId)

  if ((await countWhere(handle, instruments, eq(instruments.id, input.instrumentId))) === 0) {
    throw notFound('Instrumento não encontrado.')
  }

  const value = requiresValue(input.status) ? input.value : null
  if (value !== null) {
    const problem = validateScoreValue(value, input.scoreType)
    if (problem) throw conflict(problem.message)
  }

  const snapshot = await resolveSnapshot(handle, input, value)

  const values = {
    assessmentId: input.assessmentId,
    instrumentId: input.instrumentId,
    scoreType: input.scoreType,
    value,
    status: input.status,
    classificationName: snapshot.classificationName,
    colorHex: snapshot.colorHex,
    rangeId: snapshot.rangeId,
    rangeVersion: snapshot.rangeVersion,
    classificationLevel: snapshot.classificationLevel,
    manuallyOverridden: input.override !== null,
    notes: input.notes
  }

  if (id === null) {
    const newId = randomUUID()
    try {
      await run(handle.db.insert(assessmentResults).values({ id: newId, ...values }))
    } catch (error) {
      // O índice único (avaliação, instrumento, tipo de escore) impede duplicata;
      // a mensagem crua do Postgres não ajudaria o usuário.
      if (isUniqueViolation(error)) {
        throw conflict(
          'Já existe um resultado deste instrumento com este tipo de escore nesta avaliação.'
        )
      }
      throw error
    }
    return await getResultRow(handle, newId)
  }

  const updated = await run(
    handle.db.update(assessmentResults).set(values).where(eq(assessmentResults.id, id))
  )
  if (updated.changes === 0) throw notFound('Resultado não encontrado.')

  return await getResultRow(handle, id)
}

export interface ResultBatchItem {
  readonly id: string | null
  readonly input: AssessmentResultInput
}

/**
 * Grava de uma vez os resultados de um teste completo — tudo ou nada.
 *
 * Gravar parte de uma bateria e parar no meio deixaria o profissional sem saber
 * o que entrou; na transação, um item recusado desfaz os anteriores e a mensagem
 * diz qual instrumento foi o culpado.
 */
export async function saveResults(
  handle: BaremoDatabase,
  assessmentId: string,
  items: readonly ResultBatchItem[]
): Promise<ResultRow[]> {
  await getAssessment(handle, assessmentId)

  const apply = transaction(handle, () =>
    inOrder(items, async (item) => {
      if (item.input.assessmentId !== assessmentId) {
        throw conflict('Todos os resultados do lote precisam ser da mesma avaliação.')
      }
      try {
        return (await saveResult(handle, item.id, item.input)).id
      } catch (error) {
        if (error instanceof HandlerError) {
          const instrument = await first(
            handle.db
              .select({ name: instruments.name })
              .from(instruments)
              .where(eq(instruments.id, item.input.instrumentId))
          )
          throw new HandlerError(
            error.code,
            `${instrument?.name ?? 'Instrumento'}: ${error.message}`,
            error.details
          )
        }
        throw error
      }
    })
  )

  const savedIds = new Set(await apply())
  return (await listResults(handle, assessmentId)).filter((row) => savedIds.has(row.id))
}

async function resolveSnapshot(
  handle: BaremoDatabase,
  input: AssessmentResultInput,
  value: number | null
): Promise<ClassificationSnapshot> {
  if (input.override !== null) {
    return {
      classificationName: input.override.classificationName,
      colorHex: input.override.colorHex,
      rangeId: null,
      rangeVersion: null,
      classificationLevel: input.override.level
    }
  }

  if (value === null || !SCORE_TYPE_DOMAINS[input.scoreType].autoClassify) {
    return EMPTY_SNAPSHOT
  }

  return classify(
    value,
    input.scoreType,
    await loadRanges(handle, input.instrumentId, input.scoreType)
  )
}

export async function deleteResult(handle: BaremoDatabase, id: string): Promise<void> {
  const result = await run(handle.db.delete(assessmentResults).where(eq(assessmentResults.id, id)))
  if (result.changes === 0) throw notFound('Resultado não encontrado.')
}

// ─── Reprocessamento (ADR-004) ───────────────────────────────────────────────

export interface ReprocessChange {
  readonly resultId: string
  readonly instrumentName: string
  readonly from: string | null
  readonly to: string | null
  readonly fromLevel: ClassificationLevel | null
  readonly toLevel: ClassificationLevel | null
}

/**
 * Calcula o que mudaria se as classificações desta avaliação fossem
 * reprocessadas com as faixas atuais.
 *
 * Resultados sobrescritos manualmente ficam de fora: a decisão do profissional
 * prevalece sobre a tabela.
 */
export async function previewReprocess(
  handle: BaremoDatabase,
  assessmentId: string
): Promise<ReprocessChange[]> {
  const results = await listResults(handle, assessmentId)
  const rangesByKey = await loadRangesForInstruments(handle, [
    ...new Set(results.map((result) => result.instrumentId))
  ])

  const changes: ReprocessChange[] = []

  for (const result of results) {
    if (result.manuallyOverridden || result.value === null) continue

    const ranges = rangesByKey.get(rangeKey(result.instrumentId, result.scoreType)) ?? []
    const snapshot = classify(result.value, result.scoreType, ranges)

    // O nível entra na comparação: definir o nível de uma faixa que já existia
    // não muda o nome da classificação, e sem isto a prévia diria "nada mudou"
    // justamente na edição que faz o panorama por função ganhar cor.
    if (
      snapshot.classificationName !== result.classificationName ||
      snapshot.classificationLevel !== result.classificationLevel
    ) {
      changes.push({
        resultId: result.id,
        instrumentName: result.instrumentName,
        from: result.classificationName,
        to: snapshot.classificationName,
        fromLevel: result.classificationLevel,
        toLevel: snapshot.classificationLevel
      })
    }
  }

  return changes
}

export interface ReprocessOutcome {
  readonly updated: number
  readonly unchanged: number
  readonly unresolved: number
}

export async function reprocessAssessment(
  handle: BaremoDatabase,
  assessmentId: string
): Promise<ReprocessOutcome> {
  const results = await listResults(handle, assessmentId)
  const rangesByKey = await loadRangesForInstruments(handle, [
    ...new Set(results.map((result) => result.instrumentId))
  ])

  let updated = 0
  let unchanged = 0
  let unresolved = 0

  const apply = transaction(handle, async () => {
    for (const result of results) {
      if (result.manuallyOverridden || result.value === null) {
        unchanged++
        continue
      }

      const ranges = rangesByKey.get(rangeKey(result.instrumentId, result.scoreType)) ?? []
      const snapshot = classify(result.value, result.scoreType, ranges)

      if (snapshot.classificationName === null) unresolved++

      if (
        snapshot.classificationName === result.classificationName &&
        snapshot.colorHex === result.colorHex &&
        snapshot.classificationLevel === result.classificationLevel
      ) {
        unchanged++
        continue
      }

      await run(
        handle.db
          .update(assessmentResults)
          .set({
            classificationName: snapshot.classificationName,
            colorHex: snapshot.colorHex,
            rangeId: snapshot.rangeId,
            rangeVersion: snapshot.rangeVersion,
            classificationLevel: snapshot.classificationLevel
          })
          .where(eq(assessmentResults.id, result.id))
      )

      updated++
    }
  })

  await apply()
  return { updated, unchanged, unresolved }
}

/** Resultados de várias avaliações de uma vez — usado pelo relatório comparativo. */
export async function listResultsForAssessments(
  handle: BaremoDatabase,
  assessmentIds: readonly string[]
): Promise<ResultRow[]> {
  if (assessmentIds.length === 0) return []

  return (
    await handle.db
      .select({
        id: assessmentResults.id,
        assessmentId: assessmentResults.assessmentId,
        instrumentId: assessmentResults.instrumentId,
        scoreType: assessmentResults.scoreType,
        value: assessmentResults.value,
        status: assessmentResults.status,
        classificationName: assessmentResults.classificationName,
        colorHex: assessmentResults.colorHex,
        rangeId: assessmentResults.rangeId,
        rangeVersion: assessmentResults.rangeVersion,
        classificationLevel: assessmentResults.classificationLevel,
        manuallyOverridden: assessmentResults.manuallyOverridden,
        notes: assessmentResults.notes,
        instrumentName: instruments.name,
        instrumentAcronym: instruments.acronym
      })
      .from(assessmentResults)
      .innerJoin(instruments, eq(instruments.id, assessmentResults.instrumentId))
      .where(inArray(assessmentResults.assessmentId, [...assessmentIds]))
      .orderBy(asc(instruments.order), asc(instruments.name))
  ).map(await withEffectiveFunctions(handle)) as ResultRow[]
}

/** O Drizzle embrulha o erro do driver; o código do Postgres vem em `cause`. */
function isUniqueViolation(error: unknown): boolean {
  const cause = error instanceof Error ? (error.cause ?? error) : null
  return (cause as { code?: unknown } | null)?.code === '23505'
}
