/**
 * Repositório de skills do assistente: CRUD e os limites que valem tanto para as
 * configurações quanto para a tool `criar_skill`.
 */

import { run } from '../../server/db/gateway'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import type { BaremoDatabase } from '../../server/db/gateway'
import { aiSkills } from '../../server/db/schema'
import {
  deleteSkill,
  getSkillByName,
  listEnabledSkills,
  listSkills,
  saveSkill,
  setSkillEnabled,
  SkillNameTakenError,
  SkillNotFoundError
} from '../../server/repositories/ai-skills'
import {
  SKILL_CONTENT_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_NAME_MAX
} from '../../shared/contracts/entities-ai'

let handle: TestDatabase
let directory: string

const base = { name: 'devolutiva', description: 'Redigir devolutiva.', content: 'Passo 1.' }

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-skills-'))
  handle = await openTestDatabase()
})

beforeEach(async () => {
  await run(handle.db.delete(aiSkills))
})

afterAll(async () => {
  handle.close()
  rmSync(directory, { recursive: true, force: true })
})

describe('repositório de skills', () => {
  it('cria, lista, edita e exclui', async () => {
    const created = await saveSkill(handle, base, 'user')
    expect(created).toMatchObject({ ...base, enabled: true, origin: 'user' })
    expect(await listSkills(handle)).toHaveLength(1)

    const updated = await saveSkill(
      handle,
      { id: created.id, ...base, description: 'Outra descrição.' },
      'user'
    )
    expect(updated.description).toBe('Outra descrição.')
    expect(updated.id).toBe(created.id)

    await deleteSkill(handle, created.id)
    expect(await listSkills(handle)).toHaveLength(0)
    await expect((async () => await deleteSkill(handle, created.id))()).rejects.toThrow(
      SkillNotFoundError
    )
  })

  it('preserva a origem do assistente ao editar', async () => {
    const created = await saveSkill(handle, base, 'agent')
    const updated = await saveSkill(handle, { id: created.id, ...base, content: 'Novo.' }, 'user')
    expect(updated.origin).toBe('agent')
  })

  it('recusa nome duplicado com erro legível', async () => {
    await saveSkill(handle, base, 'user')
    await expect((async () => await saveSkill(handle, base, 'user'))()).rejects.toThrow(
      SkillNameTakenError
    )
    await expect((async () => await saveSkill(handle, base, 'user'))()).rejects.toThrow(
      'Já existe uma skill chamada "/devolutiva".'
    )
  })

  it('aceita renomear para o próprio nome na edição', async () => {
    const created = await saveSkill(handle, base, 'user')
    await expect(
      (async () => await saveSkill(handle, { id: created.id, ...base }, 'user'))()
    ).resolves.not.toThrow()
  })

  it.each([
    ['com espaço', 'minha skill'],
    ['com maiúscula', 'Devolutiva'],
    ['com acento', 'devolução'],
    ['com hífen no fim', 'devolutiva-'],
    ['com hífen duplo', 'a--b'],
    ['com barra', '/devolutiva'],
    ['longo demais', 'a'.repeat(SKILL_NAME_MAX + 1)]
  ])('recusa nome %s', async (_label, name) => {
    await expect(
      (async () => await saveSkill(handle, { ...base, name }, 'user'))()
    ).rejects.toThrow()
  })

  it('aplica os limites de tamanho', async () => {
    await expect(
      (async () =>
        await saveSkill(
          handle,
          { ...base, description: 'x'.repeat(SKILL_DESCRIPTION_MAX + 1) },
          'user'
        ))()
    ).rejects.toThrow()
    await expect(
      (async () =>
        await saveSkill(handle, { ...base, content: 'x'.repeat(SKILL_CONTENT_MAX + 1) }, 'user'))()
    ).rejects.toThrow()
    await expect(
      (async () => await saveSkill(handle, { ...base, description: '  ' }, 'user'))()
    ).rejects.toThrow()
    await expect(
      (async () => await saveSkill(handle, { ...base, content: '' }, 'user'))()
    ).rejects.toThrow()
    await expect(
      (async () =>
        await saveSkill(handle, { ...base, content: 'x'.repeat(SKILL_CONTENT_MAX) }, 'user'))()
    ).resolves.not.toThrow()
  })

  it('desativada some da lista de ativas e da leitura com enabledOnly', async () => {
    const created = await saveSkill(handle, base, 'user')
    await saveSkill(handle, { ...base, name: 'outra' }, 'user')

    await setSkillEnabled(handle, created.id, false)

    expect((await listEnabledSkills(handle)).map((skill) => skill.name)).toEqual(['outra'])
    expect(await getSkillByName(handle, 'devolutiva', { enabledOnly: true })).toBeNull()
    expect((await getSkillByName(handle, 'devolutiva', { enabledOnly: false }))?.enabled).toBe(
      false
    )

    await setSkillEnabled(handle, created.id, true)
    expect(await listEnabledSkills(handle)).toHaveLength(2)
  })
})
