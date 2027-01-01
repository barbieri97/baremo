/** Conta, estado geral e fila de avisos. */

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api, errorMessage, getJson, onSignedOut, postJson } from '../api'
import type { ChannelOutput } from '@shared/contracts'
import type { Account } from '@shared/contracts/account'

type AppState = ChannelOutput<'config:getAppState'>

export interface Toast {
  readonly id: number
  readonly kind: 'info' | 'success' | 'warning' | 'error'
  readonly message: string
}

let nextToastId = 1

export const useAppStore = defineStore('app', () => {
  const account = ref<Account | null>(null)
  const registration = ref({ open: false, firstAccount: false })
  const state = ref<AppState | null>(null)
  const toasts = ref<Toast[]>([])
  const isAdmin = computed(() => account.value?.role === 'admin')

  async function load(): Promise<void> {
    const me = await getJson<{
      account: Account | null
      registration: { open: boolean; firstAccount: boolean }
    }>('/api/auth/me')
    registration.value = me.registration
    await enter(me.account)
  }

  async function enter(next: Account | null): Promise<void> {
    if (next !== null && !next.mustChangePassword) await refresh()
    account.value = next
  }

  async function refresh(): Promise<void> {
    state.value = await api('config:getAppState')
  }

  /** Recarrega a página para não sobrar dado de paciente na memória da aba. */
  async function signOut(): Promise<void> {
    await postJson('/api/auth/logout')
    location.assign('/')
  }

  onSignedOut(() => {
    if (account.value !== null) location.reload()
  })

  function notify(kind: Toast['kind'], message: string): void {
    const toast: Toast = { id: nextToastId++, kind, message }
    toasts.value = [...toasts.value, toast]
    // Erro fica até a pessoa dispensar: some antes de ser lido, senão.
    if (kind !== 'error') setTimeout(() => dismiss(toast.id), 4000)
  }

  function notifyError(error: unknown): void {
    notify('error', errorMessage(error))
  }

  function dismiss(id: number): void {
    toasts.value = toasts.value.filter((toast) => toast.id !== id)
  }

  return {
    account,
    registration,
    state,
    toasts,
    isAdmin,
    load,
    enter,
    refresh,
    signOut,
    notify,
    notifyError,
    dismiss
  }
})
