import { requireCaller } from '../../auth'
import { invoke } from '../../rpc'

export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event, { allowPasswordChange: true })
  const body = await readBody<{ input?: unknown } | undefined>(event)
  return await invoke(getRouterParam(event, 'channel') ?? '', body?.input, caller)
})
