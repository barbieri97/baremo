import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { requireCaller, respond } from '../../auth'
import { asUser, inDatabase } from '../../db'
import { disposition, sendFile } from '../../download'
import { uploadsDir } from '../../paths'
import { recordAudit } from '../../services/audit'
import { exportMedicalRecord } from '../../services/export/medical-record'
import { slug } from '../../util/slug'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  const patientId = getRouterParam(event, 'id') ?? ''
  const path = join(uploadsDir(), `${randomUUID()}.zip`)
  try {
    const { patientName } = await respond(() =>
      asUser(caller.id, async () => {
        const exported = await exportMedicalRecord(patientId, path)
        await inDatabase((handle) =>
          recordAudit(handle, {
            entity: 'patient',
            entityId: patientId,
            action: 'export',
            summary: `Prontuário de "${exported.patientName}" exportado em .zip.`
          })
        )
        return exported
      })
    )
    setResponseHeaders(event, {
      'content-type': 'application/zip',
      'content-disposition': disposition('attachment', `prontuario-${slug(patientName)}.zip`)
    })
    await sendFile(event, path)
  } finally {
    await rm(path, { force: true })
  }
})
