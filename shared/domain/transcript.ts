/** Texto de uma transcrição, com o nome de quem fala e o instante. */

import { speakerLabel } from '../contracts/transcription'
import type { TranscriptSegment } from '../contracts/transcription'

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const pad = (value: number): string => String(value).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const rest = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
  return hours > 0 ? `${hours}:${rest}` : rest
}

export function transcriptToText(
  segments: readonly TranscriptSegment[],
  speakers: Record<string, string>
): string {
  return segments
    .map(
      (segment) =>
        `[${formatTimestamp(segment.start)}] ${speakerLabel(speakers, segment.speaker)}: ${segment.text}`
    )
    .join('\n')
}
