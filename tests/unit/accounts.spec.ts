/** Contas: primeiro admin, último admin, bloqueio e redefinição de senha. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openConnection } from '../helpers/db'
import { setConnection, systemDb } from '../../server/db'
import type { Connection } from '../../server/db/gateway'
import { users } from '../../server/db/schema'
import { setEnv } from '../../server/env'
import type { Caller } from '../../server/rpc'
import * as accounts from '../../server/services/accounts'

const PASSWORD = 'senha-de-teste'
let connection: Connection
let directory: string
let admin: Caller
let userId: string

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-contas-'))
  setEnv({
    databaseUrl: '',
    dataDir: directory,
    secret: 'x'.repeat(40),
    gatewayBaseUrl: undefined,
    gatewayModelsUrl: '',
    transcriptionMode: 'simulada'
  })
  connection = await openConnection()
  setConnection(connection)
})

afterAll(async () => {
  setConnection(null)
  await connection.close()
  setEnv(null)
  rmSync(directory, { recursive: true, force: true })
})

describe('contas', () => {
  it('dois primeiros cadastros ao mesmo tempo geram um admin só', async () => {
    await Promise.all(
      ['ana', 'bia'].map((name) =>
        accounts.register({ name, email: `${name}@teste.local`, password: PASSWORD })
      )
    )
    const found = await systemDb().select().from(users)
    expect(found.map((user) => user.role).sort()).toEqual(['admin', 'user'])

    const first = found.find((user) => user.role === 'admin')!
    admin = { id: first.id, name: first.name, role: 'admin', mustChangePassword: false }
    userId = found.find((user) => user.role === 'user')!.id
  })

  it('recusa e-mail repetido, senha errada e conta inexistente', async () => {
    const again = { name: 'Ana', email: 'ana@teste.local', password: PASSWORD }
    await expect(accounts.register(again)).rejects.toThrow(/já existe/i)
    await expect(accounts.authenticate('ana@teste.local', 'errada')).rejects.toThrow(/incorretos/)
    await expect(accounts.authenticate('x@teste.local', PASSWORD)).rejects.toThrow(/incorretos/)
  })

  it('cadastro fechado recusa contas novas', async () => {
    await accounts.saveRegistrationOpen(false, admin)
    await expect(
      accounts.register({ name: 'Caio', email: 'caio@teste.local', password: PASSWORD })
    ).rejects.toThrow(/fechado/)
    await accounts.saveRegistrationOpen(true, admin)
  })

  it('o último admin não é rebaixado, e ninguém bloqueia a si mesmo', async () => {
    await expect(accounts.setRole(admin.id, 'user', admin)).rejects.toThrow(/única conta/)
    await expect(accounts.setStatus(admin.id, 'blocked', admin)).rejects.toThrow(/própria/)
  })

  it('redefinir derruba as sessões, exige troca e a troca libera', async () => {
    const before = await accounts.authenticate(
      (await accounts.listUsers()).find((user) => user.id === userId)!.email,
      PASSWORD
    )
    const temporary = await accounts.resetPassword(userId, admin)

    expect(await accounts.activeUser(userId, before.sessionVersion)).toBeNull()
    await expect(accounts.authenticate(before.email, PASSWORD)).rejects.toThrow()

    const signedIn = await accounts.authenticate(before.email, temporary)
    expect(signedIn.mustChangePassword).toBe(true)
    expect(signedIn.passwordResetAt).not.toBeNull()

    const changed = await accounts.changePassword(userId, temporary, 'outra-senha-boa')
    expect(changed).toMatchObject({ mustChangePassword: false, passwordResetAt: null })
    expect((await accounts.listAdminLog())[0]?.summary).toContain('redefinida')
  })

  it('bloquear derruba a sessão aberta na hora', async () => {
    const [row] = (await systemDb().select().from(users)).filter((user) => user.id === userId)
    expect(await accounts.activeUser(userId, row!.sessionVersion)).not.toBeNull()
    await accounts.setStatus(userId, 'blocked', admin)
    expect(await accounts.activeUser(userId, row!.sessionVersion)).toBeNull()
    await expect(accounts.authenticate(row!.email, 'outra-senha-boa')).rejects.toThrow(/bloqueada/)
  })

  it('excluir confere o e-mail e apaga a conta', async () => {
    await expect(accounts.deleteUser(userId, 'errado', admin)).rejects.toThrow(/não confere/)
    const target = (await accounts.listUsers()).find((user) => user.id === userId)!
    await accounts.deleteUser(userId, target.email, admin)
    expect((await accounts.listUsers()).map((user) => user.id)).toEqual([admin.id])
  })
})
