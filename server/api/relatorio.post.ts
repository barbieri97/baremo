import { requireCaller, respond } from '../auth'
import { asUser } from '../db'
import { disposition } from '../download'
import { invalid } from '../rpc'
import { generateReport, reportRequestSchema } from '../services/report-pdf'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  return await respond(async () => {
    const input = reportRequestSchema.safeParse(await readBody(event))
    if (!input.success) throw invalid('Pedido de relatório inválido.')
    const { pdf, fileName } = await asUser(caller.id, () => generateReport(input.data))
    setResponseHeaders(event, {
      'content-type': 'application/pdf',
      'content-disposition': disposition('attachment', fileName)
    })
    return pdf
  })
})
