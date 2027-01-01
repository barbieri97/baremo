/**
 * Acesso ao Postgres.
 *
 * `BaremoDatabase` é sempre uma transação já aberta em nome de UMA conta: quem
 * a recebe não tem como consultar dados de outra, porque as políticas de RLS
 * leem `app.user_id`, definido aqui e em nenhum outro lugar.
 */

import { sql } from 'drizzle-orm'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type * as schema from './schema'

export type DrizzleDb = PgDatabase<PgQueryResultHKT, typeof schema>

export interface BaremoDatabase {
  readonly db: DrizzleDb
  readonly userId: string
}

/** Conexão do processo, com o papel sem `BYPASSRLS`. */
export interface Connection {
  readonly db: DrizzleDb
  close(): Promise<void>
}

/** Abre uma transação em nome da conta. Nada de rede externa aqui dentro. */
export function runAsUser<T>(
  connection: Connection,
  userId: string,
  operation: (handle: BaremoDatabase) => Promise<T>
): Promise<T> {
  return connection.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`)
    return operation({ db: tx as unknown as DrizzleDb, userId })
  })
}

/** Tudo ou nada dentro da operação corrente (SAVEPOINT). */
export function atomic<T>(handle: BaremoDatabase, operation: () => Promise<T>): Promise<T> {
  return handle.db.transaction(() => operation())
}

/** Primeira linha ou `undefined`. */
export async function first<T>(query: PromiseLike<T[]>): Promise<T | undefined> {
  return (await query)[0]
}

/** SQL cru: normaliza o retorno dos dois drivers (postgres.js e PGlite). */
export async function rows<T>(
  handle: { readonly db: DrizzleDb },
  query: Parameters<DrizzleDb['execute']>[0]
): Promise<T[]> {
  const result = (await handle.db.execute(query)) as unknown
  return Array.isArray(result) ? ([...result] as T[]) : (result as { rows: T[] }).rows
}

/** Executa escrita e devolve quantas linhas mudaram, igual nos dois drivers. */
export async function run(query: PromiseLike<unknown>): Promise<{ changes: number }> {
  const result = (await query) as { count?: number | null; affectedRows?: number }
  return { changes: result.count ?? result.affectedRows ?? 0 }
}

/** Prepara um bloco tudo-ou-nada; só roda quando chamado. */
export function transaction<T>(
  handle: BaremoDatabase,
  operation: () => Promise<T>
): () => Promise<T> {
  return () => atomic(handle, operation)
}
