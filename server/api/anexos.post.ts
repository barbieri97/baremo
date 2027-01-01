import { requireCaller, respond } from '../auth'
import { asUser } from '../db'
import { attachUpload } from '../handlers/attachments'
import { MAX_FILE_BYTES } from '../services/attachments/ingest'
import { targetOf } from '../target'
import { withUpload } from '../upload'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  return await respond(() =>
    asUser(caller.id, () =>
      withUpload(event, MAX_FILE_BYTES, (file) => attachUpload(file, targetOf(event)))
    )
  )
})
