import { assertSameOrigin } from '../auth'
import { ready } from '../ready'

export default defineEventHandler(async (event) => {
  setResponseHeaders(event, {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()'
  })
  if (!event.path.startsWith('/api/')) return
  setResponseHeader(event, 'cache-control', 'no-store')
  assertSameOrigin(event)
  await ready.wait()
})
