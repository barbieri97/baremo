<script setup lang="ts">
/** Primeiros passos da conta nova. Some sozinho quando o essencial está pronto. */
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Check, ChevronRight } from 'lucide-vue-next'
import { useAppStore } from '../stores/app'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'

const appStore = useAppStore()
const KEY = `baremo-primeiros-passos-${appStore.account?.id ?? ''}`
const dismissed = ref(localStorage.getItem(KEY) === '1')

const steps = computed(() => {
  const setup = appStore.state?.setup
  if (!setup) return []
  return [
    {
      done: setup.profile,
      title: 'Preencha seu perfil',
      text: 'Nome, CRP e logotipo saem no cabeçalho dos relatórios.',
      to: '/configuracoes'
    },
    {
      done: setup.instruments > 0,
      title: 'Monte seu catálogo de testes',
      text: 'Importe um arquivo, copie um modelo ou cadastre à mão.',
      to: '/catalogo'
    },
    {
      done: setup.patients > 0,
      title: 'Cadastre um paciente',
      text: 'Use o botão Novo paciente, nesta tela.',
      to: null
    },
    {
      done: setup.results > 0,
      title: 'Lance os resultados',
      text: 'Abra o paciente, crie uma avaliação e veja o panorama.',
      to: null
    },
    {
      done: setup.aiKey,
      title: 'Conecte a IA (opcional)',
      text: 'Com a sua chave da Vercel AI Gateway: assistente, importação e transcrição.',
      to: '/configuracoes?aba=ia'
    }
  ]
})
const visible = computed(
  () => !dismissed.value && steps.value.slice(0, 4).some((step) => !step.done)
)

function dismiss(): void {
  localStorage.setItem(KEY, '1')
  dismissed.value = true
}
</script>

<template>
  <BaseCard v-if="visible" as="section" padding="md" aria-label="Primeiros passos">
    <div class="mb-2 flex items-center justify-between gap-3">
      <h2 class="text-sm font-semibold text-fg">
        Primeiros passos
        <span class="ml-1 font-normal text-fg-subtle">
          {{ steps.filter((step) => step.done).length }} de {{ steps.length }}
        </span>
      </h2>
      <BaseButton variant="link-muted" size="sm" @click="dismiss">Dispensar</BaseButton>
    </div>
    <ol class="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
      <li v-for="(step, index) in steps" :key="step.title">
        <component
          :is="step.to && !step.done ? RouterLink : 'div'"
          :to="step.to ?? undefined"
          class="flex h-full items-start gap-2.5 rounded-control border border-line p-3"
          :class="[
            step.done ? 'bg-canvas' : 'bg-surface',
            step.to && !step.done ? 'hover:border-accent-line hover:bg-accent-soft' : ''
          ]"
        >
          <span
            class="flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
            :class="step.done ? 'bg-ok text-fg-inverse' : 'bg-accent-muted text-accent-strong'"
          >
            <Check v-if="step.done" class="size-3.5" aria-label="Concluído" />
            <template v-else>{{ index + 1 }}</template>
          </span>
          <span class="min-w-0 flex-1">
            <span
              class="block text-sm font-medium"
              :class="step.done ? 'text-fg-subtle line-through' : 'text-fg'"
            >
              {{ step.title }}
            </span>
            <span v-if="!step.done" class="mt-0.5 block text-xs text-fg-subtle">{{
              step.text
            }}</span>
          </span>
          <ChevronRight
            v-if="step.to && !step.done"
            class="mt-0.5 size-4 shrink-0 text-fg-faint"
            aria-hidden="true"
          />
        </component>
      </li>
    </ol>
  </BaseCard>
</template>
