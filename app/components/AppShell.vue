<script setup lang="ts">
/** Casca do app: menu, conta, indicador da IA e avisos. */
import { computed, ref, watch } from 'vue'
import type { Component } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { NuxtPage } from '#components'
import {
  Database,
  LibraryBig,
  LogOut,
  Maximize2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Users,
  X
} from 'lucide-vue-next'
import { useAppStore } from '../stores/app'
import { useAssistantStore } from '../stores/assistant'
import AssistantChat from './AssistantChat.vue'
import BaseAlert from './BaseAlert.vue'
import BaseIconButton from './BaseIconButton.vue'

const appStore = useAppStore()
const route = useRoute()

const nav = computed<{ to: string; label: string; icon: Component }[]>(() => [
  { to: '/pacientes', label: 'Pacientes', icon: Users },
  { to: '/catalogo', label: 'Catálogo', icon: LibraryBig },
  { to: '/dados', label: 'Meus dados', icon: Database },
  { to: '/configuracoes', label: 'Configurações', icon: Settings },
  ...(appStore.isAdmin ? [{ to: '/admin', label: 'Administração', icon: ShieldCheck }] : [])
])

const TOAST_TONES = { info: 'neutral', success: 'ok', warning: 'warn', error: 'danger' } as const

const aiEnabled = computed(() => appStore.state?.aiEnabled ?? false)
const aiHint = computed(() =>
  aiEnabled.value
    ? 'Consultas ao assistente enviam dados a um provedor externo.'
    : 'Nenhum dado é enviado a provedores de IA.'
)

const COLLAPSED_KEY = 'baremo-menu-recolhido'
const collapsed = ref(localStorage.getItem(COLLAPSED_KEY) === '1')
watch(collapsed, (value) => localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0'))

const assistant = useAssistantStore()
/** O painel só faz sentido ao lado de uma avaliação, do panorama ou de um documento. */
const assistantVisible = computed(
  () =>
    assistant.open && assistant.context !== null && /^\/(avaliacoes|documentos)\//.test(route.path)
)
watch(
  () => route.path,
  (path) => {
    if (!/^\/(avaliacoes|documentos)\//.test(path)) assistant.context = null
  }
)

const drawerOpen = ref(false)
watch(
  () => route.path,
  () => (drawerOpen.value = false)
)

/** Avaliações e documentos pertencem à seção de pacientes. */
function isActive(to: string): boolean {
  if (to === '/pacientes') return /^\/(pacientes|avaliacoes|documentos)(\/|$)/.test(route.path)
  return route.path === to || route.path.startsWith(`${to}/`)
}
</script>

<template>
  <div class="flex h-full flex-col md:flex-row">
    <header class="flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5 md:hidden">
      <BaseIconButton :icon="Menu" label="Abrir menu" @click="drawerOpen = true" />
      <p class="font-bold tracking-tight text-fg">Baremo</p>
    </header>

    <div
      v-if="drawerOpen"
      class="fixed inset-0 z-30 bg-scrim/40 md:hidden"
      aria-hidden="true"
      @click="drawerOpen = false"
    />

    <aside
      class="fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r border-line bg-surface transition-transform md:static md:translate-x-0 md:transition-none"
      :class="[drawerOpen ? 'translate-x-0' : '-translate-x-full', { 'md:w-14': collapsed }]"
      @keydown.esc="drawerOpen = false"
    >
      <div class="flex items-center gap-2.5 px-3 py-4">
        <img src="/icone.png" alt="" class="size-8 shrink-0" />
        <div class="min-w-0 flex-1" :class="{ 'md:hidden': collapsed }">
          <p class="text-base font-bold leading-tight tracking-tight text-fg">Baremo</p>
          <p class="truncate text-xs text-fg-subtle">Avaliação neuropsicológica</p>
        </div>
        <BaseIconButton
          :icon="X"
          label="Fechar menu"
          class="md:hidden"
          @click="drawerOpen = false"
        />
      </div>

      <nav class="flex-1 space-y-0.5 overflow-y-auto px-2" aria-label="Navegação principal">
        <RouterLink
          v-for="item in nav"
          :key="item.to"
          :to="item.to"
          class="flex items-center gap-3 rounded-control px-2.5 py-2 text-sm transition-colors"
          :class="
            isActive(item.to)
              ? 'bg-accent-soft font-semibold text-accent-strong'
              : 'text-fg-muted hover:bg-surface-muted'
          "
          :title="collapsed ? item.label : undefined"
          :aria-current="isActive(item.to) ? 'page' : undefined"
        >
          <component :is="item.icon" class="size-4.5 shrink-0" aria-hidden="true" />
          <span :class="{ 'md:sr-only': collapsed }">{{ item.label }}</span>
        </RouterLink>
      </nav>

      <!-- O estado da IA fica sempre visível: é a resposta para "meus dados saem daqui?". -->
      <RouterLink
        to="/configuracoes?aba=ia"
        class="flex items-start gap-2.5 border-t border-line px-4 py-3 hover:bg-surface-muted"
        :title="`IA ${aiEnabled ? 'ativa' : 'desligada'}. ${aiHint}`"
      >
        <span
          class="mt-1 size-2 shrink-0 rounded-full"
          :class="aiEnabled ? 'bg-warn' : 'bg-line-strong'"
          aria-hidden="true"
        />
        <span :class="{ 'md:sr-only': collapsed }">
          <span class="block text-xs font-semibold text-fg-secondary">
            IA {{ aiEnabled ? 'ativa' : 'desligada' }}
          </span>
          <span class="mt-0.5 block text-xs leading-snug text-fg-subtle">{{ aiHint }}</span>
        </span>
      </RouterLink>

      <div
        class="flex items-center gap-1 border-t border-line px-3 py-3"
        :class="{ 'md:flex-col': collapsed }"
      >
        <div class="min-w-0 flex-1" :class="{ 'md:hidden': collapsed }">
          <p class="truncate text-sm font-medium text-fg">{{ appStore.account?.name }}</p>
          <p class="truncate text-xs text-fg-subtle">{{ appStore.account?.email }}</p>
        </div>
        <BaseIconButton :icon="LogOut" label="Sair" @click="appStore.signOut" />
        <BaseIconButton
          :icon="collapsed ? PanelLeftOpen : PanelLeftClose"
          :label="collapsed ? 'Expandir menu' : 'Recolher menu'"
          class="max-md:hidden"
          @click="collapsed = !collapsed"
        />
      </div>
    </aside>

    <main class="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <NuxtPage :page-key="route.path" />
    </main>

    <aside
      v-if="assistantVisible && assistant.context !== null"
      class="fixed inset-0 z-20 flex flex-col border-l border-line bg-canvas md:static md:w-104 md:shrink-0"
      aria-label="Assistente"
    >
      <div class="flex items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-fg">Assistente</p>
          <p class="truncate text-xs text-fg-subtle">{{ assistant.context.label }}</p>
        </div>
        <BaseIconButton
          :icon="Maximize2"
          label="Abrir em tela cheia"
          @click="$router.push(`/pacientes/${assistant.context.patientId}/assistente`)"
        />
        <BaseIconButton :icon="X" label="Fechar assistente" @click="assistant.toggle" />
      </div>
      <AssistantChat
        :key="assistant.context.patientId"
        compact
        :patient-id="assistant.context.patientId"
        :assessment-id="assistant.context.assessmentId"
        :document-id="assistant.context.documentId"
      />
    </aside>

    <div
      class="pointer-events-none fixed bottom-4 right-4 z-60 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      <BaseAlert
        v-for="toast in appStore.toasts"
        :key="toast.id"
        :tone="TOAST_TONES[toast.kind]"
        dismissible
        class="pointer-events-auto shadow-lg"
        :role="toast.kind === 'error' ? 'alert' : 'status'"
        @dismiss="appStore.dismiss(toast.id)"
      >
        {{ toast.message }}
      </BaseAlert>
    </div>
  </div>
</template>
