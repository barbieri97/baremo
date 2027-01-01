/** Estado de uma conversa com o assistente, usado na tela cheia e no painel. */

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, BaremoError, streamChat } from '../api'
import { useAppStore } from '../stores/app'
import { useAssistantStore } from '../stores/assistant'
import { useCatalogStore } from '../stores/catalog'
import type { ToolActivityItem } from '../components/ToolActivityAccordion.vue'
import type { ConfirmationRequest } from '../components/AssistantConfirmation.vue'
import { groupToolCallsByMessage } from '@shared/ai/tool-activity'
import type {
  AiConfig,
  AiMessage,
  AiSession,
  AiSkill,
  AiStreamEvent,
  AiToolCall,
  ChatRequest
} from '@shared/contracts/entities-ai'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- o tipo é o próprio objeto
export function useAssistant(patientId: string, screen: () => ChatRequest['screen']) {
  const appStore = useAppStore()
  const catalog = useCatalogStore()
  const panel = useAssistantStore()

  const ready = ref(false)
  const config = ref<AiConfig | null>(null)
  const granted = ref(false)
  const skills = ref<AiSkill[]>([])
  const sessions = ref<AiSession[]>([])
  const sessionId = ref<string | null>(null)
  const messages = ref<AiMessage[]>([])
  const toolCalls = ref<AiToolCall[]>([])

  const streaming = ref(false)
  const streamText = ref('')
  const liveCalls = ref<ToolActivityItem[]>([])
  const confirmation = ref<ConfirmationRequest | null>(null)
  let controller: AbortController | null = null
  let catalogChanged = false
  let wrote = false

  const session = computed(() => sessions.value.find((item) => item.id === sessionId.value) ?? null)
  const model = computed(() => session.value?.model || config.value?.model || '')

  const callsByMessage = computed(() => {
    const items = new Map<string, ToolActivityItem[]>()
    for (const [id, calls] of groupToolCallsByMessage(messages.value, toolCalls.value)) {
      items.set(
        id,
        calls.map((call) => ({
          id: call.id,
          toolName: call.toolName,
          argumentsJson: call.argumentsJson,
          status: call.status,
          summary: call.resultSummary
        }))
      )
    }
    return items
  })

  /** Erro vira aviso; quem chama só precisa saber se deu certo. */
  async function attempt(operation: () => Promise<void>): Promise<boolean> {
    try {
      await operation()
      return true
    } catch (error) {
      appStore.notifyError(error)
      return false
    }
  }

  async function readConsent(): Promise<void> {
    const consent = await api('ai:getConsent', { patientId })
    granted.value = consent.moduleGranted && consent.patientGranted
  }

  onMounted(async () => {
    await attempt(async () => {
      const [loadedConfig, loadedSkills, loadedSessions] = await Promise.all([
        api('ai:getConfig'),
        api('ai:listSkills'),
        api('ai:listSessions', { patientId }),
        readConsent()
      ])
      config.value = loadedConfig
      skills.value = loadedSkills.filter((skill) => skill.enabled)
      sessions.value = loadedSessions
      if (loadedSessions[0]) await select(loadedSessions[0].id)
    })
    ready.value = true
  })

  onBeforeUnmount(() => {
    controller?.abort()
    panel.busy = false
  })

  async function refresh(): Promise<void> {
    const id = sessionId.value
    if (id === null) return
    const [loadedMessages, loadedCalls] = await Promise.all([
      api('ai:listMessages', { sessionId: id }),
      api('ai:listToolCalls', { sessionId: id })
    ])
    if (sessionId.value !== id) return
    messages.value = loadedMessages
    toolCalls.value = loadedCalls
    streamText.value = ''
    liveCalls.value = []
  }

  async function select(id: string | null): Promise<void> {
    if (streaming.value) return
    sessionId.value = id
    messages.value = []
    toolCalls.value = []
    await attempt(refresh)
  }

  async function grant(): Promise<void> {
    await attempt(async () => {
      await api('ai:grantConsent', { scope: 'module', patientId: null })
      await api('ai:grantConsent', { scope: 'patient', patientId })
      await readConsent()
    })
  }

  function onEvent(event: AiStreamEvent): void {
    switch (event.kind) {
      case 'delta':
        streamText.value += event.text
        break
      case 'tool_start':
        liveCalls.value.push({
          id: event.callId,
          toolName: event.toolName,
          argumentsJson: event.argumentsJson,
          status: 'running',
          summary: null
        })
        break
      case 'tool_end':
        liveCalls.value = liveCalls.value.map((call) =>
          call.id === event.callId
            ? {
                ...call,
                status: !event.ok ? 'failed' : event.rejected ? 'rejected' : 'executed',
                summary: event.summary
              }
            : call
        )
        break
      case 'confirmation_required':
        confirmation.value = event
        break
      case 'error':
        appStore.notify(event.code === 'cancelled' ? 'info' : 'error', event.message)
        break
      case 'done':
        break
    }
  }

  /** Devolve falso quando nada foi enviado, para a tela não perder o texto. */
  async function send(text: string, regenerate = false): Promise<boolean> {
    if (streaming.value || text.trim() === '') return false
    if (sessionId.value === null) {
      const created = await attempt(async () => {
        const fresh = await api('ai:createSession', { patientId, title: '' })
        sessions.value = [fresh, ...sessions.value]
        sessionId.value = fresh.id
      })
      if (!created) return false
    }

    const requestId = crypto.randomUUID()
    const id = sessionId.value!
    if (regenerate) {
      const last = messages.value.findLastIndex((message) => message.role === 'user')
      messages.value = messages.value.slice(0, last + 1)
    } else {
      messages.value.push({
        id: requestId,
        sessionId: id,
        role: 'user',
        text: text.trim(),
        toolName: null,
        createdAt: new Date().toISOString()
      })
    }

    streaming.value = true
    panel.busy = true
    wrote = false
    streamText.value = ''
    liveCalls.value = []
    controller = new AbortController()
    try {
      await panel.flush?.()
      await streamChat(
        { sessionId: id, requestId, text: text.trim(), regenerate, screen: screen() },
        onEvent,
        controller.signal
      )
    } catch (error) {
      if (error instanceof BaremoError) appStore.notifyError(error)
    } finally {
      controller = null
      confirmation.value = null
      streaming.value = false
      panel.busy = false
      if (wrote) panel.writes++
      await attempt(afterTurn)
    }
    return true
  }

  /** Título, skills e catálogo podem ter mudado durante o turno. */
  async function afterTurn(): Promise<void> {
    const [loadedSessions, loadedSkills] = await Promise.all([
      api('ai:listSessions', { patientId }),
      api('ai:listSkills'),
      refresh(),
      catalogChanged ? catalog.load(true) : null
    ])
    sessions.value = loadedSessions
    skills.value = loadedSkills.filter((skill) => skill.enabled)
    catalogChanged = false
  }

  function cancel(): void {
    controller?.abort()
  }

  async function regenerate(): Promise<void> {
    const last = messages.value.findLast((message) => message.role === 'user')
    if (last) await send(last.text, true)
  }

  async function respond(approved: boolean, acceptedBlocks: number[] | null): Promise<void> {
    const request = confirmation.value
    if (request === null) return
    confirmation.value = null
    wrote ||= approved
    if (approved && request.catalogPreview !== null) catalogChanged = true
    await attempt(async () => {
      await api('ai:confirmToolCall', {
        confirmationId: request.confirmationId,
        approved,
        acceptedBlocks
      })
    })
  }

  async function rename(id: string, title: string): Promise<void> {
    await attempt(async () => {
      const updated = await api('ai:renameSession', { sessionId: id, title })
      sessions.value = sessions.value.map((item) => (item.id === id ? updated : item))
    })
  }

  async function remove(id: string): Promise<void> {
    await attempt(async () => {
      await api('ai:deleteSession', { sessionId: id })
      sessions.value = sessions.value.filter((item) => item.id !== id)
      if (sessionId.value === id) await select(sessions.value[0]?.id ?? null)
    })
  }

  /** Com conversa aberta, troca só nela; sem conversa, muda o padrão da conta. */
  async function setModel(id: string): Promise<void> {
    await attempt(async () => {
      if (sessionId.value === null || config.value?.model === '') {
        config.value = await api('ai:setModel', { model: id })
      }
      if (sessionId.value !== null) {
        const updated = await api('ai:setSessionModel', { sessionId: sessionId.value, model: id })
        sessions.value = sessions.value.map((item) => (item.id === updated.id ? updated : item))
      }
    })
  }

  return {
    ready,
    config,
    granted,
    skills,
    sessions,
    session,
    sessionId,
    messages,
    callsByMessage,
    streaming,
    streamText,
    liveCalls,
    confirmation,
    model,
    select,
    grant,
    send,
    cancel,
    regenerate,
    respond,
    rename,
    remove,
    setModel
  }
}
