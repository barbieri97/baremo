<script setup lang="ts">
import { useAppStore } from '../stores/app'
import AiSettingsPanel from '../components/AiSettingsPanel.vue'
import BaseCard from '../components/BaseCard.vue'
import BaseTabs from '../components/BaseTabs.vue'
import PageHeader from '../components/PageHeader.vue'
import PalettePanel from '../components/PalettePanel.vue'
import PasswordForm from '../components/PasswordForm.vue'
import ProfilePanel from '../components/ProfilePanel.vue'
import SectionHeader from '../components/SectionHeader.vue'
import { useQueryTab } from '../util/query-tab'
import type { Account } from '@shared/contracts/account'

const TABS = [
  { value: 'perfil', label: 'Perfil profissional' },
  { value: 'cores', label: 'Cores' },
  { value: 'ia', label: 'Inteligência artificial' },
  { value: 'conta', label: 'Conta' }
] as const
type Tab = (typeof TABS)[number]['value']

const appStore = useAppStore()
const tab = useQueryTab<Tab>(() => TABS.map((item) => item.value), 'perfil')

async function onPasswordChanged(account: Account): Promise<void> {
  await appStore.enter(account)
  appStore.notify('success', 'Senha trocada. As outras sessões foram encerradas.')
}
</script>

<template>
  <div class="p-4 md:p-6">
    <PageHeader title="Configurações" class="mb-4" />
    <BaseTabs v-model="tab" :items="TABS" label="Seções das configurações" class="mb-4" />

    <ProfilePanel v-if="tab === 'perfil'" />
    <PalettePanel v-else-if="tab === 'cores'" />
    <AiSettingsPanel v-else-if="tab === 'ia'" />
    <div v-else class="max-w-md space-y-4">
      <BaseCard padding="lg">
        <SectionHeader title="Trocar senha" size="sm" class="mb-4" />
        <PasswordForm current-label="Senha atual" @changed="onPasswordChanged" />
      </BaseCard>
      <p class="text-xs text-fg-subtle">Baremo {{ appStore.state?.appVersion }}</p>
    </div>
  </div>
</template>
