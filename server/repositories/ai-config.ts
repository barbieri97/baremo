/**
 * Configuração da IA na conta. A chave fica cifrada no banco e só é aberta por
 * `resolveAiCredential`; a interface recebe apenas os quatro últimos caracteres.
 */

import { eq, sql } from 'drizzle-orm'
import { first, run } from '../db/gateway'
import type { BaremoDatabase } from '../db/gateway'
import { aiConfig, SINGLETON_ID } from '../db/schema'
import { decrypt, encrypt } from '../crypto'
import { env } from '../env'
import type { AiConfig } from '@shared/contracts/entities-ai'

type Row = typeof aiConfig.$inferSelect

function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7)
}

async function readRow(handle: BaremoDatabase): Promise<Row> {
  await run(handle.db.insert(aiConfig).values({ id: SINGLETON_ID }).onConflictDoNothing())
  return (await first(
    handle.db.select().from(aiConfig).where(eq(aiConfig.id, SINGLETON_ID))
  )) as Row
}

/** O teto é mensal: virou o mês, a leitura já devolve o contador zerado. */
export async function getAiConfig(handle: BaremoDatabase): Promise<AiConfig> {
  const row = await readRow(handle)
  const period = currentPeriod()

  return {
    enabled: row.enabled,
    model: row.model,
    transcriptionModel: row.transcriptionModel,
    transcriptionMode: env().transcriptionMode,
    hasKey: row.keyCipher !== null,
    keyHint: row.keyHint,
    pseudonymize: row.pseudonymize,
    monthlyTokenBudget: row.monthlyTokenBudget,
    tokensUsedThisMonth: row.budgetPeriod === period ? row.tokensUsedThisMonth : 0,
    budgetPeriod: period
  }
}

export async function updateAiConfig(
  handle: BaremoDatabase,
  patch: Partial<
    Pick<Row, 'enabled' | 'model' | 'transcriptionModel' | 'pseudonymize' | 'monthlyTokenBudget'>
  >
): Promise<void> {
  await readRow(handle)
  await run(handle.db.update(aiConfig).set(patch).where(eq(aiConfig.id, SINGLETON_ID)))
}

/** Grava a chave cifrada, ou apaga com `null`. */
export async function saveAiKey(handle: BaremoDatabase, key: string | null): Promise<void> {
  await readRow(handle)
  await run(
    handle.db
      .update(aiConfig)
      .set(
        key === null
          ? { keyCipher: null, keyHint: null }
          : { keyCipher: encrypt(key, handle.userId), keyHint: key.slice(-4) }
      )
      .where(eq(aiConfig.id, SINGLETON_ID))
  )
}

/**
 * Único ponto que decide com qual chave uma chamada de IA é feita. Hoje, sempre
 * a da própria conta; `null` quando não há uma utilizável.
 */
export async function resolveAiCredential(handle: BaremoDatabase): Promise<string | null> {
  const { keyCipher } = await readRow(handle)
  return keyCipher === null ? null : decrypt(keyCipher, handle.userId)
}

export async function addTokenUsage(handle: BaremoDatabase, tokens: number): Promise<void> {
  const period = currentPeriod()
  const used = Math.max(0, Math.round(tokens))
  await run(
    handle.db
      .update(aiConfig)
      .set({
        tokensUsedThisMonth: sql`case when ${aiConfig.budgetPeriod} = ${period}
          then ${aiConfig.tokensUsedThisMonth} else 0 end + ${used}::int`,
        budgetPeriod: period
      })
      .where(eq(aiConfig.id, SINGLETON_ID))
  )
}

/** Teto 0 significa sem teto. */
export function budgetExhausted(config: AiConfig): boolean {
  return config.monthlyTokenBudget > 0 && config.tokensUsedThisMonth >= config.monthlyTokenBudget
}
