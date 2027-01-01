import { requireCaller } from '../auth'
import { asUser } from '../db'
import { orchestrator } from '../handlers/ai'
import { chatRequestSchema } from '@shared/contracts/entities-ai'

/** Um turno do chat, como eventos do servidor. Fechar a aba cancela a geração. */
export default defineEventHandler(async (event) => {
  const caller = await requireCaller(event)
  const input = chatRequestSchema.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, message: 'Mensagem inválida.' })

  const stream = createEventStream(event)
  const { requestId } = input.data
  // Enquanto espera o modelo ou a confirmação, um proxy não derruba a conexão.
  const heartbeat = setInterval(() => void stream.push({ event: 'pulso', data: '' }), 20_000)
  stream.onClosed(() => {
    clearInterval(heartbeat)
    orchestrator.cancel(caller.id, requestId)
  })

  void asUser(caller.id, () =>
    orchestrator.send(caller.id, input.data, (item) => void stream.push(JSON.stringify(item)))
  )
    .catch((error: unknown) => {
      console.error('[chat]', error)
      return stream.push(
        JSON.stringify({
          kind: 'error',
          requestId,
          code: 'unknown',
          message: 'Ocorreu um erro inesperado. Tente de novo.'
        })
      )
    })
    .finally(() => {
      clearInterval(heartbeat)
      void stream.close()
    })

  return stream.send()
})
