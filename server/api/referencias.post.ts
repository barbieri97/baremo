import { requireCaller, respond } from '../auth'
import { asUser } from '../db'
import { indexerFor } from '../handlers/knowledge'
import { invalid } from '../rpc'
import { MAX_REFERENCE_BYTES } from '../services/knowledge/ingest'
import { withUpload } from '../upload'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  return await respond(() =>
    asUser(caller.id, () =>
      withUpload(event, MAX_REFERENCE_BYTES, async (file) => {
        const { added, rejected } = await indexerFor(caller.id).importFiles([file])
        if (!added[0]) throw invalid(rejected[0]?.reason ?? 'Não foi possível importar.')
        return added[0]
      })
    )
  )
})
