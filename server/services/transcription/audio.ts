/** Conversão e medida do áudio com o ffmpeg do contêiner. */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const TIMEOUT_MS = 10 * 60 * 1000

export class AudioError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AudioError'
  }
}

/** Duração em segundos. Falha quando o arquivo não tem faixa de áudio. */
export async function audioDuration(path: string): Promise<number> {
  try {
    const { stdout } = await run(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_type:format=duration',
        '-of',
        'json',
        `file:${path}`
      ],
      { timeout: 60_000 }
    )
    const data = JSON.parse(stdout) as { streams?: unknown[]; format?: { duration?: string } }
    if (!data.streams?.length) throw new AudioError('Este arquivo não tem áudio.')
    const duration = Number(data.format?.duration)
    return Number.isFinite(duration) ? duration : 0
  } catch (error) {
    throw translate(error)
  }
}

/** Mono, 16 kHz, MP3 a 48 kbps: cerca de 22 MB por hora e suficiente para fala. */
export async function compressAudio(source: string, target: string): Promise<void> {
  try {
    await run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        '-y',
        // Só arquivo local: uma lista de reprodução não consegue buscar na rede.
        '-protocol_whitelist',
        'file',
        '-i',
        `file:${source}`,
        '-map',
        '0:a:0',
        '-map_metadata',
        '-1',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '48k',
        '-f',
        'mp3',
        `file:${target}`
      ],
      { timeout: TIMEOUT_MS }
    )
  } catch (error) {
    throw translate(error)
  }
}

function translate(error: unknown): Error {
  if (error instanceof AudioError) return error
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
    return new AudioError('O servidor está sem o ffmpeg, necessário para ler áudio.')
  }
  return new AudioError('Não foi possível ler este áudio. Use MP3, M4A, WAV, OGG ou MP4.')
}
