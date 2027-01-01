/** Cria o `.env` com segredos novos. Não sobrescreve um que já exista. */

import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const secret = (bytes) => randomBytes(bytes).toString('hex')
const content = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
  .replace(/^BAREMO_SECRET=.*$/m, `BAREMO_SECRET=${secret(32)}`)
  .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${secret(24)}`)

try {
  writeFileSync(new URL('../.env', import.meta.url), content, { flag: 'wx', mode: 0o600 })
  console.log(
    'Arquivo .env criado. Guarde uma cópia: sem BAREMO_SECRET, as chaves de IA se perdem.'
  )
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.error('Já existe um .env. Nada foi alterado.')
  process.exitCode = 1
}
