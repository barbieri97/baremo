/** Perfil profissional, paleta e estado geral da conta. */

import { eq } from 'drizzle-orm'
import { getDatabase } from '../db'
import { first } from '../db/gateway'
import { assessmentResults, assessments, instruments, patients, users } from '../db/schema'
import { notFound, registerHandler } from '../rpc'
import {
  deleteColor,
  getProfile,
  listColors,
  reorderColors,
  saveColor,
  saveProfile
} from '../repositories/config'
import { getAiConfig } from '../repositories/ai-config'
import { countWhere } from '../repositories/helpers'
import { toAccount } from '../services/accounts'
import { recordAudit } from '../services/audit'
import { APP_VERSION } from '../version'

export function registerConfigHandlers(): void {
  registerHandler('config:getAppState', async (_input, caller) => {
    const handle = getDatabase()
    const user = await first(handle.db.select().from(users).where(eq(users.id, caller.id)))
    if (!user) throw notFound('Conta não encontrada.')
    const ai = await getAiConfig(handle)
    const profile = await getProfile(handle)

    return {
      appVersion: APP_VERSION,
      account: toAccount(user),
      aiEnabled: ai.enabled,
      setup: {
        profile: profile.name.trim() !== '' && profile.crp.trim() !== '',
        instruments: await countWhere(handle, instruments),
        patients: await countWhere(handle, patients),
        assessments: await countWhere(handle, assessments),
        results: await countWhere(handle, assessmentResults),
        aiKey: ai.hasKey
      }
    }
  })

  registerHandler('config:getProfile', async () => await getProfile(getDatabase()))

  registerHandler('config:saveProfile', async (input) => await saveProfile(getDatabase(), input))

  registerHandler('config:listColors', async () => await listColors(getDatabase()))

  registerHandler('config:saveColor', async (input) => await saveColor(getDatabase(), input))

  registerHandler('config:deleteColor', async ({ id }) => {
    const handle = getDatabase()
    await deleteColor(handle, id)
    await recordAudit(handle, {
      entity: 'color',
      entityId: id,
      action: 'delete',
      summary: 'Cor removida da paleta.'
    })
    return { ok: true as const }
  })

  registerHandler('config:reorderColors', async ({ orderedIds }) => {
    await reorderColors(getDatabase(), orderedIds)
    return { ok: true as const }
  })
}
