/** Transcrição de áudio com separação de falantes. */

import { z } from 'zod'
import { idSchema, timestampSchema } from './entities'

export const TRANSCRIPTION_STATUSES = ['queued', 'processing', 'ready', 'failed'] as const

export const transcriptSegmentSchema = z.object({
  /** Identificador do falante dentro desta transcrição: `1`, `2`… */
  speaker: z.string().min(1).max(40),
  start: z.number().min(0),
  end: z.number().min(0),
  text: z.string().max(20_000)
})
export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>

/** `{ "1": "Profissional" }` — quem não tem nome aparece como "Falante 1". */
export const speakerNamesSchema = z.record(z.string().max(40), z.string().trim().max(80))

export const transcriptionSchema = z.object({
  id: idSchema,
  patientId: idSchema,
  assessmentId: idSchema.nullable(),
  title: z.string(),
  originalName: z.string(),
  status: z.enum(TRANSCRIPTION_STATUSES),
  error: z.string().nullable(),
  model: z.string(),
  /** Texto fictício, do modo de teste. */
  simulated: z.boolean(),
  durationSeconds: z.number().nullable(),
  /** `true` enquanto o áudio ainda existe no servidor (fila ou falha recente). */
  audioStored: z.boolean(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema
})
export type Transcription = z.infer<typeof transcriptionSchema>

export const transcriptionDetailSchema = transcriptionSchema.extend({
  segments: z.array(transcriptSegmentSchema),
  speakers: speakerNamesSchema
})
export type TranscriptionDetail = z.infer<typeof transcriptionDetailSchema>

export function speakerLabel(speakers: Record<string, string>, speaker: string): string {
  return speakers[speaker]?.trim() || `Falante ${speaker}`
}
