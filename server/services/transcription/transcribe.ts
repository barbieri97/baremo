/** Áudio → trechos com falante, pela Gateway ou em modo simulado. */

import { readFile } from 'node:fs/promises'
import { transcribe } from 'ai'
import { z } from 'zod'
import { gatewayFor, PRIVACY_OPTIONS } from '../../ai/gateway'
import type { TranscriptSegment } from '@shared/contracts/transcription'

export interface Transcript {
  readonly segments: TranscriptSegment[]
  readonly durationSeconds: number | null
}

export class NoSpeechError extends Error {
  constructor() {
    super('Nenhuma fala foi encontrada no áudio.')
    this.name = 'NoSpeechError'
  }
}

export async function transcribeWithGateway(request: {
  path: string
  apiKey: string
  model: string
  signal: AbortSignal
}): Promise<Transcript> {
  const result = await transcribe({
    model: gatewayFor(request.apiKey).transcription(request.model),
    audio: await readFile(request.path),
    abortSignal: request.signal,
    maxRetries: 1,
    providerOptions: {
      ...PRIVACY_OPTIONS,
      ...(request.model.startsWith('elevenlabs/')
        ? { elevenlabs: { diarize: true, languageCode: 'pt' } }
        : {
            azure: {
              timestamps: 'word',
              transcribeStyle: 'clean',
              diarization: { enabled: true },
              locales: ['pt']
            }
          })
    }
  })

  const segments = renumber(
    readAzurePhrases(result.providerMetadata['azure']) ??
      readElevenLabsWords(result.providerMetadata['elevenlabs']) ??
      // Sem falantes no retorno, o texto ainda vale: tudo entra como um falante só.
      result.segments.map((segment) => ({
        speaker: '1',
        start: segment.startSecond,
        end: segment.endSecond,
        text: segment.text.trim()
      }))
  )
  if (segments.length === 0 && result.text.trim() !== '') {
    segments.push({
      speaker: '1',
      start: 0,
      end: result.durationInSeconds ?? 0,
      text: result.text.trim().slice(0, 20_000)
    })
  }
  if (segments.length === 0) throw new NoSpeechError()
  return { segments, durationSeconds: result.durationInSeconds ?? segments.at(-1)!.end }
}

const speakerId = z.union([z.string(), z.number()]).nullish()

/** Tempos em milissegundos. */
const azureSchema = z.object({
  phrases: z
    .array(
      z.object({
        speaker: speakerId,
        text: z.string(),
        offsetMilliseconds: z.number(),
        durationMilliseconds: z.number()
      })
    )
    .min(1)
})

export function readAzurePhrases(metadata: unknown): TranscriptSegment[] | null {
  const parsed = azureSchema.safeParse(metadata)
  if (!parsed.success) return null
  return parsed.data.phrases.map((phrase) => ({
    speaker: String(phrase.speaker ?? '1'),
    start: phrase.offsetMilliseconds / 1000,
    end: (phrase.offsetMilliseconds + phrase.durationMilliseconds) / 1000,
    text: phrase.text.trim()
  }))
}

/** Tempos em segundos, palavra a palavra. */
const elevenLabsSchema = z.object({
  words: z
    .array(
      z.object({
        text: z.string(),
        start: z.number().nullish(),
        end: z.number().nullish(),
        speaker_id: speakerId
      })
    )
    .min(1)
})

/** Junta palavras do mesmo falante, quebrando em pausas longas. */
export function readElevenLabsWords(metadata: unknown): TranscriptSegment[] | null {
  const parsed = elevenLabsSchema.safeParse(metadata)
  if (!parsed.success) return null
  const segments: TranscriptSegment[] = []
  for (const word of parsed.data.words) {
    const last = segments.at(-1)
    const speaker = String(word.speaker_id ?? last?.speaker ?? '1')
    const start = word.start ?? last?.end ?? 0
    const end = word.end ?? start
    if (last && last.speaker === speaker && start - last.end < 2 && last.text.length < 600) {
      last.text += word.text
      last.end = end
    } else if (word.text.trim() !== '') {
      segments.push({ speaker, start, end, text: word.text })
    }
  }
  return segments.map((segment) => ({ ...segment, text: segment.text.trim() }))
}

/** Falantes viram 1, 2, 3… pela ordem em que aparecem. */
function renumber(segments: readonly TranscriptSegment[]): TranscriptSegment[] {
  const ids = new Map<string, string>()
  return segments
    .filter((segment) => segment.text !== '')
    .map((segment) => {
      if (!ids.has(segment.speaker)) ids.set(segment.speaker, String(ids.size + 1))
      return {
        ...segment,
        speaker: ids.get(segment.speaker)!,
        text: segment.text.slice(0, 20_000),
        end: Math.max(segment.start, segment.end)
      }
    })
}

/** Texto fictício, distribuído pela duração real do áudio. */
export function simulateTranscript(durationSeconds: number): Transcript {
  const lines: [string, string][] = [
    [
      '1',
      '[Simulação] Bom dia. Obrigado por virem. Hoje vamos conversar sobre a história escolar e as queixas principais.'
    ],
    [
      '2',
      '[Simulação] Bom dia. A escola pediu a avaliação porque ele se distrai muito e demora para terminar as tarefas.'
    ],
    ['1', '[Simulação] Desde quando vocês percebem isso?'],
    ['2', '[Simulação] Desde o segundo ano. Em casa ele começa o dever e logo se levanta.'],
    ['3', '[Simulação] Eu esqueço o que era para fazer. Às vezes leio e tenho que voltar.'],
    ['1', '[Simulação] Entendi. E como está o sono?'],
    ['2', '[Simulação] Ele dorme bem, por volta das dez, e acorda às seis e meia.']
  ]
  const duration = Math.max(durationSeconds, lines.length)
  const step = duration / lines.length
  return {
    durationSeconds: duration,
    segments: lines.map(([speaker, text], index) => ({
      speaker,
      text,
      start: index * step,
      end: (index + 1) * step
    }))
  }
}
