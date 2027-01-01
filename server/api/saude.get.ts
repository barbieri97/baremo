import { sql } from 'drizzle-orm'
import { systemDb } from '../db'

export default defineEventHandler(async () => {
  await systemDb().execute(sql`select 1`)
  return { ok: true }
})
