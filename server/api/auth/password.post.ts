import { limitAttempts, requireCaller, respond, startSession } from '../../auth'
import { changePassword, toAccount } from '../../services/accounts'
import { invalid } from '../../rpc'
import { changePasswordSchema } from '@shared/contracts/account'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event, { allowPasswordChange: true })
  return await respond(async () => {
    const input = changePasswordSchema.safeParse(await readBody(event))
    if (!input.success) throw invalid(input.error.issues[0]!.message)
    const succeeded = limitAttempts(event, `senha|${caller.id}`, 8, 15)
    const user = await changePassword(caller.id, input.data.currentPassword, input.data.newPassword)
    succeeded()
    // As outras sessões caem; esta continua.
    await startSession(event, user)
    return toAccount(user)
  })
})
