/** Subida: migrations, operações, retomada do que ficou no meio e limpeza. */

import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { openPostgres, setConnection, systemDb, getConnection } from '../db'
import { users } from '../db/schema'
import { env } from '../env'
import { registerAllHandlers } from '../handlers'
import { disposeEmbedder, resumeIndexing } from '../handlers/knowledge'
import { uploadsDir } from '../paths'
import { closeBrowser } from '../pdf/render'
import { assertAllChannelsRegistered } from '../rpc'
import { purgeExpiredAudio, resumeTranscriptions } from '../services/transcription/service'
import { ready } from '../ready'

const HOUR = 60 * 60 * 1000

export default defineNitroPlugin((nitro) => {
  registerAllHandlers()
  assertAllChannelsRegistered()

  const sweep = (): void => {
    purgeExpiredAudio().catch((error: unknown) => console.error('[audio] limpeza:', error))
  }
  const timer = setInterval(sweep, HOUR)
  timer.unref()

  ready.start(async () => {
    setConnection(await openPostgres(env().databaseUrl))
    for (const name of await readdir(uploadsDir())) {
      await rm(join(uploadsDir(), name), { recursive: true, force: true })
    }
    const ids = (await systemDb().select({ id: users.id }).from(users)).map((user) => user.id)
    await resumeTranscriptions(ids)
    await resumeIndexing(ids)
    sweep()
  })

  nitro.hooks.hook('close', async () => {
    clearInterval(timer)
    disposeEmbedder()
    await closeBrowser()
    await getConnection().close()
  })
})
