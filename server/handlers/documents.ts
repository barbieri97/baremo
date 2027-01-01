/**
 * Handlers de `documents:*` (spec §9).
 */

import { getDatabase } from '../db'
import { registerHandler } from '../rpc'
import {
  createDocument,
  deleteDocument,
  deleteTemplate,
  getDocument,
  getVersion,
  listDocuments,
  listTemplates,
  listVersions,
  markReviewed,
  restoreVersion,
  saveContent,
  saveTemplate,
  setStatus,
  updateMeta
} from '../repositories/documents'
import { listResults } from '../repositories/assessments'
import { getAssessment } from '../repositories/assessments'
import { computeProfile } from '../services/document-report'
import { recordAudit } from '../services/audit'
import { RESULT_STATUS_LABELS, SCORE_TYPE_SHORT_LABELS } from '@shared/labels'
import { ancestorPath } from '@shared/domain/tree'
import { listInstruments } from '../repositories/trees'

export function registerDocumentHandlers(): void {
  registerHandler(
    'documents:list',
    async ({ patientId, assessmentId }) =>
      await listDocuments(getDatabase(), patientId, assessmentId)
  )

  registerHandler('documents:get', async ({ id }) => await getDocument(getDatabase(), id))

  registerHandler('documents:create', async (input) => await createDocument(getDatabase(), input))

  registerHandler(
    'documents:saveContent',
    async ({ id, contentJson }) => await saveContent(getDatabase(), id, contentJson)
  )

  registerHandler(
    'documents:updateMeta',
    async ({ id, title, type, assessmentId }) =>
      await updateMeta(getDatabase(), id, { title, type, assessmentId })
  )

  registerHandler('documents:setStatus', async ({ id, status }) => {
    const handle = getDatabase()
    const document = await setStatus(handle, id, status)

    if (status === 'finalized') {
      await recordAudit(handle, {
        entity: 'document',
        entityId: id,
        action: 'update',
        summary: `Documento "${document.title}" finalizado.`
      })
    }

    return document
  })

  registerHandler('documents:markReviewed', async ({ id }) => {
    const handle = getDatabase()
    const document = await markReviewed(handle, id)
    await recordAudit(handle, {
      entity: 'document',
      entityId: id,
      action: 'update',
      summary: `Revisão registrada para o documento "${document.title}" (assistido por IA).`
    })
    return document
  })

  registerHandler(
    'documents:listVersions',
    async ({ documentId }) => await listVersions(getDatabase(), documentId)
  )
  registerHandler(
    'documents:getVersion',
    async ({ versionId }) => await getVersion(getDatabase(), versionId)
  )
  registerHandler(
    'documents:restoreVersion',
    async ({ documentId, versionId }) => await restoreVersion(getDatabase(), documentId, versionId)
  )

  registerHandler('documents:delete', async ({ id }) => {
    const handle = getDatabase()
    const document = await getDocument(handle, id)
    await deleteDocument(handle, id)
    await recordAudit(handle, {
      entity: 'document',
      entityId: id,
      action: 'delete',
      summary: `Documento "${document.title}" excluído.`
    })
    return { ok: true as const }
  })

  registerHandler('documents:listTemplates', async () => await listTemplates(getDatabase()))
  registerHandler(
    'documents:saveTemplate',
    async (input) => await saveTemplate(getDatabase(), input)
  )
  registerHandler('documents:deleteTemplate', async ({ id }) => {
    await deleteTemplate(getDatabase(), id)
    return { ok: true as const }
  })

  /**
   * Dados do NodeView `bloco-resultados` (§9.2).
   *
   * Lidos a cada renderização, tanto na tela quanto na exportação: o JSON do
   * documento guarda só a referência à avaliação, então não existe cópia dos
   * resultados dentro do documento para divergir do banco.
   */
  registerHandler('documents:resultsBlock', async ({ assessmentId, cognitiveFunctionId }) => {
    const handle = getDatabase()
    const assessment = await getAssessment(handle, assessmentId)
    const catalog = await listInstruments(handle)

    const rows = (await listResults(handle, assessmentId))
      .filter(
        (result) =>
          cognitiveFunctionId === null || result.cognitiveFunctionId === cognitiveFunctionId
      )
      .map((result) => ({
        // Caminho completo do instrumento: num relatório, "Semelhanças" sozinho
        // não diz de qual bateria veio.
        instrumentPath: ancestorPath(catalog, result.instrumentId)
          .map((node) => node.name)
          .join(' › '),
        cognitiveFunctionName: result.cognitiveFunctionName,
        secondaryFunctionNames: result.secondaryFunctions.map((item) => item.name),
        scoreTypeLabel: SCORE_TYPE_SHORT_LABELS[result.scoreType],
        value: result.value,
        statusLabel: RESULT_STATUS_LABELS[result.status],
        classificationName: result.classificationName,
        colorHex: result.colorHex
      }))

    return { assessmentDate: assessment.date, rows }
  })

  registerHandler('documents:profileChart', async ({ assessmentId }) => ({
    points: (await computeProfile(getDatabase(), assessmentId)).map((point) => ({ ...point }))
  }))
}
