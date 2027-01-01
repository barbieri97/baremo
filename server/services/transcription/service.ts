/**
 * Fila de transcrição. O áudio vive em `contas/<id>/audio` só até o texto ser
 * gravado; em caso de falha, fica até 24 h para nova tentativa.
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { withUser } from '../../db'
import { first, run } from '../../db/gateway'
import type { BaremoDatabase } from '../../db/gateway'
import { transcriptions } from '../../db/schema'
import { env } from '../../env'
import { audioDir, dataDir } from '../../paths'
import { classifyError } from '../../ai/gateway'
import { getAiConfig, resolveAiCredential } from '../../repositories/ai-config'
import { nowIso } from '../../repositories/helpers'
import { conflict, notFound } from '../../rpc'
import { AudioError, audioDuration, compressAudio } from './audio'
import { NoSpeechError, simulateTranscript, transcribeWithGateway } from './transcribe'
import type { Transcript } from './transcribe'
import type {
  Transcription,
  TranscriptionDetail,
  TranscriptSegment
} from '@shared/contracts/transcription'

type Row = typeof transcriptions.$inferSelect

export const MAX_AUDIO_BYTES = 500 * 1024 * 1024
const MAX_SECONDS = 2 * 60 * 60
const KEEP_FAILED_MS = 24 * 60 * 60 * 1000
const MAX_PARALLEL = 2

// ─── Consulta e edição ───────────────────────────────────────────────────────

export async function listTranscriptions(
  handle: BaremoDatabase,
  patientId: string,
  assessmentId: string | null
): Promise<Transcription[]> {
  const found = await handle.db
    .select()
    .from(transcriptions)
    .where(
      and(
        eq(transcriptions.patientId, patientId),
        assessmentId === null ? undefined : eq(transcriptions.assessmentId, assessmentId)
      )
    )
    .orderBy(desc(transcriptions.createdAt))
  return found.map(toTranscription)
}

export async function getTranscription(
  handle: BaremoDatabase,
  id: string
): Promise<TranscriptionDetail> {
  return toDetail(await requireRow(handle, id))
}

export async function updateTranscription(
  handle: BaremoDatabase,
  input: {
    id: string
    title: string
    segments: TranscriptSegment[]
    speakers: Record<string, string>
  }
): Promise<TranscriptionDetail> {
  const row = await requireRow(handle, input.id)
  if (row.status !== 'ready') throw conflict('A transcrição ainda não terminou.')
  await update(handle, input.id, {
    title: input.title,
    segmentsJson: JSON.stringify(input.segments),
    speakersJson: JSON.stringify(input.speakers)
  })
  return await getTranscription(handle, input.id)
}

export async function deleteTranscription(handle: BaremoDatabase, id: string): Promise<void> {
  const row = await requireRow(handle, id)
  await run(handle.db.delete(transcriptions).where(eq(transcriptions.id, id)))
  controllers.get(jobKey(handle.userId, id))?.abort()
  await removeAudio(handle.userId, row.audioFile)
}

/** Lista antes da exclusão do paciente; apaga quando a função devolvida é chamada. */
export async function discardAudioOfPatient(
  handle: BaremoDatabase,
  patientId: string
): Promise<() => Promise<void>> {
  const found = await handle.db
    .select()
    .from(transcriptions)
    .where(and(eq(transcriptions.patientId, patientId), isNotNull(transcriptions.audioFile)))
  return async () => {
    for (const row of found) {
      controllers.get(jobKey(handle.userId, row.id))?.abort()
      await removeAudio(handle.userId, row.audioFile)
    }
  }
}

// ─── Fila ────────────────────────────────────────────────────────────────────

interface Job {
  readonly userId: string
  readonly id: string
}

const queue: Job[] = []
const controllers = new Map<string, AbortController>()
const jobKey = (userId: string, id: string): string => `${userId}/${id}`

/** Guarda o áudio recebido e põe na fila. */
export async function createTranscription(
  userId: string,
  file: { path: string; name: string },
  target: { patientId: string; assessmentId: string | null }
): Promise<Transcription> {
  const duration = await audioDuration(file.path)
  if (duration > MAX_SECONDS) {
    throw new AudioError('O áudio passa de 2 horas. Divida a gravação em partes.')
  }
  const simulated = env().transcriptionMode === 'simulada'
  const id = randomUUID()
  const audioFile = `${id}${/^\.[a-z0-9]{1,5}$/i.test(extname(file.name)) ? extname(file.name).toLowerCase() : ''}`

  const row = await withUser(userId, async (handle) => {
    const config = await getAiConfig(handle)
    if (!simulated && !config.hasKey) {
      throw conflict('Cadastre sua chave da Vercel AI Gateway nas configurações.')
    }
    const [created] = await handle.db
      .insert(transcriptions)
      .values({
        id,
        ...target,
        title: basename(file.name, extname(file.name)).slice(0, 200) || 'Transcrição',
        originalName: file.name,
        model: simulated ? '' : config.transcriptionModel,
        simulated,
        durationSeconds: duration || null,
        audioFile
      })
      .returning()
    // Dentro da transação: se a mudança de pasta falhar, a linha não fica.
    await rename(file.path, join(audioDir(userId), audioFile))
    return created!
  })
  enqueue({ userId, id })
  return toTranscription(row)
}

export async function retryTranscription(userId: string, id: string): Promise<Transcription> {
  const row = await withUser(userId, async (handle) => {
    const current = await requireRow(handle, id)
    if (current.status !== 'failed') throw conflict('Esta transcrição não está com falha.')
    if (!current.audioFile || !existsSync(join(audioDir(userId), current.audioFile))) {
      throw conflict('O áudio já foi apagado. Envie o arquivo de novo.')
    }
    const config = await getAiConfig(handle)
    await update(handle, id, {
      status: 'queued',
      error: null,
      model: current.simulated ? '' : config.transcriptionModel
    })
    return await requireRow(handle, id)
  })
  enqueue({ userId, id })
  return toTranscription(row)
}

function enqueue(job: Job): void {
  queue.push(job)
  drain()
}

function drain(): void {
  while (controllers.size < MAX_PARALLEL) {
    const job = queue.shift()
    if (!job) return
    const key = jobKey(job.userId, job.id)
    if (controllers.has(key)) continue
    const controller = new AbortController()
    controllers.set(key, controller)
    void process(job, controller.signal)
      .catch((error: unknown) => console.error('[transcricao] falha na fila:', error))
      .finally(() => {
        controllers.delete(key)
        drain()
      })
  }
}

async function process({ userId, id }: Job, signal: AbortSignal): Promise<void> {
  const loaded = await withUser(userId, async (handle) => {
    const row = await first(
      handle.db.select().from(transcriptions).where(eq(transcriptions.id, id))
    )
    if (!row || row.status === 'ready' || !row.audioFile) return null
    await update(handle, id, { status: 'processing', error: null })
    return { row, apiKey: row.simulated ? null : await resolveAiCredential(handle) }
  })
  if (!loaded) return
  const { row, apiKey } = loaded
  const source = join(audioDir(userId), row.audioFile!)
  const compressed = `${source}.comprimido`

  let transcript: Transcript
  try {
    await compressAudio(source, compressed)
    if (row.simulated) transcript = simulateTranscript(row.durationSeconds ?? 60)
    else {
      if (apiKey === null) throw new AudioError('Cadastre sua chave da Vercel AI Gateway.')
      transcript = await transcribeWithGateway({
        path: compressed,
        apiKey,
        model: row.model,
        signal
      })
    }
  } catch (error) {
    if (signal.aborted) return
    const message =
      error instanceof AudioError || error instanceof NoSpeechError
        ? error.message
        : classifyError(error).message
    await withUser(userId, (handle) => update(handle, id, { status: 'failed', error: message }))
    return
  } finally {
    await rm(compressed, { force: true })
  }

  await withUser(userId, (handle) =>
    update(handle, id, {
      status: 'ready',
      segmentsJson: JSON.stringify(transcript.segments),
      durationSeconds: row.durationSeconds ?? transcript.durationSeconds
    })
  )
  // Só depois de o texto estar gravado o áudio deixa de existir.
  await removeAudio(userId, row.audioFile)
  await withUser(userId, (handle) => update(handle, id, { audioFile: null }))
}

// ─── Limpeza ─────────────────────────────────────────────────────────────────

/** Na subida: o que parou no meio volta para a fila. */
export async function resumeTranscriptions(userIds: readonly string[]): Promise<void> {
  for (const userId of userIds) {
    const pending = await withUser(userId, (handle) =>
      handle.db
        .select({ id: transcriptions.id })
        .from(transcriptions)
        .where(inArray(transcriptions.status, ['queued', 'processing']))
        .orderBy(transcriptions.createdAt)
    )
    for (const { id } of pending) enqueue({ userId, id })
  }
}

/**
 * Parte do disco, não do banco: um áudio sem registro também é apagado. Poupa só
 * o que está na fila ou falhou há menos de 24 h.
 */
export async function purgeExpiredAudio(now = Date.now()): Promise<number> {
  let removed = 0
  for (const userId of await readdir(join(dataDir(), 'contas')).catch(() => [])) {
    const folder = join(dataDir(), 'contas', userId, 'audio')
    for (const name of await readdir(folder).catch(() => [])) {
      const id = name.slice(0, 36)
      if (controllers.has(jobKey(userId, id)) || queue.some((job) => job.id === id)) continue
      const info = await stat(join(folder, name)).catch(() => null)
      const row = await withUser(userId, (handle) =>
        first(handle.db.select().from(transcriptions).where(eq(transcriptions.id, id)))
      ).catch(() => undefined)
      const since = row?.status === 'failed' ? Date.parse(row.updatedAt) : (info?.mtimeMs ?? 0)
      if (row?.status !== 'ready' && now - since < KEEP_FAILED_MS) continue

      await rm(join(folder, name), { force: true })
      if (row) await withUser(userId, (handle) => update(handle, id, { audioFile: null }))
      removed++
    }
  }
  return removed
}

async function removeAudio(userId: string, audioFile: string | null): Promise<void> {
  if (audioFile) await rm(join(audioDir(userId), audioFile), { force: true })
}

async function update(
  handle: BaremoDatabase,
  id: string,
  values: Partial<Omit<Row, 'id' | 'userId'>>
): Promise<void> {
  await run(
    handle.db
      .update(transcriptions)
      .set({ ...values, updatedAt: nowIso() })
      .where(eq(transcriptions.id, id))
  )
}

async function requireRow(handle: BaremoDatabase, id: string): Promise<Row> {
  const row = await first(handle.db.select().from(transcriptions).where(eq(transcriptions.id, id)))
  if (!row) throw notFound('Transcrição não encontrada.')
  return row
}

function toTranscription(row: Row): Transcription {
  return {
    id: row.id,
    patientId: row.patientId,
    assessmentId: row.assessmentId,
    title: row.title,
    originalName: row.originalName,
    status: row.status as Transcription['status'],
    error: row.error,
    model: row.model,
    simulated: row.simulated,
    durationSeconds: row.durationSeconds,
    audioStored: row.audioFile !== null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

function toDetail(row: Row): TranscriptionDetail {
  return {
    ...toTranscription(row),
    segments: JSON.parse(row.segmentsJson) as TranscriptSegment[],
    speakers: JSON.parse(row.speakersJson) as Record<string, string>
  }
}
