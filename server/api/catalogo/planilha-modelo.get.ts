import { requireCaller } from '../../auth'
import { disposition } from '../../download'
import { buildTemplateWorkbook } from '../../services/catalog/spreadsheet'

export default defineEventHandler(async (event) => {
  await requireCaller(event)
  setResponseHeaders(event, {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': disposition('attachment', 'catalogo-modelo-baremo.xlsx')
  })
  return await buildTemplateWorkbook()
})
