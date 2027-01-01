/**
 * Senha provisória pelo servidor, para o admin que perdeu a própria:
 *
 *   docker compose exec app node scripts/redefinir-senha.mjs email@exemplo.com
 */

import { randomBytes, randomInt, randomUUID, scryptSync } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../.output/server/index.mjs', import.meta.url))
const { default: postgres } = await import(
  new URL(`file:///${require.resolve('postgres').replaceAll('\\', '/').replace(/^\//, '')}`).href
)

const email = process.argv[2]?.trim().toLowerCase()
if (!email) {
  console.error('Informe o e-mail da conta.')
  process.exit(1)
}

// Mesmo formato de server/password.ts.
const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
const group = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('')
const password = [group(), group(), group(), group()].join('-')
const salt = randomBytes(16)
const hash = scryptSync(password, salt, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
const stored = `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => undefined })
try {
  const now = new Date().toISOString()
  const changed = await sql`
    update users set password_hash = ${stored}, must_change_password = true,
      password_reset_at = ${now}, session_version = session_version + 1, status = 'active'
    where email = ${email} returning id`
  if (changed.length === 0) {
    console.error('Conta não encontrada.')
    process.exitCode = 1
  } else {
    await sql`insert into admin_log (id, actor_name, summary)
      values (${randomUUID()}, 'Servidor', ${`Senha de ${email} redefinida pelo servidor.`})`
    console.log(`Senha provisória: ${password}\nEla será trocada no próximo acesso.`)
  }
} finally {
  await sql.end()
}
