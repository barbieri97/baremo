/**
 * Contas e administração. O admin cuida de cadastros e vê números; nenhuma
 * função daqui devolve dado de paciente, e a RLS não abre exceção para ele.
 */

import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { and, asc, count, desc, eq, ne, sql } from 'drizzle-orm'
import { systemDb, withUser } from '../db'
import { first, rows } from '../db/gateway'
import type { DrizzleDb } from '../db/gateway'
import { adminLog, attachments, patients, systemSettings, users } from '../db/schema'
import { seedIfEmpty } from '../db/seed'
import { seedTemplatesIfEmpty } from '../db/seed-templates'
import { hashPassword, temporaryPassword, verifyPassword } from '../password'
import { userDir } from '../paths'
import { countWhere, inOrder, nowIso } from '../repositories/helpers'
import { conflict, forbidden, invalid, notFound } from '../rpc'
import type { Caller } from '../rpc'
import type { Account, ManagedUser } from '@shared/contracts/account'

type UserRow = typeof users.$inferSelect
const REGISTRATION = 'registration_open'

/** Serializa o que depende de contar contas: primeiro cadastro e último admin. */
function withAccountLock<T>(operation: (db: DrizzleDb) => Promise<T>): Promise<T> {
  return systemDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7021948)`)
    return operation(tx as unknown as DrizzleDb)
  })
}

export function toAccount(row: UserRow): Account {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role === 'admin' ? 'admin' : 'user',
    mustChangePassword: row.mustChangePassword,
    passwordResetAt: row.passwordResetAt
  }
}

export async function registrationState(): Promise<{ open: boolean; firstAccount: boolean }> {
  const [row] = await systemDb().select({ total: count() }).from(users)
  const firstAccount = (row?.total ?? 0) === 0
  return { open: firstAccount || (await registrationOpen(systemDb())), firstAccount }
}

async function registrationOpen(db: DrizzleDb): Promise<boolean> {
  const row = await first(
    db.select().from(systemSettings).where(eq(systemSettings.key, REGISTRATION))
  )
  return row?.value !== 'false'
}

export async function saveRegistrationOpen(open: boolean, actor: Caller): Promise<void> {
  const value = String(open)
  await systemDb()
    .insert(systemSettings)
    .values({ key: REGISTRATION, value })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value } })
  await log(systemDb(), actor.name, open ? 'Cadastro aberto.' : 'Cadastro fechado.')
}

/** O primeiro cadastro vira admin; a trava impede que dois virem ao mesmo tempo. */
export async function register(input: {
  name: string
  email: string
  password: string
}): Promise<UserRow> {
  const passwordHash = await hashPassword(input.password)
  const created = await withAccountLock(async (db) => {
    const [total] = await db.select({ value: count() }).from(users)
    const isFirst = (total?.value ?? 0) === 0
    if (!isFirst && !(await registrationOpen(db))) {
      throw forbidden('O cadastro está fechado. Fale com o administrador.')
    }
    if (await first(db.select({ id: users.id }).from(users).where(eq(users.email, input.email)))) {
      throw conflict('Já existe uma conta com este e-mail.')
    }
    const [row] = await db
      .insert(users)
      .values({
        id: randomUUID(),
        name: input.name,
        email: input.email,
        passwordHash,
        role: isFirst ? 'admin' : 'user',
        lastLoginAt: nowIso()
      })
      .returning()
    return row!
  })
  await withUser(created.id, async (handle) => {
    await seedIfEmpty(handle)
    await seedTemplatesIfEmpty(handle)
  })
  return created
}

let decoy: Promise<string> | null = null

export async function authenticate(email: string, password: string): Promise<UserRow> {
  const row = await first(systemDb().select().from(users).where(eq(users.email, email)))
  // Conta inexistente custa o mesmo tempo que senha errada.
  decoy ??= hashPassword(randomUUID())
  const valid = await verifyPassword(password, row?.passwordHash ?? (await decoy))
  if (!row || !valid) throw invalid('E-mail ou senha incorretos.')
  if (row.status !== 'active') {
    throw forbidden('Esta conta está bloqueada. Fale com o administrador.')
  }
  await systemDb().update(users).set({ lastLoginAt: nowIso() }).where(eq(users.id, row.id))
  return row
}

/** Conta da sessão, se ela ainda vale: bloqueio e troca de senha derrubam na hora. */
export async function activeUser(id: string, sessionVersion: number): Promise<UserRow | null> {
  const row = await first(systemDb().select().from(users).where(eq(users.id, id)))
  return row && row.status === 'active' && row.sessionVersion === sessionVersion ? row : null
}

export async function changePassword(
  id: string,
  currentPassword: string,
  newPassword: string
): Promise<UserRow> {
  const row = await requireUser(systemDb(), id)
  if (!(await verifyPassword(currentPassword, row.passwordHash))) {
    throw invalid('A senha atual está incorreta.')
  }
  if (currentPassword === newPassword) throw invalid('Escolha uma senha diferente da atual.')
  const [updated] = await systemDb()
    .update(users)
    .set({
      passwordHash: await hashPassword(newPassword),
      mustChangePassword: false,
      passwordResetAt: null,
      sessionVersion: sql`${users.sessionVersion} + 1`
    })
    .where(eq(users.id, id))
    .returning()
  return updated!
}

// ─── Administração ───────────────────────────────────────────────────────────

/** Contagens feitas em nome de cada conta: só os totais saem daqui. */
export async function listUsers(): Promise<ManagedUser[]> {
  const found = await systemDb().select().from(users).orderBy(asc(users.createdAt))
  return await inOrder(found, (row) =>
    withUser(row.id, async (handle) => {
      const [size] = await rows<{ total: string }>(
        handle,
        sql`select coalesce(sum(size_bytes), 0)::text as total from ${attachments}`
      )
      return {
        id: row.id,
        name: row.name,
        email: row.email,
        role: row.role as ManagedUser['role'],
        status: row.status as ManagedUser['status'],
        mustChangePassword: row.mustChangePassword,
        createdAt: row.createdAt,
        lastLoginAt: row.lastLoginAt,
        patientCount: await countWhere(handle, patients),
        storageBytes: Number(size?.total ?? 0)
      }
    })
  )
}

export async function setStatus(
  id: string,
  status: ManagedUser['status'],
  actor: Caller
): Promise<void> {
  if (id === actor.id) throw conflict('Você não pode bloquear a própria conta.')
  await withAccountLock(async (db) => {
    const row = await requireUser(db, id)
    if (status === 'blocked') await assertAnotherAdmin(db, row)
    await db
      .update(users)
      .set({ status, sessionVersion: sql`${users.sessionVersion} + 1` })
      .where(eq(users.id, id))
    await log(
      db,
      actor.name,
      status === 'blocked' ? `Conta ${row.email} bloqueada.` : `Conta ${row.email} desbloqueada.`
    )
  })
}

export async function setRole(id: string, role: ManagedUser['role'], actor: Caller): Promise<void> {
  await withAccountLock(async (db) => {
    const row = await requireUser(db, id)
    if (role === 'user') await assertAnotherAdmin(db, row)
    await db.update(users).set({ role }).where(eq(users.id, id))
    await log(
      db,
      actor.name,
      role === 'admin'
        ? `Conta ${row.email} promovida a administrador.`
        : `Conta ${row.email} deixou de ser administrador.`
    )
  })
}

export async function resetPassword(id: string, actor: Caller): Promise<string> {
  if (id === actor.id) throw conflict('Para a sua própria conta, use "Trocar senha".')
  const password = temporaryPassword()
  const passwordHash = await hashPassword(password)
  const row = await requireUser(systemDb(), id)
  await systemDb()
    .update(users)
    .set({
      passwordHash,
      mustChangePassword: true,
      passwordResetAt: nowIso(),
      sessionVersion: sql`${users.sessionVersion} + 1`
    })
    .where(eq(users.id, id))
  await log(systemDb(), actor.name, `Senha de ${row.email} redefinida.`)
  return password
}

export async function deleteUser(
  id: string,
  confirmationEmail: string,
  actor: Caller
): Promise<void> {
  if (id === actor.id) throw conflict('Você não pode excluir a própria conta.')
  await withAccountLock(async (db) => {
    const row = await requireUser(db, id)
    if (confirmationEmail.trim().toLowerCase() !== row.email) {
      throw conflict('O e-mail digitado não confere com o da conta.')
    }
    await assertAnotherAdmin(db, row)
    await db.delete(users).where(eq(users.id, id))
    await log(db, actor.name, `Conta ${row.email} excluída com todos os dados.`)
  })
  await rm(userDir(id), { recursive: true, force: true })
}

export async function listAdminLog(): Promise<(typeof adminLog.$inferSelect)[]> {
  return await systemDb().select().from(adminLog).orderBy(desc(adminLog.timestamp)).limit(200)
}

export async function logAdminAction(db: DrizzleDb, actor: Caller, summary: string): Promise<void> {
  await log(db, actor.name, summary)
}

async function requireUser(db: DrizzleDb, id: string): Promise<UserRow> {
  const row = await first(db.select().from(users).where(eq(users.id, id)))
  if (!row) throw notFound('Conta não encontrada.')
  return row
}

async function assertAnotherAdmin(db: DrizzleDb, row: UserRow): Promise<void> {
  if (row.role !== 'admin' || row.status !== 'active') return
  const [others] = await db
    .select({ value: count() })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.status, 'active'), ne(users.id, row.id)))
  if ((others?.value ?? 0) === 0) {
    throw conflict('Esta é a única conta de administrador ativa. Promova outra antes.')
  }
}

async function log(db: DrizzleDb, actorName: string, summary: string): Promise<void> {
  await db.insert(adminLog).values({ id: randomUUID(), actorName, summary })
}
