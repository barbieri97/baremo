import { limitAttempts, respond, startSession } from '../../auth'
import { authenticate, toAccount } from '../../services/accounts'
import { invalid } from '../../rpc'
import { loginSchema } from '@shared/contracts/account'

export default defineEventHandler((event) =>
  respond(async () => {
    const input = loginSchema.safeParse(await readBody(event))
    if (!input.success) throw invalid('Informe e-mail e senha.')
    const succeeded = limitAttempts(event, `login|${input.data.email}`, 8, 15)
    const user = await authenticate(input.data.email, input.data.password)
    succeeded()
    await startSession(event, user)
    return toAccount(user)
  })
)
