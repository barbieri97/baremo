import { requireCaller, respond } from '../auth'
import { asUser } from '../db'
import { MAX_DESKTOP_BYTES, stageDesktopImport } from '../services/desktop/import'
import { withUpload } from '../upload'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  return await respond(() =>
    asUser(caller.id, () =>
      withUpload(event, MAX_DESKTOP_BYTES, (file) => stageDesktopImport(caller.id, file))
    )
  )
})
