import { requireCaller, respond } from '../auth'
import { asUser, inDatabase } from '../db'
import { assertOwnership } from '../handlers/attachments'
import { conflict, invalid } from '../rpc'
import { recordAudit } from '../services/audit'
import { AudioError } from '../services/transcription/audio'
import { createTranscription, MAX_AUDIO_BYTES } from '../services/transcription/service'
import { targetOf } from '../target'
import { withUpload } from '../upload'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  return await respond(() =>
    asUser(caller.id, async () => {
      if (getQuery(event)['consentimento'] !== 'sim') {
        throw conflict('Confirme que as pessoas gravadas autorizaram o envio.')
      }
      const target = targetOf(event)
      await inDatabase(() => assertOwnership(target))
      return await withUpload(event, MAX_AUDIO_BYTES, async (file) => {
        try {
          const created = await createTranscription(caller.id, file, target)
          await inDatabase((handle) =>
            recordAudit(handle, {
              entity: 'transcription',
              entityId: created.id,
              action: 'create',
              summary: 'Áudio enviado para transcrição, com autorização confirmada.'
            })
          )
          return created
        } catch (error) {
          if (error instanceof AudioError) throw invalid(error.message)
          throw error
        }
      })
    })
  )
})
