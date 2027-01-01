/** Servidor mínimo para testes de serviço: banco, pasta de dados e contas. */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openConnection } from './db'
import { setConnection } from '../../server/db'
import { setEnv } from '../../server/env'
import type { Env } from '../../server/env'
import { register } from '../../server/services/accounts'

export interface TestServer {
  readonly directory: string
  account(name: string): Promise<string>
  close(): Promise<void>
}

export async function startTestServer(overrides: Partial<Env> = {}): Promise<TestServer> {
  const directory = mkdtempSync(join(tmpdir(), 'baremo-servidor-'))
  setEnv({
    databaseUrl: '',
    dataDir: directory,
    secret: 'segredo-de-teste-com-mais-de-32-caracteres',
    gatewayBaseUrl: 'http://127.0.0.1:9/v4/ai',
    gatewayModelsUrl: 'http://127.0.0.1:9/v1/models',
    transcriptionMode: 'simulada',
    ...overrides
  })
  const connection = await openConnection()
  setConnection(connection)
  return {
    directory,
    account: async (name) =>
      (await register({ name, email: `${name}@teste.local`, password: 'senha-de-teste' })).id,
    close: async () => {
      await connection.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}
