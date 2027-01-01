/**
 * Banco com o schema, a RLS e o papel restrito de verdade. Cada arquivo de teste
 * abre o seu.
 *
 * Sem configuração, é um Postgres em memória (PGlite). Com `TEST_DATABASE_URL`, é
 * um banco novo num servidor real: mais rápido, e é o que o CI usa.
 */

import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { vector } from '@electric-sql/pglite-pgvector'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import postgres from 'postgres'
import { openPostgres, setConnection } from '../../server/db'
import type { BaremoDatabase, Connection, DrizzleDb } from '../../server/db/gateway'
import { APP_ROLE, MIGRATIONS } from '../../server/db/migrations'
import * as schema from '../../server/db/schema'

async function openOnServer(server: string): Promise<Connection> {
  const name = `teste_${randomUUID().replaceAll('-', '')}`
  const admin = postgres(server, { max: 1, onnotice: () => undefined })
  // O papel é do servidor inteiro: dois arquivos ao mesmo tempo disputam a criação.
  await admin.unsafe(`create role ${APP_ROLE} nologin`).catch(() => undefined)
  await admin.unsafe(`create database ${name}`)
  await admin.end()
  const url = new URL(server)
  url.pathname = `/${name}`
  // Uma conexão só: os testes guardam a conta corrente na sessão.
  return await openPostgres(url.href, 1)
}

export async function openConnection(): Promise<Connection> {
  const server = process.env['TEST_DATABASE_URL']
  if (server) return await openOnServer(server)
  const client = await PGlite.create({ extensions: { vector, unaccent } })
  for (const migration of MIGRATIONS) await client.exec(migration.sql)
  await client.exec('set role baremo_app')
  return {
    db: drizzle(client, { schema }) as unknown as DrizzleDb,
    close: () => client.close()
  }
}

/** Cria a conta direto na tabela, sem dados iniciais. */
export async function addUser(connection: Connection, name = 'Conta de Teste'): Promise<string> {
  const id = randomUUID()
  await connection.db
    .insert(schema.users)
    .values({ id, name, email: `${id}@teste.local`, passwordHash: 'x' })
  return id
}

export interface TestDatabase extends BaremoDatabase {
  readonly connection: Connection
  close(): Promise<void>
}

/**
 * Em produção o `handle` já é uma transação, e `atomic` vira SAVEPOINT. Aqui ele
 * é a sessão inteira: a primeira `transaction` abre com BEGIN, as de dentro com
 * SAVEPOINT, sempre na mesma conexão.
 */
function withSavepoints(connection: Connection): DrizzleDb {
  let depth = 0
  const execute = (text: string): Promise<unknown> =>
    Promise.resolve(connection.db.execute(sql.raw(text)))
  const db: DrizzleDb = Object.create(connection.db, {
    transaction: {
      value: async <T>(operation: (tx: DrizzleDb) => Promise<T>): Promise<T> => {
        const name = `ponto_${depth++}`
        const nested = depth > 1
        await execute(nested ? `savepoint ${name}` : 'begin')
        try {
          const result = await operation(db)
          await execute(nested ? `release savepoint ${name}` : 'commit')
          return result
        } catch (error) {
          await execute(nested ? `rollback to savepoint ${name}` : 'rollback')
          throw error
        } finally {
          depth--
        }
      }
    }
  })
  return db
}

const slots = new Map<string, Promise<Connection>>()

/**
 * Banco com uma conta nova já em uso. O Postgres é reaproveitado dentro do
 * arquivo de teste; `slot` abre um segundo, para testes com duas instalações.
 */
export async function openTestDatabase(slot = 'principal'): Promise<TestDatabase> {
  let opening = slots.get(slot)
  if (!opening) {
    opening = openConnection()
    slots.set(slot, opening)
  }
  const connection = await opening
  setConnection(connection)
  const userId = await addUser(connection)
  await connection.db.execute(sql`select set_config('app.user_id', ${userId}, false)`)
  return {
    db: withSavepoints(connection),
    userId,
    connection,
    close: async () => {
      // A conta sai com tudo o que era dela; o servidor fica para o próximo teste.
      await connection.db.delete(schema.users).where(eq(schema.users.id, userId))
    }
  }
}
