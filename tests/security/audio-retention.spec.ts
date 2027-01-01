/**
 * BLOQUEANTE: o áudio de uma sessão não fica guardado. Some do disco assim que o
 * texto é gravado; se a transcrição falhar, em até 24 h.
 */

import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { startTestServer } from '../helpers/conta'
import type { TestServer } from '../helpers/conta'
import { withUser } from '../../server/db'
import { run } from '../../server/db/gateway'
import { transcriptions } from '../../server/db/schema'
import { createPatient, deletePatient } from '../../server/repositories/patients'
import { compressAudio } from '../../server/services/transcription/audio'
import {
  createTranscription,
  deleteTranscription,
  discardAudioOfPatient,
  getTranscription,
  purgeExpiredAudio,
  resumeTranscriptions,
  retryTranscription
} from '../../server/services/transcription/service'

// O ffmpeg fica de fora: o que se testa é o destino do arquivo.
vi.mock('../../server/services/transcription/audio', async (original) => ({
  ...(await original<object>()),
  audioDuration: vi.fn(async () => 90),
  compressAudio: vi.fn(async () => undefined)
}))

const HOUR = 60 * 60 * 1000
let server: TestServer
let userId: string
let patientId: string

const audios = (): string[] => {
  const folder = join(server.directory, 'contas', userId, 'audio')
  return existsSync(folder) ? readdirSync(folder) : []
}
const statusOf = (id: string) => withUser(userId, (handle) => getTranscription(handle, id))
const settled = (id: string, status: string) =>
  vi.waitFor(async () => expect((await statusOf(id)).status).toBe(status), { timeout: 5000 })

async function send() {
  const path = join(server.directory, `envio-${Math.random()}`)
  writeFileSync(path, 'audio')
  return await createTranscription(
    userId,
    { path, name: 'sessão 1.m4a' },
    { patientId, assessmentId: null }
  )
}

beforeAll(async () => {
  server = await startTestServer()
  userId = await server.account('ana')
})
afterAll(() => server.close())
beforeEach(async () => {
  vi.mocked(compressAudio).mockReset().mockResolvedValue(undefined)
  patientId = await withUser(
    userId,
    async (handle) =>
      (
        await createPatient(handle, {
          fullName: 'Paciente',
          birthDate: null,
          sex: 'unspecified',
          education: null,
          handedness: 'unspecified',
          guardian: null,
          contact: null,
          notes: null
        })
      ).id
  )
})

describe('áudio depois da transcrição', () => {
  it('some do disco e do registro quando o texto é gravado', async () => {
    const { id } = await send()
    await vi.waitFor(async () => expect((await statusOf(id)).audioStored).toBe(false))
    const done = await statusOf(id)
    expect(done.status).toBe('ready')
    expect(done.simulated).toBe(true)
    expect(new Set(done.segments.map((segment) => segment.speaker)).size).toBeGreaterThan(1)
    expect(audios()).toEqual([])
  })

  it('na falha, fica para nova tentativa e some quando ela dá certo', async () => {
    vi.mocked(compressAudio).mockRejectedValueOnce(new Error('falhou'))
    const { id } = await send()
    await settled(id, 'failed')
    expect(audios()).toHaveLength(1)

    await retryTranscription(userId, id)
    await vi.waitFor(async () => expect((await statusOf(id)).audioStored).toBe(false))
    expect(audios()).toEqual([])
  })

  it('na falha, some depois de 24 h e não aceita nova tentativa', async () => {
    vi.mocked(compressAudio).mockRejectedValueOnce(new Error('falhou'))
    const { id } = await send()
    await settled(id, 'failed')
    await purgeExpiredAudio(Date.now() + 23 * HOUR)
    expect(audios()).toHaveLength(1)
    await purgeExpiredAudio(Date.now() + 25 * HOUR)
    expect(audios()).toEqual([])
    expect((await statusOf(id)).audioStored).toBe(false)
    await expect(retryTranscription(userId, id)).rejects.toThrow('já foi apagado')
  })

  it('arquivo sem registro também é apagado', async () => {
    const folder = join(server.directory, 'contas', userId, 'audio')
    const orphan = join(folder, `${crypto.randomUUID()}.m4a`)
    writeFileSync(orphan, 'audio')
    const old = new Date(Date.now() - 25 * HOUR)
    utimesSync(orphan, old, old)
    await purgeExpiredAudio()
    expect(audios()).toEqual([])
  })

  it('o que parou no meio volta para a fila na subida', async () => {
    vi.mocked(compressAudio).mockRejectedValueOnce(new Error('falhou'))
    const { id } = await send()
    await settled(id, 'failed')
    await withUser(userId, (handle) =>
      run(
        handle.db
          .update(transcriptions)
          .set({ status: 'processing' })
          .where(eq(transcriptions.id, id))
      )
    )
    await resumeTranscriptions([userId])
    await vi.waitFor(async () => expect((await statusOf(id)).audioStored).toBe(false))
    expect(audios()).toEqual([])
  })

  it('excluir a transcrição ou o paciente apaga o áudio que restava', async () => {
    vi.mocked(compressAudio).mockRejectedValue(new Error('falhou'))
    const first = await send()
    const second = await send()
    await settled(first.id, 'failed')
    await settled(second.id, 'failed')
    await withUser(userId, (handle) => deleteTranscription(handle, first.id))
    expect(audios()).toHaveLength(1)
    const discard = await withUser(userId, async (handle) => {
      const result = await discardAudioOfPatient(handle, patientId)
      await deletePatient(handle, patientId, 'Paciente')
      return result
    })
    await discard()
    expect(audios()).toEqual([])
  })
})
