/** Cifra da chave de IA em repouso: AES-256-GCM com chave derivada do segredo. */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { env } from './env'

function key(): Buffer {
  return Buffer.from(hkdfSync('sha256', env().secret, 'baremo', 'chave-de-ia', 32))
}

/** A conta entra como dado autenticado: o texto cifrado não serve em outra. */
export function encrypt(plain: string, userId: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(userId))
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv, cipher.getAuthTag(), body]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.')
}

/** `null` quando o segredo do servidor mudou ou o valor foi alterado. */
export function decrypt(sealed: string, userId: string): string | null {
  const [version, iv, tag, body] = sealed.split('.')
  if (version !== 'v1' || !iv || !tag || !body) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
      .setAAD(Buffer.from(userId))
      .setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([
      decipher.update(Buffer.from(body, 'base64url')),
      decipher.final()
    ]).toString('utf8')
  } catch {
    return null
  }
}
