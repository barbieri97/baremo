import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('shared') } },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.spec.ts', 'tests/security/**/*.spec.ts'],
    globals: false,
    // Cada arquivo com banco sobe um Postgres em memória.
    hookTimeout: 60_000,
    testTimeout: 30_000
  }
})
