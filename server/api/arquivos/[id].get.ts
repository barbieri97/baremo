import { requireCaller, respond } from '../../auth'
import { asUser } from '../../db'
import { disposition, sendFile } from '../../download'
import { attachmentFile } from '../../handlers/attachments'

/** Só estes abrem dentro do app; o resto é sempre baixado. */
const INLINE = /^(image\/(png|jpeg|webp)|application\/pdf|audio\/|video\/)/

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  const { path, attachment } = await respond(() =>
    asUser(caller.id, () => attachmentFile(getRouterParam(event, 'id') ?? ''))
  )
  const inline = INLINE.test(attachment.detectedMime) && getQuery(event)['baixar'] === undefined
  setResponseHeaders(event, {
    'content-type': attachment.detectedMime,
    'content-disposition': disposition(inline ? 'inline' : 'attachment', attachment.originalName),
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'"
  })
  await sendFile(event, path)
})
