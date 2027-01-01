/** Painel lateral do assistente: aberto ou não, e sobre qual tela se conversa. */

import { defineStore } from 'pinia'
import { onMounted, ref, shallowRef, watch } from 'vue'

export interface AssistantContext {
  readonly patientId: string
  readonly assessmentId: string | null
  readonly documentId: string | null
  /** Como a tela aparece no painel, por exemplo "Avaliação de 18/11/2026". */
  readonly label: string
}

export const useAssistantStore = defineStore('assistant', () => {
  const open = ref(false)
  const context = ref<AssistantContext | null>(null)

  /** Um turno está em andamento: a tela ao lado não deve editar o mesmo dado. */
  const busy = ref(false)
  /** Cresce quando uma gravação foi autorizada; a tela ao lado recarrega. */
  const writes = ref(0)
  /** Salvamento pendente da tela ao lado, feito antes de o assistente ler. */
  const flush = shallowRef<(() => Promise<void>) | null>(null)

  function toggle(): void {
    open.value = !open.value
  }

  return { open, context, busy, writes, flush, toggle }
})

/** Chamado pelas telas que aceitam o painel. Nulo enquanto os dados não chegaram. */
export function provideAssistantContext(read: () => AssistantContext | null): void {
  const store = useAssistantStore()
  onMounted(() =>
    watch(
      read,
      (value) => {
        // Sem limpar ao sair: a conversa continua ao ir da avaliação ao panorama.
        if (value !== null) store.context = value
      },
      { immediate: true }
    )
  )
}
