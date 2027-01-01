import { registerHandler } from '../rpc'
import { applyDesktopImport } from '../services/desktop/import'
import { registerAdminHandlers } from './admin'
import { registerAiHandlers } from './ai'
import { registerAttachmentHandlers } from './attachments'
import { registerCatalogHandlers } from './catalog'
import { registerConfigHandlers } from './config'
import { registerDocumentHandlers } from './documents'
import { registerDomainHandlers } from './domain'
import { registerKnowledgeHandlers } from './knowledge'
import { registerMaintenanceHandlers } from './maintenance'
import { registerTranscriptionHandlers } from './transcriptions'

export function registerAllHandlers(): void {
  registerAdminHandlers()
  registerAiHandlers()
  registerAttachmentHandlers()
  registerCatalogHandlers()
  registerConfigHandlers()
  registerDocumentHandlers()
  registerDomainHandlers()
  registerKnowledgeHandlers()
  registerMaintenanceHandlers()
  registerTranscriptionHandlers()
  registerHandler('desktop:apply', ({ token }, caller) => applyDesktopImport(caller.id, token), {
    transaction: false
  })
}
