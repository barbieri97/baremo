/** Painel do administrador: contas e ajustes do sistema. */

import { registerHandler } from '../rpc'
import {
  deleteUser,
  listAdminLog,
  listUsers,
  registrationState,
  resetPassword,
  saveRegistrationOpen,
  setRole,
  setStatus
} from '../services/accounts'

const ADMIN = { role: 'admin', transaction: false } as const
const done = { ok: true as const }

export function registerAdminHandlers(): void {
  registerHandler('admin:listUsers', () => listUsers(), ADMIN)
  registerHandler(
    'admin:setStatus',
    async ({ id, status }, caller) => {
      await setStatus(id, status, caller)
      return done
    },
    ADMIN
  )
  registerHandler(
    'admin:setRole',
    async ({ id, role }, caller) => {
      await setRole(id, role, caller)
      return done
    },
    ADMIN
  )
  registerHandler(
    'admin:resetPassword',
    async ({ id }, caller) => ({ password: await resetPassword(id, caller) }),
    ADMIN
  )
  registerHandler(
    'admin:deleteUser',
    async ({ id, confirmationEmail }, caller) => {
      await deleteUser(id, confirmationEmail, caller)
      return done
    },
    ADMIN
  )
  registerHandler(
    'admin:getSettings',
    async () => ({ registrationOpen: (await registrationState()).open }),
    ADMIN
  )
  registerHandler(
    'admin:saveSettings',
    async ({ registrationOpen }, caller) => {
      await saveRegistrationOpen(registrationOpen, caller)
      return { registrationOpen }
    },
    ADMIN
  )
  registerHandler('admin:listLog', () => listAdminLog(), ADMIN)
}
