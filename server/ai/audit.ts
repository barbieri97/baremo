/**
 * Auditoria do módulo de IA (spec §10.9).
 *
 * Registra o que é preciso para responder, depois, três perguntas: o que foi
 * enviado, sob que configuração, e se alguma barreira foi acionada. A coluna
 * `idRevalidationFailed` é a mais importante — é o rastro de uma tentativa de
 * acesso a registro de outro prontuário (§10.5, camada 3).
 */

import { run } from '../db/gateway'
import { randomUUID } from 'node:crypto'
import { desc } from 'drizzle-orm'
import type { BaremoDatabase } from '../db/gateway'
import { aiAudit } from '../db/schema'
import type { AiAudit } from '@shared/contracts/entities-ai'
import { nowIso } from '../repositories/helpers'

export interface AiAuditEntry {
  readonly sessionId: string | null
  readonly patientId: string | null
  readonly model: string
  readonly toolCalls: readonly { name: string; args: unknown }[]
  readonly inputTokens: number
  readonly outputTokens: number
  readonly pseudonymized: boolean
  readonly blockedBySafetyFilter: boolean
  readonly idRevalidationFailed: boolean
  readonly detail: string | null
}

export async function recordAiAudit(handle: BaremoDatabase, entry: AiAuditEntry): Promise<void> {
  await run(
    handle.db.insert(aiAudit).values({
      id: randomUUID(),
      timestamp: nowIso(),
      sessionId: entry.sessionId,
      patientId: entry.patientId,
      model: entry.model,
      toolCallsJson: JSON.stringify(entry.toolCalls),
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      pseudonymized: entry.pseudonymized,
      blockedBySafetyFilter: entry.blockedBySafetyFilter,
      idRevalidationFailed: entry.idRevalidationFailed,
      detail: entry.detail
    })
  )
}

/** Registro avulso — desligar a pseudonimização, por exemplo (§10.3). */
export async function recordAiEvent(
  handle: BaremoDatabase,
  detail: string,
  options: { pseudonymized: boolean }
): Promise<void> {
  await recordAiAudit(handle, {
    sessionId: null,
    patientId: null,
    model: '',
    toolCalls: [],
    inputTokens: 0,
    outputTokens: 0,
    pseudonymized: options.pseudonymized,
    blockedBySafetyFilter: false,
    idRevalidationFailed: false,
    detail
  })
}

export async function listAiAudit(handle: BaremoDatabase, limit: number): Promise<AiAudit[]> {
  return (await handle.db
    .select()
    .from(aiAudit)
    .orderBy(desc(aiAudit.timestamp))
    .limit(limit)) as AiAudit[]
}
