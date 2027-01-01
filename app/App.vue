<script setup lang="ts">
/** Raiz: decide entre entrar, trocar a senha provisória e usar o app. */
import { onMounted, ref } from 'vue'
import AppShell from './components/AppShell.vue'
import BaseButton from './components/BaseButton.vue'
import BaseCard from './components/BaseCard.vue'
import AuthView from './views/AuthView.vue'
import ChangePasswordView from './views/ChangePasswordView.vue'
import { useAppStore } from './stores/app'
import { errorMessage } from './api'

const appStore = useAppStore()
const ready = ref(false)
const bootError = ref<string | null>(null)

async function start(): Promise<void> {
  bootError.value = null
  try {
    await appStore.load()
    ready.value = true
  } catch (error) {
    bootError.value = errorMessage(error)
  }
}

onMounted(start)
</script>

<template>
  <div v-if="bootError !== null" class="flex h-full items-center justify-center p-8">
    <BaseCard class="max-w-md p-6">
      <h1 class="text-base font-semibold text-danger-strong">Não foi possível abrir o Baremo</h1>
      <p class="mb-4 mt-2 text-sm text-fg-muted">{{ bootError }}</p>
      <BaseButton variant="primary" @click="start">Tentar de novo</BaseButton>
    </BaseCard>
  </div>

  <div v-else-if="!ready" class="flex h-full items-center justify-center">
    <p class="text-sm text-fg-subtle">Carregando…</p>
  </div>

  <AuthView v-else-if="appStore.account === null" />
  <ChangePasswordView v-else-if="appStore.account.mustChangePassword" />
  <AppShell v-else />
</template>
