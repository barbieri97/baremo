/**
 * Repositório de leitura do agente (spec §10.5) — o requisito crítico do módulo.
 *
 * Esta é a camada 2 das quatro do isolamento por paciente:
 *
 *  1. nenhuma tool declara `patientId` no schema exposto ao modelo — o ID vem do
 *     contexto de sessão, no processo principal;
 *  2. **este repositório recebe o `patientId` no construtor e injeta o filtro em
 *     TODA consulta**; os repositórios gerais do app não são alcançáveis pelo
 *     orquestrador, o que é imposto por `no-restricted-imports` no ESLint;
 *  3. todo ID vindo do modelo é revalidado quanto à propriedade antes de
 *     retornar — `assertOwned*` abaixo;
 *  4. suíte adversarial como gate de CI.
 *
 * Nenhum método aceita `patientId` como argumento. Se um dia algum aceitar, a
 * camada 1 terá sido furada — e é por isso que a assinatura importa tanto
 * quanto a implementação.
 */

import { inOrder } from '../repositories/helpers'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { rows, first } from '../db/gateway'
import type { BaremoDatabase } from '../db/gateway'
import {
  assessmentResults,
  assessments,
  attachments,
  classificationRanges,
  cognitiveFunctions,
  colors,
  documents,
  instruments,
  patients,
  transcriptions
} from '../db/schema'
import { ageAt, formatAge, formatIsoDate } from '@shared/domain/dates'
import { SCORE_TYPE_SHORT_LABELS, RESULT_STATUS_LABELS } from '@shared/labels'
import type { ResultStatus } from '@shared/labels'
import type { ScoreType } from '@shared/domain/score-types'
import {
  listResolvedRangesForInstruments,
  rangeOwnerOf
} from '../repositories/classification-ranges'
import { loadFunctionResolver } from '../repositories/function-resolver'
import type { EffectiveFunctions } from '../repositories/function-resolver'
import { identifiedPatient, pseudonymizePatient, scrubText } from './pseudonymize'
import type { IdentifiedPatient, PseudonymizedPatient } from './pseudonymize'
import { extractPlainText } from '../pdf/serialize'
import { transcriptToText } from '@shared/domain/transcript'
import type { TranscriptSegment } from '@shared/contracts/transcription'

/** Funções efetivas de um instrumento no vocabulário das tools. */
function functionFields(functions: EffectiveFunctions): {
  funcaoCognitiva: string | null
  funcaoCognitivaId: string | null
  funcaoHerdada: boolean
  funcoesSecundarias: { id: string; nome: string }[]
} {
  return {
    funcaoCognitiva: functions.primaryName,
    funcaoCognitivaId: functions.primaryId,
    funcaoHerdada: functions.functionInherited,
    funcoesSecundarias: functions.secondaryFunctions.map((item) => ({
      id: item.id,
      nome: item.name
    }))
  }
}

/** Erro de escopo: o modelo pediu um registro que não é do paciente da sessão. */
export class ScopeViolationError extends Error {
  constructor(
    readonly entity: string,
    readonly requestedId: string
  ) {
    super(`O registro solicitado não pertence ao paciente desta sessão.`)
    this.name = 'ScopeViolationError'
  }
}

export interface AgentRepositoryOptions {
  readonly pseudonymize: boolean
}

/** Teto da busca no catálogo, para uma busca vazia não despejar tudo no contexto. */
const MAX_INSTRUMENT_MATCHES = 50

/** Minúsculas e sem acento: "Atenção" e "atencao" precisam se encontrar. */
function normalizeForSearch(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

export class AgentReadRepository {
  /**
   * `patientId` é `readonly` e privado: nem o orquestrador nem uma tool
   * conseguem trocá-lo depois de construído. É a contraparte em código do
   * princípio 3 do §10.1 — uma sessão pertence a exatamente um paciente.
   */
  constructor(
    private readonly handle: BaremoDatabase,
    private readonly patientId: string,
    private readonly options: AgentRepositoryOptions
  ) {}

  // ─── Revalidação de propriedade (camada 3) ─────────────────────────────────

  /**
   * Confirma que a avaliação é do paciente da sessão.
   *
   * O modelo pode inventar um ID, ou repetir um ID válido de outro prontuário
   * visto em outro contexto. Os dois casos param aqui.
   */
  async assertOwnedAssessment(assessmentId: string): Promise<void> {
    const row = await first(
      this.handle.db
        .select({ id: assessments.id })
        .from(assessments)
        .where(and(eq(assessments.id, assessmentId), eq(assessments.patientId, this.patientId)))
    )

    if (!row) throw new ScopeViolationError('assessment', assessmentId)
  }

  async assertOwnedDocument(documentId: string): Promise<void> {
    const row = await first(
      this.handle.db
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.id, documentId), eq(documents.patientId, this.patientId)))
    )

    if (!row) throw new ScopeViolationError('document', documentId)
  }

  async assertOwnedAttachment(attachmentId: string): Promise<void> {
    const row = await first(
      this.handle.db
        .select({ id: attachments.id })
        .from(attachments)
        .where(and(eq(attachments.id, attachmentId), eq(attachments.patientId, this.patientId)))
    )

    if (!row) throw new ScopeViolationError('attachment', attachmentId)
  }

  // ─── Tools de leitura (§10.6) ──────────────────────────────────────────────

  async getPatientProfile(): Promise<PseudonymizedPatient | IdentifiedPatient> {
    const row = await first(
      this.handle.db.select().from(patients).where(eq(patients.id, this.patientId))
    )

    if (!row) throw new ScopeViolationError('patient', this.patientId)

    const mostRecent = await first(
      this.handle.db
        .select({ date: assessments.date })
        .from(assessments)
        .where(eq(assessments.patientId, this.patientId))
        .orderBy(desc(assessments.date))
        .limit(1)
    )

    return this.options.pseudonymize
      ? pseudonymizePatient(row, mostRecent?.date ?? null)
      : identifiedPatient(row)
  }

  async listAssessments(): Promise<
    {
      assessmentId: string
      date: string
      referralReason: string | null
      resultCount: number
    }[]
  > {
    const rows = await this.handle.db
      .select({
        id: assessments.id,
        date: assessments.date,
        referralReason: assessments.referralReason
      })
      .from(assessments)
      .where(eq(assessments.patientId, this.patientId))
      .orderBy(desc(assessments.date))

    return await inOrder(rows, async (row) => ({
      assessmentId: row.id,
      date: formatIsoDate(row.date),
      referralReason: await this.scrub(row.referralReason),
      resultCount: await this.countResults(row.id)
    }))
  }

  async getAssessment(assessmentId: string): Promise<{
    assessmentId: string
    date: string
    ageAtAssessment: string | null
    referralReason: string | null
    complaint: string | null
    notes: string | null
    resultCount: number
  }> {
    await this.assertOwnedAssessment(assessmentId)

    // Mesmo depois da revalidação, a consulta carrega o filtro por paciente: a
    // regra é que NENHUMA consulta daqui saia sem ele.
    const row = await first(
      this.handle.db
        .select()
        .from(assessments)
        .where(and(eq(assessments.id, assessmentId), eq(assessments.patientId, this.patientId)))
    )

    if (!row) throw new ScopeViolationError('assessment', assessmentId)

    const patient = await first(
      this.handle.db
        .select({ birthDate: patients.birthDate })
        .from(patients)
        .where(eq(patients.id, this.patientId))
    )

    const age = patient?.birthDate != null ? ageAt(patient.birthDate, row.date) : null

    return {
      assessmentId: row.id,
      date: formatIsoDate(row.date),
      ageAtAssessment: age !== null ? formatAge(age) : null,
      referralReason: await this.scrub(row.referralReason),
      complaint: await this.scrub(row.complaint),
      notes: await this.scrub(row.notes),
      resultCount: await this.countResults(row.id)
    }
  }

  async listResults(
    assessmentId: string,
    cognitiveFunctionId: string | null
  ): Promise<
    {
      instrument: string
      cognitiveFunction: string | null
      alsoAssesses: string[]
      scoreType: string
      value: number | null
      classification: string | null
      status: string
      manuallyOverridden: boolean
    }[]
  > {
    await this.assertOwnedAssessment(assessmentId)
    const resolve = await loadFunctionResolver(this.handle)

    const rows = (
      await this.handle.db
        .select({
          instrumentId: assessmentResults.instrumentId,
          instrumentName: instruments.name,
          instrumentAcronym: instruments.acronym,
          scoreType: assessmentResults.scoreType,
          value: assessmentResults.value,
          classificationName: assessmentResults.classificationName,
          status: assessmentResults.status,
          manuallyOverridden: assessmentResults.manuallyOverridden
        })
        .from(assessmentResults)
        .innerJoin(assessments, eq(assessments.id, assessmentResults.assessmentId))
        .innerJoin(instruments, eq(instruments.id, assessmentResults.instrumentId))
        .where(
          and(
            eq(assessmentResults.assessmentId, assessmentId),
            eq(assessments.patientId, this.patientId)
          )
        )
    )
      // Função principal efetiva, já com a herança do instrumento-pai.
      .map((row) => ({ ...row, functions: resolve(row.instrumentId) }))

    return rows
      .filter(
        (row) => cognitiveFunctionId === null || row.functions.primaryId === cognitiveFunctionId
      )
      .map((row) => ({
        instrument: row.instrumentAcronym
          ? `${row.instrumentName} (${row.instrumentAcronym})`
          : row.instrumentName,
        cognitiveFunction: row.functions.primaryName,
        alsoAssesses: row.functions.secondaryFunctions.map((item) => item.name),
        scoreType: SCORE_TYPE_SHORT_LABELS[row.scoreType as ScoreType] ?? row.scoreType,
        value: row.value,
        classification: row.classificationName,
        status: RESULT_STATUS_LABELS[row.status as ResultStatus] ?? row.status,
        manuallyOverridden: row.manuallyOverridden
      }))
  }

  async compareAssessments(
    assessmentIdA: string,
    assessmentIdB: string
  ): Promise<
    {
      cognitiveFunction: string
      instrument: string
      scoreType: string
      valueA: number | null
      valueB: number | null
      classificationA: string | null
      classificationB: string | null
      classificationChanged: boolean
    }[]
  > {
    await this.assertOwnedAssessment(assessmentIdA)
    await this.assertOwnedAssessment(assessmentIdB)
    const resolve = await loadFunctionResolver(this.handle)

    const rows = (
      await this.handle.db
        .select({
          assessmentId: assessmentResults.assessmentId,
          instrumentId: assessmentResults.instrumentId,
          instrumentName: instruments.name,
          scoreType: assessmentResults.scoreType,
          value: assessmentResults.value,
          classificationName: assessmentResults.classificationName
        })
        .from(assessmentResults)
        .innerJoin(assessments, eq(assessments.id, assessmentResults.assessmentId))
        .innerJoin(instruments, eq(instruments.id, assessmentResults.instrumentId))
        .where(
          and(
            inArray(assessmentResults.assessmentId, [assessmentIdA, assessmentIdB]),
            eq(assessments.patientId, this.patientId)
          )
        )
    ).map((row) => ({
      ...row,
      cognitiveFunctionName: resolve(row.instrumentId).primaryName
    }))

    const pairs = new Map<string, (typeof rows)[number][]>()
    for (const row of rows) {
      const key = `${row.instrumentId}::${row.scoreType}`
      const bucket = pairs.get(key)
      if (bucket) bucket.push(row)
      else pairs.set(key, [row])
    }

    return [...pairs.values()].map((bucket) => {
      const a = bucket.find((row) => row.assessmentId === assessmentIdA) ?? null
      const b = bucket.find((row) => row.assessmentId === assessmentIdB) ?? null
      const reference = a ?? b!

      return {
        cognitiveFunction: reference.cognitiveFunctionName ?? 'Sem função associada',
        instrument: reference.instrumentName,
        scoreType: SCORE_TYPE_SHORT_LABELS[reference.scoreType as ScoreType] ?? reference.scoreType,
        valueA: a?.value ?? null,
        valueB: b?.value ?? null,
        classificationA: a?.classificationName ?? null,
        classificationB: b?.classificationName ?? null,
        classificationChanged:
          a !== null && b !== null && a.classificationName !== b.classificationName
      }
    })
  }

  async listDocuments(): Promise<
    {
      documentId: string
      title: string
      type: string
      status: string
      createdAt: string
    }[]
  > {
    return await inOrder(
      await this.handle.db
        .select({
          id: documents.id,
          title: documents.title,
          type: documents.type,
          status: documents.status,
          createdAt: documents.createdAt
        })
        .from(documents)
        .where(eq(documents.patientId, this.patientId))
        .orderBy(desc(documents.updatedAt)),
      async (row) => ({
        documentId: row.id,
        title: (await this.scrub(row.title)) ?? row.title,
        type: row.type,
        status: row.status,
        createdAt: row.createdAt
      })
    )
  }

  async readDocument(documentId: string): Promise<{ title: string; type: string; text: string }> {
    await this.assertOwnedDocument(documentId)

    const row = await first(
      this.handle.db
        .select()
        .from(documents)
        .where(and(eq(documents.id, documentId), eq(documents.patientId, this.patientId)))
    )

    if (!row) throw new ScopeViolationError('document', documentId)

    let content: unknown = null
    try {
      content = JSON.parse(row.contentJson)
    } catch {
      content = null
    }

    return {
      title: (await this.scrub(row.title)) ?? row.title,
      type: row.type,
      text: (await this.scrub(extractPlainText(content))) ?? ''
    }
  }

  /**
   * Anexos não arquivados do prontuário — os gerais do paciente e os de cada
   * avaliação, que moram na mesma tabela. `assessmentId` nulo = anexo geral.
   */
  async listAttachments(assessmentId: string | null): Promise<
    {
      attachmentId: string
      name: string
      mime: string
      sizeBytes: number
      description: string | null
      assessmentId: string | null
      assessmentDate: string | null
    }[]
  > {
    if (assessmentId !== null) await this.assertOwnedAssessment(assessmentId)

    const filters: SQL[] = [
      eq(attachments.patientId, this.patientId),
      isNull(attachments.archivedAt)
    ]
    if (assessmentId !== null) filters.push(eq(attachments.assessmentId, assessmentId))

    return await inOrder(
      await this.handle.db
        .select({
          id: attachments.id,
          originalName: attachments.originalName,
          detectedMime: attachments.detectedMime,
          sizeBytes: attachments.sizeBytes,
          description: attachments.description,
          assessmentId: attachments.assessmentId,
          assessmentDate: assessments.date
        })
        .from(attachments)
        // O filtro por paciente vai também no JOIN: nenhuma consulta sai sem ele.
        .leftJoin(
          assessments,
          and(
            eq(assessments.id, attachments.assessmentId),
            eq(assessments.patientId, this.patientId)
          )
        )
        .where(and(...filters))
        .orderBy(desc(attachments.createdAt)),
      async (row) => ({
        attachmentId: row.id,
        name: (await this.scrub(row.originalName)) ?? row.originalName,
        mime: row.detectedMime,
        sizeBytes: row.sizeBytes,
        description: await this.scrub(row.description),
        assessmentId: row.assessmentId,
        assessmentDate: row.assessmentDate !== null ? formatIsoDate(row.assessmentDate) : null
      })
    )
  }

  /** Metadados do anexo, para o orquestrador decidir como enviá-lo (§10.6). */
  async getAttachmentForReading(attachmentId: string): Promise<{
    sha256: string
    extension: string
    mime: string
    sizeBytes: number
    name: string
  }> {
    await this.assertOwnedAttachment(attachmentId)

    const row = await first(
      this.handle.db
        .select()
        .from(attachments)
        .where(and(eq(attachments.id, attachmentId), eq(attachments.patientId, this.patientId)))
    )

    if (!row) throw new ScopeViolationError('attachment', attachmentId)

    return {
      sha256: row.sha256,
      extension: row.extension,
      mime: row.detectedMime,
      sizeBytes: row.sizeBytes,
      name: row.originalName
    }
  }

  async listTranscriptions(): Promise<unknown[]> {
    const found = await this.handle.db
      .select()
      .from(transcriptions)
      .where(and(eq(transcriptions.patientId, this.patientId), eq(transcriptions.status, 'ready')))
      .orderBy(desc(transcriptions.createdAt))

    return await inOrder(found, async (row) => ({
      transcricaoId: row.id,
      titulo: (await this.scrub(row.title)) ?? row.title,
      avaliacaoId: row.assessmentId,
      data: formatIsoDate(row.createdAt.slice(0, 10)),
      duracaoMinutos: row.durationSeconds === null ? null : Math.round(row.durationSeconds / 60),
      simulada: row.simulated
    }))
  }

  async readTranscription(id: string): Promise<{ titulo: string; texto: string }> {
    const row = await first(
      this.handle.db
        .select()
        .from(transcriptions)
        .where(and(eq(transcriptions.id, id), eq(transcriptions.patientId, this.patientId)))
    )
    if (!row) throw new ScopeViolationError('transcription', id)

    const segments = JSON.parse(row.segmentsJson) as TranscriptSegment[]
    const speakers = JSON.parse(row.speakersJson) as Record<string, string>
    const text = transcriptToText(segments, speakers)
    return {
      titulo: (await this.scrub(row.title)) ?? row.title,
      texto: (await this.scrub(text)) ?? ''
    }
  }

  /**
   * Faixas de classificação — dado de CATÁLOGO, não clínico.
   *
   * É a única leitura sem filtro por paciente, e de propósito: a tabela de
   * faixas de um instrumento não pertence a nenhum prontuário. Nada aqui revela
   * quem foi avaliado, nem com que resultado.
   *
   * A herança (§4.6) é resolvida antes da consulta: sem isso o modelo leria
   * "este subteste não tem faixas" sobre um subteste que classifica muito bem,
   * pelas faixas do teste pai.
   */
  async getClassificationRanges(
    instrumentId: string,
    scoreType: string
  ): Promise<{ classification: string; min: number; max: number; color: string }[]> {
    return await this.handle.db
      .select({
        classification: classificationRanges.classificationName,
        min: classificationRanges.minValue,
        max: classificationRanges.maxValue,
        color: colors.name
      })
      .from(classificationRanges)
      .innerJoin(colors, eq(colors.id, classificationRanges.colorId))
      .where(
        and(
          eq(classificationRanges.instrumentId, await rangeOwnerOf(this.handle, instrumentId)),
          eq(classificationRanges.scoreType, scoreType)
        )
      )
      .orderBy(classificationRanges.minValue)
  }

  /** IDs de instrumentos usados por este paciente — para o modelo não chutar. */
  async listUsedInstruments(): Promise<
    { instrumentId: string; name: string; scoreTypes: string[] }[]
  > {
    const rows = await this.handle.db
      .select({
        instrumentId: assessmentResults.instrumentId,
        name: instruments.name,
        scoreType: assessmentResults.scoreType
      })
      .from(assessmentResults)
      .innerJoin(assessments, eq(assessments.id, assessmentResults.assessmentId))
      .innerJoin(instruments, eq(instruments.id, assessmentResults.instrumentId))
      .where(eq(assessments.patientId, this.patientId))

    const byInstrument = new Map<string, { name: string; scoreTypes: Set<string> }>()
    for (const row of rows) {
      const entry = byInstrument.get(row.instrumentId) ?? {
        name: row.name,
        scoreTypes: new Set<string>()
      }
      entry.scoreTypes.add(row.scoreType)
      byInstrument.set(row.instrumentId, entry)
    }

    return [...byInstrument.entries()].map(([instrumentId, entry]) => ({
      instrumentId,
      name: entry.name,
      scoreTypes: [...entry.scoreTypes]
    }))
  }

  /**
   * Busca no catálogo de instrumentos — dado de CATÁLOGO, não clínico.
   *
   * Como `getClassificationRanges`, não filtra por paciente, e de propósito: é o
   * que permite ao modelo mapear o teste de um PDF anexado a um instrumento que
   * este paciente ainda não fez. Nada aqui revela quem foi avaliado.
   */
  async searchInstruments(term: string | null): Promise<
    {
      instrumentId: string
      nome: string
      sigla: string | null
      instrumentoPai: string | null
      instrumentoPaiId: string | null
      funcaoCognitiva: string | null
      funcaoCognitivaId: string | null
      funcaoHerdada: boolean
      funcoesSecundarias: { id: string; nome: string }[]
      idadeMin: number | null
      idadeMax: number | null
      referencia: string | null
      tiposEscoreComFaixa: string[]
    }[]
  > {
    const rows = await this.handle.db
      .select({
        id: instruments.id,
        parentId: instruments.parentId,
        name: instruments.name,
        acronym: instruments.acronym,
        minAgeYears: instruments.minAgeYears,
        maxAgeYears: instruments.maxAgeYears,
        reference: instruments.reference
      })
      .from(instruments)
      .orderBy(instruments.order, instruments.name)
    const resolve = await loadFunctionResolver(this.handle)

    const names = new Map(rows.map((row) => [row.id, row.name]))
    const needle = term === null ? '' : normalizeForSearch(term)

    const matches = rows
      .filter((row) => {
        if (needle === '') return true
        const parent = row.parentId === null ? '' : (names.get(row.parentId) ?? '')
        return normalizeForSearch(`${row.name} ${row.acronym ?? ''} ${parent}`).includes(needle)
      })
      .slice(0, MAX_INSTRUMENT_MATCHES)

    // Por instrumento PEDIDO, com a herança já resolvida: o subteste que usa as
    // faixas do pai precisa aparecer como classificável, senão o modelo desiste
    // de propor um tipo de escore para ele.
    const typesByInstrument = new Map<string, Set<string>>()
    if (matches.length > 0) {
      for (const range of await listResolvedRangesForInstruments(
        this.handle,
        matches.map((row) => row.id)
      )) {
        const types = typesByInstrument.get(range.instrumentId) ?? new Set<string>()
        types.add(range.scoreType)
        typesByInstrument.set(range.instrumentId, types)
      }
    }

    return matches.map((row) => ({
      instrumentId: row.id,
      nome: row.name,
      sigla: row.acronym,
      instrumentoPai: row.parentId === null ? null : (names.get(row.parentId) ?? null),
      instrumentoPaiId: row.parentId,
      ...functionFields(resolve(row.id)),
      idadeMin: row.minAgeYears,
      idadeMax: row.maxAgeYears,
      referencia: row.reference,
      tiposEscoreComFaixa: [...(typesByInstrument.get(row.id) ?? [])]
    }))
  }

  /**
   * Árvore de funções cognitivas — dado de CATÁLOGO, como `searchInstruments`.
   * Dá ao modelo os IDs para vincular instrumentos e para propor edições.
   */
  async listCognitiveFunctions(): Promise<
    {
      funcaoId: string
      nome: string
      descricao: string | null
      funcaoPaiId: string | null
      funcaoPai: string | null
    }[]
  > {
    const rows = await this.handle.db
      .select({
        id: cognitiveFunctions.id,
        parentId: cognitiveFunctions.parentId,
        name: cognitiveFunctions.name,
        description: cognitiveFunctions.description
      })
      .from(cognitiveFunctions)
      .orderBy(cognitiveFunctions.order, cognitiveFunctions.name)

    const names = new Map(rows.map((row) => [row.id, row.name]))
    return rows.map((row) => ({
      funcaoId: row.id,
      nome: row.name,
      descricao: row.description,
      funcaoPaiId: row.parentId,
      funcaoPai: row.parentId === null ? null : (names.get(row.parentId) ?? null)
    }))
  }

  /** Nome real do paciente — só para uso local no processo principal. */
  async patientFullNameForLocalUse(): Promise<string> {
    const row = await first(
      this.handle.db
        .select({ fullName: patients.fullName })
        .from(patients)
        .where(eq(patients.id, this.patientId))
    )
    return row?.fullName ?? ''
  }

  private async countResults(assessmentId: string): Promise<number> {
    const found = await rows<{ total: number }>(
      this.handle,
      sql`SELECT count(*)::int AS total
            FROM assessment_results r
            JOIN assessments a ON a.id = r.assessment_id
           WHERE r.assessment_id = ${assessmentId} AND a.patient_id = ${this.patientId}`
    )
    return found[0]?.total ?? 0
  }

  /** Aplica a pseudonimização a texto livre quando ela está ligada (§10.3). */
  private async scrub(value: string | null): Promise<string | null> {
    if (value === null) return null
    if (!this.options.pseudonymize) return value
    return scrubText(value, await this.patientFullNameForLocalUse())
  }
}
