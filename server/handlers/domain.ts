/**
 * Handlers do núcleo clínico: pacientes, árvores, faixas, avaliações e resultados.
 *
 * Os handlers são finos de propósito — resolvem o handle do banco, chamam o
 * repositório e auditam o que precisa ser auditado. A regra de negócio fica nos
 * repositórios e serviços, onde os testes a alcançam sem servidor HTTP.
 */

import { rm } from 'node:fs/promises'
import { getDatabase } from '../db'
import { blobPath } from '../paths'
import { registerHandler } from '../rpc'
import {
  createPatient,
  deletePatient,
  getPatient,
  listPatients,
  orphanBlobsIfPatientDeleted,
  patientImpact,
  setPatientArchived,
  updatePatient
} from '../repositories/patients'
import {
  cognitiveFunctionImpact,
  createCognitiveFunction,
  createInstrument,
  deleteCognitiveFunction,
  deleteInstrument,
  instrumentImpact,
  listCognitiveFunctions,
  listInstruments,
  moveCognitiveFunction,
  moveInstrument,
  updateCognitiveFunction,
  updateInstrument
} from '../repositories/trees'
import {
  detachRanges,
  listResolvedRanges,
  listResolvedRangesForInstruments,
  listResolvedScoreTypes,
  reattachRanges,
  saveRanges,
  validateDraft
} from '../repositories/classification-ranges'
import {
  assessmentImpact,
  createAssessment,
  deleteAssessment,
  deleteResult,
  getAssessment,
  listAssessmentsByPatient,
  listResults,
  previewReprocess,
  reprocessAssessment,
  saveResult,
  saveResults,
  setAssessmentArchived,
  updateAssessment
} from '../repositories/assessments'
import { createFullInstrument, duplicateInstrument } from '../services/catalog/create'
import { discardAudioOfPatient } from '../services/transcription/service'
import { recordAudit } from '../services/audit'
import { buildResultsOverview } from '../services/results-overview'

export function registerDomainHandlers(): void {
  registerPatientHandlers()
  registerTreeHandlers()
  registerClassificationHandlers()
  registerAssessmentHandlers()
}

function registerPatientHandlers(): void {
  registerHandler('patients:list', async (input) => await listPatients(getDatabase(), input))
  registerHandler('patients:get', async ({ id }) => await getPatient(getDatabase(), id))

  registerHandler('patients:create', async ({ input }) => await createPatient(getDatabase(), input))
  registerHandler(
    'patients:update',
    async ({ id, input }) => await updatePatient(getDatabase(), id, input)
  )

  registerHandler('patients:setArchived', async ({ id, archived }) => {
    const handle = getDatabase()
    const patient = await setPatientArchived(handle, id, archived)
    await recordAudit(handle, {
      entity: 'patient',
      entityId: id,
      action: 'archive',
      summary: archived
        ? `Paciente "${patient.fullName}" arquivado.`
        : `Paciente "${patient.fullName}" desarquivado.`
    })
    return patient
  })

  registerHandler('patients:impact', async ({ id }) => await patientImpact(getDatabase(), id))

  /**
   * Exclusão definitiva (§6.2): a confirmação por digitação é conferida no
   * repositório. Os blobs precisam ser listados ANTES do DELETE — depois da
   * cascata não há como saber quais eram deste paciente.
   */
  registerHandler('patients:delete', async ({ id, confirmationName }) => {
    const handle = getDatabase()
    const patient = await getPatient(handle, id)
    const orphans = await orphanBlobsIfPatientDeleted(handle, id)

    const discardAudio = await discardAudioOfPatient(handle, id)

    await deletePatient(handle, id, confirmationName)
    await discardAudio()

    for (const blob of orphans) {
      // Falha ao remover um blob não desfaz a exclusão do prontuário: a
      // varredura de manutenção (§8.3) recolhe o que sobrar.
      await rm(blobPath(blob.sha256, blob.extension), { force: true }).catch(() => undefined)
    }

    await recordAudit(handle, {
      entity: 'patient',
      entityId: id,
      action: 'delete',
      summary: `Exclusão definitiva do prontuário de "${patient.fullName}". ${orphans.length} arquivo(s) removido(s) do disco.`
    })

    return { ok: true as const }
  })
}

function registerTreeHandlers(): void {
  registerHandler(
    'cognitiveFunctions:list',
    async () => await listCognitiveFunctions(getDatabase())
  )
  registerHandler(
    'cognitiveFunctions:create',
    async ({ input }) => await createCognitiveFunction(getDatabase(), input)
  )
  registerHandler(
    'cognitiveFunctions:update',
    async ({ id, input }) => await updateCognitiveFunction(getDatabase(), id, input)
  )
  registerHandler('cognitiveFunctions:move', async ({ id, parentId, order }) => {
    await moveCognitiveFunction(getDatabase(), id, parentId, order)
    return { ok: true as const }
  })
  registerHandler(
    'cognitiveFunctions:impact',
    async ({ id }) => await cognitiveFunctionImpact(getDatabase(), id)
  )
  registerHandler('cognitiveFunctions:delete', async ({ id }) => {
    const handle = getDatabase()
    const impact = await cognitiveFunctionImpact(handle, id)
    await deleteCognitiveFunction(handle, id)
    await recordAudit(handle, {
      entity: 'cognitive_function',
      entityId: id,
      action: 'delete',
      summary: `Função cognitiva "${impact.label}" excluída.`
    })
    return { ok: true as const }
  })

  registerHandler('instruments:list', async () => await listInstruments(getDatabase()))
  registerHandler(
    'instruments:create',
    async ({ input }) => await createInstrument(getDatabase(), input)
  )
  registerHandler(
    'instruments:update',
    async ({ id, input }) => await updateInstrument(getDatabase(), id, input)
  )
  registerHandler('instruments:duplicate', ({ id }) => duplicateInstrument(getDatabase(), id))
  registerHandler('instruments:createFull', (input) => createFullInstrument(getDatabase(), input))
  registerHandler('instruments:move', async ({ id, parentId, order }) => {
    await moveInstrument(getDatabase(), id, parentId, order)
    return { ok: true as const }
  })
  registerHandler('instruments:impact', async ({ id }) => await instrumentImpact(getDatabase(), id))
  registerHandler('instruments:delete', async ({ id }) => {
    const handle = getDatabase()
    const impact = await instrumentImpact(handle, id)
    await deleteInstrument(handle, id)
    await recordAudit(handle, {
      entity: 'instrument',
      entityId: id,
      action: 'delete',
      summary: `Instrumento "${impact.label}" excluído.`
    })
    return { ok: true as const }
  })
}

function registerClassificationHandlers(): void {
  registerHandler(
    'classifications:list',
    async ({ instrumentId, scoreType }) =>
      await listResolvedRanges(getDatabase(), instrumentId, scoreType)
  )
  registerHandler(
    'classifications:listConfigured',
    async ({ instrumentId }) => await listResolvedScoreTypes(getDatabase(), instrumentId)
  )
  registerHandler(
    'classifications:listForInstruments',
    async ({ instrumentIds }) =>
      await listResolvedRangesForInstruments(getDatabase(), instrumentIds)
  )
  registerHandler('classifications:detach', async ({ instrumentId }) => {
    const handle = getDatabase()
    const origin = await detachRanges(handle, instrumentId)
    await recordAudit(handle, {
      entity: 'classification_range',
      entityId: instrumentId,
      action: 'update',
      summary:
        'Faixas personalizadas para este instrumento: ele deixou de acompanhar as faixas do instrumento pai.'
    })
    return origin
  })
  registerHandler('classifications:reattach', async ({ instrumentId }) => {
    const handle = getDatabase()
    const origin = await reattachRanges(handle, instrumentId)
    await recordAudit(handle, {
      entity: 'classification_range',
      entityId: instrumentId,
      action: 'delete',
      summary: `Faixas próprias descartadas: o instrumento voltou a herdar as faixas de ${origin.ownerName}. Resultados já gravados não foram reclassificados.`
    })
    return origin
  })
  registerHandler('classifications:validate', ({ scoreType, ranges }) =>
    validateDraft(scoreType, ranges).map((issue) => ({
      code: issue.code,
      message: issue.message,
      rangeIds: [...issue.rangeIds]
    }))
  )
  registerHandler('classifications:save', async ({ instrumentId, scoreType, ranges }) => {
    const handle = getDatabase()
    const saved = await saveRanges(handle, instrumentId, scoreType, ranges)
    await recordAudit(handle, {
      entity: 'classification_range',
      entityId: instrumentId,
      action: 'update',
      summary: `Faixas de ${scoreType} atualizadas (${saved.length} faixa(s)). Resultados já gravados não foram reclassificados.`
    })
    return saved
  })
}

function registerAssessmentHandlers(): void {
  registerHandler(
    'assessments:listByPatient',
    async ({ patientId, includeArchived }) =>
      await listAssessmentsByPatient(getDatabase(), patientId, includeArchived)
  )
  registerHandler('assessments:get', async ({ id }) => await getAssessment(getDatabase(), id))
  registerHandler(
    'assessments:create',
    async ({ input }) => await createAssessment(getDatabase(), input)
  )
  registerHandler(
    'assessments:update',
    async ({ id, input }) => await updateAssessment(getDatabase(), id, input)
  )
  registerHandler('assessments:setArchived', async ({ id, archived }) => {
    const handle = getDatabase()
    const assessment = await setAssessmentArchived(handle, id, archived)
    await recordAudit(handle, {
      entity: 'assessment',
      entityId: id,
      action: 'archive',
      summary: archived ? 'Avaliação arquivada.' : 'Avaliação desarquivada.'
    })
    return assessment
  })
  registerHandler('assessments:impact', async ({ id }) => await assessmentImpact(getDatabase(), id))
  registerHandler('assessments:delete', async ({ id }) => {
    const handle = getDatabase()
    const assessment = await getAssessment(handle, id)
    await deleteAssessment(handle, id)
    await recordAudit(handle, {
      entity: 'assessment',
      entityId: id,
      action: 'delete',
      summary: `Avaliação de ${assessment.date} excluída definitivamente.`
    })
    return { ok: true as const }
  })

  registerHandler(
    'results:listByAssessment',
    async ({ assessmentId }) => await listResults(getDatabase(), assessmentId)
  )
  registerHandler(
    'results:save',
    async ({ id, input }) => await saveResult(getDatabase(), id, input)
  )
  registerHandler(
    'results:saveMany',
    async ({ assessmentId, items }) => await saveResults(getDatabase(), assessmentId, items)
  )
  registerHandler('results:delete', async ({ id }) => {
    await deleteResult(getDatabase(), id)
    return { ok: true as const }
  })

  registerHandler(
    'results:overview',
    async ({ assessmentId, comparisonAssessmentIds }) =>
      await buildResultsOverview(getDatabase(), assessmentId, comparisonAssessmentIds)
  )

  registerHandler('results:reprocessPreview', async ({ assessmentId }) =>
    (await previewReprocess(getDatabase(), assessmentId)).map((change) => ({ ...change }))
  )

  // ADR-004: reprocessar é ação explícita e auditada, nunca efeito colateral de
  // editar uma tabela de faixas.
  registerHandler('results:reprocess', async ({ assessmentId }) => {
    const handle = getDatabase()
    const outcome = await reprocessAssessment(handle, assessmentId)
    await recordAudit(handle, {
      entity: 'assessment',
      entityId: assessmentId,
      action: 'update',
      summary: `Classificações reprocessadas: ${outcome.updated} atualizada(s), ${outcome.unchanged} inalterada(s), ${outcome.unresolved} sem faixa correspondente.`
    })
    return outcome
  })
}
