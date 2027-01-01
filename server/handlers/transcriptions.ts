/** Transcrições de áudio. O envio tem rota própria. */

import { getDatabase } from '../db'
import { conflict, registerHandler } from '../rpc'
import { createDocument, saveContent } from '../repositories/documents'
import { recordAudit } from '../services/audit'
import {
  deleteTranscription,
  getTranscription,
  listTranscriptions,
  retryTranscription,
  updateTranscription
} from '../services/transcription/service'
import { speakerLabel } from '@shared/contracts/transcription'
import { formatTimestamp } from '@shared/domain/transcript'

export function registerTranscriptionHandlers(): void {
  registerHandler('transcriptions:list', ({ patientId, assessmentId }) =>
    listTranscriptions(getDatabase(), patientId, assessmentId)
  )
  registerHandler('transcriptions:get', ({ id }) => getTranscription(getDatabase(), id))
  registerHandler('transcriptions:update', (input) => updateTranscription(getDatabase(), input))
  registerHandler('transcriptions:retry', ({ id }, caller) => retryTranscription(caller.id, id), {
    transaction: false
  })
  registerHandler('transcriptions:delete', async ({ id }) => {
    const handle = getDatabase()
    const { title } = await getTranscription(handle, id)
    await deleteTranscription(handle, id)
    await recordAudit(handle, {
      entity: 'transcription',
      entityId: id,
      action: 'delete',
      summary: `Transcrição "${title}" excluída.`
    })
    return { ok: true as const }
  })

  registerHandler('transcriptions:createDocument', async ({ id }) => {
    const handle = getDatabase()
    const source = await getTranscription(handle, id)
    if (source.status !== 'ready') throw conflict('A transcrição ainda não terminou.')

    const document = await createDocument(handle, {
      patientId: source.patientId,
      assessmentId: source.assessmentId,
      type: 'other',
      title: source.title,
      templateId: null
    })
    await saveContent(handle, document.id, {
      type: 'doc',
      content: source.segments.map((segment) => ({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            marks: [{ type: 'bold' }],
            text: `${speakerLabel(source.speakers, segment.speaker)} (${formatTimestamp(segment.start)}): `
          },
          { type: 'text', text: segment.text || ' ' }
        ]
      }))
    })
    return document
  })
}
