<script setup lang="ts">
/** Escolha de modelo da Gateway, com busca, preço, contexto e o que ele lê. */
import { computed, ref, watch } from 'vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { Check, ChevronsUpDown } from 'lucide-vue-next'
import { api, errorMessage } from '../api'
import BaseBadge from './BaseBadge.vue'
import BaseInput from './BaseInput.vue'
import type { AiModelInfo } from '@shared/contracts/entities-ai'

const props = withDefaults(
  defineProps<{ kind: 'chat' | 'transcription'; compact?: boolean; disabled?: boolean }>(),
  { compact: false, disabled: false }
)
const model = defineModel<string>({ required: true })

const open = ref(false)
const query = ref('')
const models = ref<AiModelInfo[] | null>(null)
const problem = ref<string | null>(null)

watch(open, async (isOpen) => {
  if (!isOpen || models.value !== null) return
  problem.value = null
  try {
    models.value = await api('ai:listModels', { kind: props.kind })
  } catch (error) {
    problem.value = errorMessage(error)
  }
})

const visible = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  return (models.value ?? []).filter((item) => {
    const text = `${item.name} ${item.id} ${item.provider}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
})

const label = computed(
  () =>
    models.value?.find((item) => item.id === model.value)?.name ||
    model.value.split('/').at(-1) ||
    'Escolher modelo'
)

const money = (value: number): string =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function details(item: AiModelInfo): string {
  const parts: string[] = []
  if (item.hourPrice !== null) parts.push(`US$ ${money(item.hourPrice)} por hora`)
  if (item.inputPrice !== null && item.outputPrice !== null) {
    parts.push(
      item.inputPrice === 0 && item.outputPrice === 0
        ? 'Sem custo por uso'
        : `US$ ${money(item.inputPrice)} / ${money(item.outputPrice)} por milhão`
    )
  }
  if (item.contextWindow !== null) {
    parts.push(`${Math.round(item.contextWindow / 1000).toLocaleString('pt-BR')} mil de contexto`)
  }
  return parts.join(' · ')
}

function pick(id: string): void {
  model.value = id
  open.value = false
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger
      :disabled="disabled"
      class="inline-flex items-center justify-between gap-2 rounded-control border border-line-strong bg-surface text-fg hover:bg-surface-muted disabled:opacity-60"
      :class="compact ? 'max-w-60 px-2 py-1 text-xs' : 'w-full px-2.5 py-2 text-sm'"
      aria-label="Modelo de IA"
    >
      <span class="truncate" :class="{ 'text-fg-faint': model === '' }">{{ label }}</span>
      <ChevronsUpDown class="size-3.5 shrink-0 text-fg-faint" aria-hidden="true" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="4"
        class="z-50 w-96 max-w-[calc(100vw-2rem)] rounded-control border border-line-strong bg-surface shadow-lg"
      >
        <div class="border-b border-line p-2">
          <BaseInput
            v-model="query"
            size="sm"
            placeholder="Buscar modelo"
            aria-label="Buscar modelo"
          />
        </div>
        <p v-if="problem !== null" class="p-3 text-sm text-danger">{{ problem }}</p>
        <p v-else-if="models === null" class="p-3 text-sm text-fg-subtle">Carregando modelos…</p>
        <p v-else-if="visible.length === 0" class="p-3 text-sm text-fg-subtle">
          Nenhum modelo encontrado.
        </p>
        <ul v-else class="max-h-80 overflow-y-auto p-1">
          <li v-for="item in visible" :key="item.id">
            <button
              type="button"
              class="flex w-full items-start gap-2 rounded-chip px-2 py-1.5 text-left hover:bg-surface-muted"
              :aria-pressed="item.id === model"
              @click="pick(item.id)"
            >
              <Check
                class="mt-0.5 size-4 shrink-0 text-accent"
                :class="{ invisible: item.id !== model }"
                aria-hidden="true"
              />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium text-fg">{{ item.name }}</span>
                <span class="block truncate text-xs text-fg-subtle">
                  {{ item.provider
                  }}<template v-if="details(item)"> · {{ details(item) }}</template>
                </span>
                <span class="mt-1 flex flex-wrap gap-1">
                  <BaseBadge v-if="item.zeroDataRetention" tone="ok">Não guarda dados</BaseBadge>
                  <BaseBadge v-if="item.readsPdf">Lê PDF</BaseBadge>
                  <BaseBadge v-if="item.readsImages">Lê imagem</BaseBadge>
                </span>
              </span>
            </button>
          </li>
        </ul>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
