import { limitAttempts, respond, startSession } from '../../auth'
import { register, toAccount } from '../../services/accounts'
import { describeIssues, invalid } from '../../rpc'
import { registerSchema } from '@shared/contracts/account'

export default defineEventHandler((event) =>
  respond(async () => {
    limitAttempts(event, 'cadastro', 30, 60)
    const input = registerSchema.safeParse(await readBody(event))
    if (!input.success) {
      throw invalid(input.error.issues[0]!.message, describeIssues(input.error))
    }
    const user = await register(input.data)
    await startSession(event, user)
    return toAccount(user)
  })
)
