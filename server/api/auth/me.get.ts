import { sessionUser } from '../../auth'
import { registrationState, toAccount } from '../../services/accounts'

export default defineEventHandler(async (event) => {
  const user = await sessionUser(event)
  return { account: user ? toAccount(user) : null, registration: await registrationState() }
})
