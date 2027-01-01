/** Conferência do armazenamento e histórico de ações da conta. */

import { getDatabase } from '../db'
import { registerHandler } from '../rpc'
import { listAudit, recordAudit } from '../services/audit'
import { cleanupStorage, scanStorage } from '../services/attachments/maintenance'
import type { AuditAction } from '@shared/labels'

export function registerMaintenanceHandlers(): void {
  registerHandler('maintenance:scanFiles', async () => await scanStorage(getDatabase()))

  registerHandler('maintenance:cleanupFiles', async (input) => {
    const handle = getDatabase()
    const outcome = await cleanupStorage(handle, input)
    await recordAudit(handle, {
      entity: 'attachment_storage',
      entityId: null,
      action: 'delete',
      summary: `Manutenção de arquivos: ${outcome.blobsDeleted} arquivo(s) sem registro removido(s), ${outcome.referencesRemoved} registro(s) sem arquivo limpo(s).`
    })
    return outcome
  })

  registerHandler('maintenance:listAudit', async ({ limit }) =>
    (await listAudit(getDatabase(), limit)).map((entry) => ({
      ...entry,
      action: entry.action as AuditAction
    }))
  )
}
