/**
 * Banco do processo: migrations com o papel dono, consultas com o papel restrito.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import type { BaremoDatabase, Connection, DrizzleDb } from './gateway'
import { runAsUser } from './gateway'
import { APP_ROLE, MIGRATIONS, TARGET_SCHEMA_VERSION } from './migrations'
import * as schema from './schema'

let connection: Connection | null = null

export function setConnection(next: Connection | null): void {
  connection = next
}

export function getConnection(): Connection {
  if (connection === null) throw new Error('O banco ainda não foi inicializado.')
  return connection
}

/** Consultas de sistema (contas, ajustes, modelos). Não enxerga tabela com RLS. */
export function systemDb(): DrizzleDb {
  return getConnection().db
}

/** `DATABASE_URL` é do dono do schema; o app troca para o papel restrito. */
export async function openPostgres(url: string, max = 10): Promise<Connection> {
  await migrate(url)

  const client = postgres(url, {
    max,
    onnotice: () => undefined,
    // Toda conexão do pool já nasce sem privilégios: RLS vale desde o início.
    connection: { role: APP_ROLE }
  })
  const [who] = await client<{ bypass: boolean }[]>`
    select rolsuper or rolbypassrls as bypass from pg_roles where rolname = current_user`
  if (who?.bypass !== false) {
    await client.end()
    throw new Error('O papel do app não pode ignorar a RLS. Subida interrompida.')
  }

  return {
    db: drizzle(client, { schema }) as unknown as DrizzleDb,
    close: () => client.end({ timeout: 5 })
  }
}

async function migrate(url: string): Promise<void> {
  const client = postgres(url, { max: 1, onnotice: () => undefined })
  try {
    await client.begin(async (tx) => {
      // Dois contêineres subindo juntos não aplicam a mesma migration.
      await tx`select pg_advisory_xact_lock(7021947)`
      await tx`create table if not exists schema_migrations (
        version integer primary key, name text not null, applied_at timestamptz not null default now())`
      const applied = await tx<{ version: number }[]>`select version from schema_migrations`
      const known = new Set(applied.map((row) => row.version))
      if (Math.max(0, ...known) > TARGET_SCHEMA_VERSION) {
        throw new Error('O banco foi criado por uma versão mais nova do Baremo. Atualize o app.')
      }
      for (const migration of MIGRATIONS) {
        if (known.has(migration.version)) continue
        await tx.unsafe(migration.sql)
        await tx`insert into schema_migrations (version, name)
                 values (${migration.version}, ${migration.name})`
      }
    })
  } finally {
    await client.end({ timeout: 5 })
  }
}

// ─── Contexto da operação ────────────────────────────────────────────────────

interface OperationContext {
  readonly userId: string
  readonly handle: BaremoDatabase | null
}

const context = new AsyncLocalStorage<OperationContext>()

/** Define a conta da operação sem abrir transação (IA, PDF, uploads). */
export function asUser<T>(userId: string, operation: () => Promise<T>): Promise<T> {
  return context.run({ userId, handle: null }, operation)
}

/** Transação em nome da conta; `getDatabase()` passa a devolvê-la. */
export function withUser<T>(
  userId: string,
  operation: (handle: BaremoDatabase) => Promise<T>
): Promise<T> {
  return runAsUser(getConnection(), userId, (handle) =>
    context.run({ userId, handle }, () => operation(handle))
  )
}

export function currentUserId(): string {
  const current = context.getStore()
  if (!current) throw new Error('Operação fora do contexto de uma conta.')
  return current.userId
}

/** Transação da operação corrente. Fora de uma, falha alto. */
export function getDatabase(): BaremoDatabase {
  const handle = context.getStore()?.handle
  if (!handle) throw new Error('Operação de banco fora de withUser().')
  return handle
}

/** Transação curta da conta corrente, para operações que rodam fora de uma. */
export function inDatabase<T>(operation: (handle: BaremoDatabase) => Promise<T>): Promise<T> {
  return withUser(currentUserId(), operation)
}

export { TARGET_SCHEMA_VERSION }
export type { BaremoDatabase }
