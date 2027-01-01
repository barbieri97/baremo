import { assertSameOrigin } from '../auth'
import { ready } from '../ready'

/**
 * Nada sai para outro site: um texto malicioso não carrega imagem nem envia dados
 * para fora. O Nuxt escreve um script na página, daí o 'unsafe-inline'.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ')

export default defineEventHandler(async (event) => {
  setResponseHeaders(event, {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()'
  })
  // Em desenvolvimento, o Vite usa websocket e scripts próprios.
  if (!import.meta.dev) setResponseHeader(event, 'content-security-policy', CSP)
  if (!event.path.startsWith('/api/')) return
  setResponseHeader(event, 'cache-control', 'no-store')
  assertSameOrigin(event)
  await ready.wait()
})
