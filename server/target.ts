import { getQuery } from 'h3'
import type { H3Event } from 'h3'
import { z } from 'zod'
import { invalid } from './rpc'
import { idSchema } from '@shared/contracts/entities'

const schema = z.object({ paciente: idSchema, avaliacao: idSchema.nullish() })

/** Prontuário de destino de um envio: `?paciente=<id>&avaliacao=<id>`. */
export function targetOf(event: H3Event): { patientId: string; assessmentId: string | null } {
  const query = schema.safeParse(getQuery(event))
  if (!query.success) throw invalid('Informe o paciente.')
  return { patientId: query.data.paciente, assessmentId: query.data.avaliacao ?? null }
}
