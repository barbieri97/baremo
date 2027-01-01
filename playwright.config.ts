/**
 * Caminho principal no navegador, contra o app já compilado (`npm run build`).
 * `DATABASE_URL` aponta para um banco vazio e descartável.
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

const PORT = 3131

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  forbidOnly: !!process.env['CI'],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env['CI'] ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'pt-BR',
    trace: 'retain-on-failure',
    ...(process.env['PW_CHANNEL'] ? { channel: process.env['PW_CHANNEL'] } : {})
  },
  webServer: {
    command: 'node .output/server/index.mjs',
    url: `http://127.0.0.1:${PORT}/api/saude`,
    env: {
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATA_DIR: join(tmpdir(), `baremo-e2e-${process.pid}`),
      BAREMO_SECRET: 'segredo-so-para-os-testes-no-navegador-0000',
      TRANSCRIPTION_MODE: 'simulada'
    }
  }
})
