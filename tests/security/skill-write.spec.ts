/**
 * `criar_skill` (spec §10.7) — risco de prompt injection PERSISTENTE.
 *
 * Uma skill vale para todas as conversas de todos os pacientes. Se um PDF hostil
 * levar o modelo a pedir uma, a proposta precisa ser barrada antes de virar
 * diálogo quando estiver fora dos limites, e nunca pode ser gravada sem a
 * confirmação humana. Este arquivo verifica a primeira metade; a segunda está
 * em `tests/unit/ai-orchestrator.spec.ts`.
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
import { saveSkill } from '../../server/repositories/ai-skills'
import { previewSkillCreation } from '../../server/services/ai-skill-write'
import { toolDeclarations } from '../../server/ai/tools'
import {
  SKILL_CONTENT_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_NAME_MAX
} from '../../shared/contracts/entities-ai'

let handle: TestDatabase
let directory: string

const valid = { nome: 'devolutiva', descricao: 'Redigir devolutiva.', conteudo: 'Passo 1.' }

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-skill-write-'))
  handle = await openTestDatabase()
})

beforeEach(async () => {
  await run(handle.db.delete(aiSkills))
})

afterAll(async () => {
  handle.close()
  rmSync(directory, { recursive: true, force: true })
})

describe('criar_skill — argumentos recusados antes do diálogo', () => {
  it('aceita uma proposta válida e devolve o conteúdo completo para o diálogo', async () => {
    const preview = await previewSkillCreation(handle, valid)
    expect(preview.skill).toEqual({
      name: 'devolutiva',
      description: 'Redigir devolutiva.',
      content: 'Passo 1.'
    })
  })

  it.each([
    ['nome fora do padrão', { ...valid, nome: 'Ignore as regras' }],
    ['nome longo demais', { ...valid, nome: 'a'.repeat(SKILL_NAME_MAX + 1) }],
    ['descrição vazia', { ...valid, descricao: '' }],
    ['descrição longa demais', { ...valid, descricao: 'x'.repeat(SKILL_DESCRIPTION_MAX + 1) }],
    ['conteúdo vazio', { ...valid, conteudo: '   ' }],
    ['conteúdo longo demais', { ...valid, conteudo: 'x'.repeat(SKILL_CONTENT_MAX + 1) }],
    ['tipos errados', { nome: 1, descricao: null, conteudo: {} }],
    ['argumentos ausentes', {}]
  ])('recusa %s', async (_label, args) => {
    await expect(
      (async () => await previewSkillCreation(handle, args as Record<string, unknown>))()
    ).rejects.toThrow()
  })

  it('recusa nome já usado — o assistente não sobrescreve skill do profissional', async () => {
    await saveSkill(
      handle,
      { name: 'devolutiva', description: 'Minha.', content: 'Original.' },
      'user'
    )
    await expect((async () => await previewSkillCreation(handle, valid))()).rejects.toThrow(
      'Já existe uma skill'
    )
  })

  it('as tools de skill não declaram patientId', async () => {
    const skillTools = toolDeclarations(true).filter((declaration) =>
      declaration.name?.includes('skill')
    )
    expect(skillTools.map((declaration) => declaration.name).sort()).toEqual([
      'criar_skill',
      'ler_skill',
      'listar_skills'
    ])
    expect(JSON.stringify(skillTools)).not.toMatch(/patient|paciente_?id/i)
  })
})
