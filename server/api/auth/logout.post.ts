import { endSession } from '../../auth'

export default defineEventHandler(async (event) => {
  await endSession(event)
  return { ok: true }
})
