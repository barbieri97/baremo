import { requireCaller, respond } from '../../auth'
import { asUser } from '../../db'
import { disposition } from '../../download'
import { exportCatalog } from '../../handlers/catalog'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  const json = await respond(() => asUser(caller.id, exportCatalog))
  setResponseHeaders(event, {
    'content-type': 'application/json; charset=utf-8',
    'content-disposition': disposition('attachment', 'catalogo-baremo.json')
  })
  return json
})
