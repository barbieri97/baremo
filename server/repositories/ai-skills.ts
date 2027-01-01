/**
 * Skills do assistente de IA — prompts reutilizáveis (nome, descrição, conteúdo).
 *
 * São GLOBAIS: não pertencem a um paciente e ficam fora do
 * `AgentReadRepository`. Por isso este repositório nunca toca tabela clínica, e
 * o orquestrador pode importá-lo sem furar a camada 2 do §10.5.
 */

import { first, run } from '../db/gateway'
import { randomUUID } from 'node:crypto'
import { asc, eq } from 'drizzle-orm'
import type { BaremoDatabase } from '../db/gateway'
import { aiSkills } from '../db/schema'
import { aiSkillInputSchema } from '@shared/contracts/entities-ai'
import type { AiSkill, AiSkillInput, AiSkillOrigin } from '@shared/contracts/entities-ai'
import { nowIso } from './helpers'

type Row = typeof aiSkills.$inferSelect

/** Nome já usado por outra skill — erro legível, não a constraint do SQLite. */
export class SkillNameTakenError extends Error {
  constructor(name: string) {
    super(`Já existe uma skill chamada "/${name}".`)
    this.name = 'SkillNameTakenError'
  }
}

export class SkillNotFoundError extends Error {
  constructor(message = 'Skill não encontrada.') {
    super(message)
    this.name = 'SkillNotFoundError'
  }
}

function toSkill(row: Row): AiSkill {
  return {
    ...row,
    origin: row.origin === 'agent' ? 'agent' : 'user'
  }
}

async function readById(handle: BaremoDatabase, id: string): Promise<Row> {
  const row = await first(handle.db.select().from(aiSkills).where(eq(aiSkills.id, id)))
  if (!row) throw new SkillNotFoundError()
  return row
}

export async function listSkills(handle: BaremoDatabase): Promise<AiSkill[]> {
  return (await handle.db.select().from(aiSkills).orderBy(asc(aiSkills.name))).map(toSkill)
}

export async function listEnabledSkills(handle: BaremoDatabase): Promise<AiSkill[]> {
  return (
    await handle.db
      .select()
      .from(aiSkills)
      .where(eq(aiSkills.enabled, true))
      .orderBy(asc(aiSkills.name))
  ).map(toSkill)
}

export async function getSkillByName(
  handle: BaremoDatabase,
  name: string,
  options: { enabledOnly: boolean }
): Promise<AiSkill | null> {
  const row = await first(handle.db.select().from(aiSkills).where(eq(aiSkills.name, name)))
  if (!row || (options.enabledOnly && !row.enabled)) return null
  return toSkill(row)
}

/** `true` quando o nome está livre (ignorando a própria skill, na edição). */
export async function skillNameAvailable(
  handle: BaremoDatabase,
  name: string,
  exceptId: string | null = null
): Promise<boolean> {
  const row = await first(handle.db.select().from(aiSkills).where(eq(aiSkills.name, name)))
  return !row || row.id === exceptId
}

/**
 * Cria (sem `id`) ou atualiza (com `id`). Na atualização, a origem gravada é
 * preservada: editar uma skill do assistente não apaga o selo de quem a criou.
 */
export async function saveSkill(
  handle: BaremoDatabase,
  input: AiSkillInput & { id?: string | undefined },
  origin: AiSkillOrigin
): Promise<AiSkill> {
  const data = aiSkillInputSchema.parse(input)
  const id = input.id ?? null

  if (!(await skillNameAvailable(handle, data.name, id))) throw new SkillNameTakenError(data.name)

  const timestamp = nowIso()

  if (id === null) {
    const newId = randomUUID()
    await run(
      handle.db.insert(aiSkills).values({
        id: newId,
        ...data,
        enabled: true,
        origin,
        createdAt: timestamp,
        updatedAt: timestamp
      })
    )
    return toSkill(await readById(handle, newId))
  }

  await readById(handle, id)
  await run(
    handle.db
      .update(aiSkills)
      .set({ ...data, updatedAt: timestamp })
      .where(eq(aiSkills.id, id))
  )
  return toSkill(await readById(handle, id))
}

export async function deleteSkill(handle: BaremoDatabase, id: string): Promise<void> {
  const result = await run(handle.db.delete(aiSkills).where(eq(aiSkills.id, id)))
  if (result.changes === 0) throw new SkillNotFoundError()
}

export async function setSkillEnabled(
  handle: BaremoDatabase,
  id: string,
  enabled: boolean
): Promise<AiSkill> {
  await readById(handle, id)
  await run(
    handle.db.update(aiSkills).set({ enabled, updatedAt: nowIso() }).where(eq(aiSkills.id, id))
  )
  return toSkill(await readById(handle, id))
}
