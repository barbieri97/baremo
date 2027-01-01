/** Anexos. Envio e download têm rotas próprias; aqui fica o que é só registro. */

import { and, desc, eq, isNull } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { getDatabase, inDatabase } from '../db'
import { run } from '../db/gateway'
import { invalid, notFound, registerHandler } from '../rpc'
import { attachments } from '../db/schema'
import {
  attachmentById,
  ingestFiles,
  toAttachment,
  totalStoredBytes
} from '../services/attachments/ingest'
import type { IncomingFile } from '../services/attachments/ingest'
import { removeBlob, resolveBlobPath } from '../services/attachments/storage'
import { getAssessment } from '../repositories/assessments'
import { getPatient } from '../repositories/patients'
import { recordAudit } from '../services/audit'
import { countWhere, nowIso } from '../repositories/helpers'
import type { Attachment } from '@shared/contracts/entities'

/** Aviso de espaço usado; não bloqueia. */
const QUOTA_WARN_BYTES = 5 * 1024 * 1024 * 1024

export function registerAttachmentHandlers(): void {
  registerHandler('attachments:list', async ({ patientId, assessmentId, includeArchived }) => {
    const handle = getDatabase()
    const filters: SQL[] = [eq(attachments.patientId, patientId)]

    if (assessmentId !== null) filters.push(eq(attachments.assessmentId, assessmentId))
    if (!includeArchived) filters.push(isNull(attachments.archivedAt))

    return (
      await handle.db
        .select()
        .from(attachments)
        .where(and(...filters))
        .orderBy(desc(attachments.createdAt))
    ).map(toAttachment)
  })

  registerHandler('attachments:update', async ({ id, description, tags, assessmentId }) => {
    const handle = getDatabase()

    const updated = await run(
      handle.db
        .update(attachments)
        .set({ description, tags: JSON.stringify(tags), assessmentId })
        .where(eq(attachments.id, id))
    )
    if (updated.changes === 0) throw notFound('Arquivo não encontrado.')

    return await requireAttachment(id)
  })

  registerHandler('attachments:setArchived', async ({ id, archived }) => {
    const handle = getDatabase()
    const updated = await run(
      handle.db
        .update(attachments)
        .set({ archivedAt: archived ? nowIso() : null })
        .where(eq(attachments.id, id))
    )
    if (updated.changes === 0) throw notFound('Arquivo não encontrado.')
    return await requireAttachment(id)
  })

  /**
   * O blob só sai do disco quando nenhuma outra linha o referencia — o
   * armazenamento é deduplicado, e um mesmo arquivo pode estar anexado a dois
   * prontuários (§8.3).
   */
  registerHandler('attachments:delete', async ({ id }) => {
    const handle = getDatabase()
    const attachment = await requireAttachment(id)

    await run(handle.db.delete(attachments).where(eq(attachments.id, id)))

    const stillReferenced = await countWhere(
      handle,
      attachments,
      eq(attachments.sha256, attachment.sha256)
    )
    if (stillReferenced === 0) {
      await removeBlob(attachment.sha256, attachment.extension)
    }

    await recordAudit(handle, {
      entity: 'attachment',
      entityId: id,
      action: 'delete',
      summary: `Arquivo "${attachment.originalName}" excluído${stillReferenced === 0 ? ' (blob removido do disco)' : ' (blob mantido: em uso por outro registro)'}.`
    })

    return { ok: true as const }
  })

  registerHandler('attachments:quota', async () => ({
    totalBytes: await totalStoredBytes(getDatabase()),
    warnAboveBytes: QUOTA_WARN_BYTES
  }))
}

async function requireAttachment(id: string): Promise<ReturnType<typeof toAttachment>> {
  const attachment = await attachmentById(getDatabase(), id)
  if (attachment === null) throw notFound('Arquivo não encontrado.')
  return attachment
}

/** Anexa um arquivo já recebido ao prontuário. */
export async function attachUpload(
  file: IncomingFile,
  target: { patientId: string; assessmentId: string | null }
): Promise<Attachment> {
  return await inDatabase(async (handle) => {
    await assertOwnership(target)
    const { added, rejected } = await ingestFiles(handle, { ...target, files: [file] })
    const attachment = added[0]
    if (!attachment) throw invalid(rejected[0]?.reason ?? 'Não foi possível anexar o arquivo.')
    await recordAudit(handle, {
      entity: 'attachment',
      entityId: target.patientId,
      action: 'create',
      summary: `Arquivo "${attachment.originalName}" anexado ao prontuário.`
    })
    return attachment
  })
}

/** Paciente existe e a avaliação, se houver, é dele. */
export async function assertOwnership(target: {
  patientId: string
  assessmentId: string | null
}): Promise<void> {
  await getPatient(getDatabase(), target.patientId)
  if (target.assessmentId === null) return
  const assessment = await getAssessment(getDatabase(), target.assessmentId)
  if (assessment.patientId !== target.patientId) throw notFound('Avaliação não encontrada.')
}

export async function attachmentFile(
  id: string
): Promise<{ path: string; attachment: Attachment }> {
  const attachment = await inDatabase(() => requireAttachment(id))
  return { attachment, path: resolveBlobPath(attachment.sha256, attachment.extension) }
}
