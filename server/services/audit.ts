/**
 * Log de auditoria (spec §4.12).
 *
 * Registra operações destrutivas e exportações. Não versiona conteúdo — para
 * isso existe `document_versions`.
 */

import { run } from '../db/gateway'
import { randomUUID } from 'node:crypto'
import { desc } from 'drizzle-orm'
import type { BaremoDatabase } from '../db/gateway'
import { auditLog } from '../db/schema'
import type { AuditAction } from '@shared/labels'

export async function recordAudit(
  handle: BaremoDatabase,
  entry: {
    entity: string
    entityId: string | null
    action: AuditAction
    summary: string
  }
): Promise<void> {
  await run(
    handle.db.insert(auditLog).values({
      id: randomUUID(),
      entity: entry.entity,
      entityId: entry.entityId,
      action: entry.action,
      summary: entry.summary.slice(0, 1000)
    })
  )
}

export async function listAudit(
  handle: BaremoDatabase,
  limit: number
): Promise<(typeof auditLog.$inferSelect)[]> {
  return await handle.db.select().from(auditLog).orderBy(desc(auditLog.timestamp)).limit(limit)
}
