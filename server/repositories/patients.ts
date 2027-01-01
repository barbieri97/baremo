/**
 * Pacientes (spec §4.2, §6.2).
 *
 * Arquivar é a ação padrão e reversível; excluir definitivamente é operação
 * separada, exige digitar o nome do paciente e apaga os blobs dos anexos.
 * A guarda mínima de prontuário (Res. CFP nº 001/2009) é incompatível com
 * exclusão casual.
 */

import { randomUUID } from 'node:crypto'
import { and, asc, eq, getTableColumns, ilike, isNull, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { rows, first, run } from '../db/gateway'
import type { BaremoDatabase } from '../db/gateway'
import { assessments, attachments, documents, patients } from '../db/schema'
import type { Patient, PatientInput } from '@shared/contracts/entities'
import { conflict, notFound } from '../rpc'
import { countWhere, escapeLike, nowIso, normalizeForComparison } from './helpers'
import type { Impact } from './helpers'

export type PatientListItem = Patient & {
  assessmentCount: number
  lastAssessmentDate: string | null
}

export async function listPatients(
  handle: BaremoDatabase,
  options: { query: string; includeArchived: boolean }
): Promise<PatientListItem[]> {
  const filters: SQL[] = []

  if (!options.includeArchived) {
    filters.push(isNull(patients.archivedAt))
  }

  const term = options.query.trim()
  if (term.length > 0) {
    const pattern = `%${escapeLike(term)}%`
    const matches = or(
      ilike(patients.fullName, pattern),
      ilike(patients.contact, pattern),
      ilike(patients.guardian, pattern)
    )
    if (matches) filters.push(matches)
  }

  return (await handle.db
    .select({
      ...getTableColumns(patients),
      assessmentCount: sql<number>`(select count(*)::int from assessments a
        where a.patient_id = "patients"."id" and a.archived_at is null)`,
      lastAssessmentDate: sql<string | null>`(select max(a.date) from assessments a
        where a.patient_id = "patients"."id" and a.archived_at is null)`
    })
    .from(patients)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(asc(patients.fullName))) as PatientListItem[]
}

export async function getPatient(handle: BaremoDatabase, id: string): Promise<Patient> {
  const row = await first(handle.db.select().from(patients).where(eq(patients.id, id)))
  if (!row) throw notFound('Paciente não encontrado.')
  return row as Patient
}

export async function createPatient(handle: BaremoDatabase, input: PatientInput): Promise<Patient> {
  const id = randomUUID()
  await run(
    handle.db.insert(patients).values({ id, ...input, createdAt: nowIso(), archivedAt: null })
  )
  return await getPatient(handle, id)
}

export async function updatePatient(
  handle: BaremoDatabase,
  id: string,
  input: PatientInput
): Promise<Patient> {
  const result = await run(handle.db.update(patients).set(input).where(eq(patients.id, id)))
  if (result.changes === 0) throw notFound('Paciente não encontrado.')
  return await getPatient(handle, id)
}

export async function setPatientArchived(
  handle: BaremoDatabase,
  id: string,
  archived: boolean
): Promise<Patient> {
  const result = await run(
    handle.db
      .update(patients)
      .set({ archivedAt: archived ? nowIso() : null })
      .where(eq(patients.id, id))
  )
  if (result.changes === 0) throw notFound('Paciente não encontrado.')
  return await getPatient(handle, id)
}

/** Contagem de vínculos para o modal de confirmação (§6.3). */
export async function patientImpact(handle: BaremoDatabase, id: string): Promise<Impact> {
  const patient = await getPatient(handle, id)

  return {
    label: patient.fullName,
    counts: [
      {
        entity: 'Avaliações',
        count: await countWhere(handle, assessments, eq(assessments.patientId, id))
      },
      {
        entity: 'Arquivos anexados',
        count: await countWhere(handle, attachments, eq(attachments.patientId, id))
      },
      {
        entity: 'Documentos',
        count: await countWhere(handle, documents, eq(documents.patientId, id))
      }
    ]
  }
}

export interface BlobRef {
  readonly sha256: string
  readonly extension: string
}

/**
 * Blobs que ficarão sem referência se este paciente for excluído.
 *
 * Precisa ser consultado ANTES do DELETE: depois da cascata não há como saber
 * quais arquivos eram dele. Só entram os hashes que nenhum OUTRO paciente usa —
 * o armazenamento é deduplicado (§8.3), e apagar um blob compartilhado quebraria
 * o anexo de outro prontuário.
 */
export async function orphanBlobsIfPatientDeleted(
  handle: BaremoDatabase,
  patientId: string
): Promise<BlobRef[]> {
  return await rows<BlobRef>(
    handle,
    sql`SELECT DISTINCT a.sha256 AS sha256, a.extension AS extension
          FROM attachments a
         WHERE a.patient_id = ${patientId}
           AND NOT EXISTS (
                 SELECT 1 FROM attachments b
                  WHERE b.sha256 = a.sha256
                    AND b.patient_id <> ${patientId}
               )`
  )
}

export async function deletePatient(
  handle: BaremoDatabase,
  id: string,
  confirmationName: string
): Promise<void> {
  const patient = await getPatient(handle, id)

  // A confirmação por digitação é o que separa "arquivar" de "excluir" (§6.2).
  if (normalizeForComparison(confirmationName) !== normalizeForComparison(patient.fullName)) {
    throw conflict(
      'O nome digitado não confere com o do paciente. A exclusão definitiva foi cancelada.'
    )
  }

  await run(handle.db.delete(patients).where(eq(patients.id, id)))
}
