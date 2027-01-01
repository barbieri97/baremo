import { requireCaller, respond } from '../../auth'
import { asUser } from '../../db'
import { draftFromUpload } from '../../handlers/catalog'
import { withUpload } from '../../upload'

const MAX_BYTES = 50 * 1024 * 1024

/** Devolve um rascunho; nada é gravado aqui. */
export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  return await respond(() =>
    asUser(caller.id, () => withUpload(event, MAX_BYTES, (file) => draftFromUpload(file)))
  )
})
