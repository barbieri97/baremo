<script setup lang="ts">
/** Administração: contas, modelos de catálogo e cadastro. Sem nenhum dado de paciente. */
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import { formatDateTime, formatSize } from '../util/format'
import { useQueryTab } from '../util/query-tab'
import { Ban, Copy, KeyRound, Plus, ShieldCheck, ShieldOff, Trash2, Undo2 } from 'lucide-vue-next'
import BaseAlert from '../components/BaseAlert.vue'
import BaseBadge from '../components/BaseBadge.vue'
import BaseButton from '../components/BaseButton.vue'
import BaseCard from '../components/BaseCard.vue'
import BaseCheckbox from '../components/BaseCheckbox.vue'
import BaseDialog from '../components/BaseDialog.vue'
import BaseEmptyState from '../components/BaseEmptyState.vue'
import BaseField from '../components/BaseField.vue'
import BaseInput from '../components/BaseInput.vue'
import BaseMenu from '../components/BaseMenu.vue'
import type { MenuItem } from '../components/BaseMenu.vue'
import BaseTable from '../components/BaseTable.vue'
import type { TableColumn } from '../components/BaseTable.vue'
import BaseTabs from '../components/BaseTabs.vue'
import BaseTextarea from '../components/BaseTextarea.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import PageHeader from '../components/PageHeader.vue'
import SectionHeader from '../components/SectionHeader.vue'
import type { ChannelOutput } from '@shared/contracts'
import type { CatalogTemplate, ManagedUser } from '@shared/contracts/account'

const TABS = [
  { value: 'usuarios', label: 'Usuários' },
  { value: 'modelos', label: 'Modelos de catálogo' },
  { value: 'registro', label: 'Registro' }
] as const
type Tab = (typeof TABS)[number]['value']

const USER_COLUMNS: TableColumn[] = [
  { key: 'name', label: 'Pessoa' },
  { key: 'status', label: 'Situação' },
  { key: 'login', label: 'Último acesso' },
  { key: 'patients', label: 'Pacientes', align: 'right' },
  { key: 'storage', label: 'Arquivos', align: 'right' },
  { key: 'actions', class: 'w-12' }
]
const LOG_COLUMNS: TableColumn[] = [
  { key: 'when', label: 'Quando' },
  { key: 'who', label: 'Quem' },
  { key: 'what', label: 'O que fez' }
]

const appStore = useAppStore()
const catalog = useCatalogStore()
const tab = useQueryTab<Tab>(() => TABS.map((item) => item.value), 'usuarios')

const users = ref<ManagedUser[]>([])
const templates = ref<CatalogTemplate[]>([])
const log = ref<ChannelOutput<'admin:listLog'>>([])
const registrationOpen = ref(true)
const busy = ref(false)

async function load(): Promise<void> {
  ;[users.value, templates.value, log.value] = await Promise.all([
    api('admin:listUsers'),
    api('templates:list'),
    api('admin:listLog')
  ])
  registrationOpen.value = (await api('admin:getSettings')).registrationOpen
}

/** Executa, recarrega tudo e avisa: toda ação daqui segue o mesmo caminho. */
async function act(operation: () => Promise<unknown>, success?: string): Promise<boolean> {
  busy.value = true
  try {
    await operation()
    await load()
    if (success) appStore.notify('success', success)
    return true
  } catch (error) {
    appStore.notifyError(error)
    return false
  } finally {
    busy.value = false
  }
}

onMounted(() => act(() => catalog.load()))

// ─── Usuários ────────────────────────────────────────────────────────────────

const resetting = ref<ManagedUser | null>(null)
const password = ref<string | null>(null)
const deleting = ref<ManagedUser | null>(null)

function menuOf(user: ManagedUser): MenuItem[] {
  const admin = user.role === 'admin'
  const blocked = user.status === 'blocked'
  return [
    {
      label: 'Redefinir senha',
      icon: KeyRound,
      run: () => {
        password.value = null
        resetting.value = user
      }
    },
    {
      label: admin ? 'Tirar da administração' : 'Tornar administrador',
      icon: admin ? ShieldOff : ShieldCheck,
      run: () => act(() => api('admin:setRole', { id: user.id, role: admin ? 'user' : 'admin' }))
    },
    {
      label: blocked ? 'Desbloquear' : 'Bloquear',
      icon: blocked ? Undo2 : Ban,
      run: () =>
        act(() => api('admin:setStatus', { id: user.id, status: blocked ? 'active' : 'blocked' }))
    },
    { label: 'Excluir conta', icon: Trash2, danger: true, run: () => (deleting.value = user) }
  ]
}

async function resetPassword(): Promise<void> {
  const user = resetting.value
  if (!user) return
  await act(async () => {
    password.value = (await api('admin:resetPassword', { id: user.id })).password
  })
}

async function copyPassword(): Promise<void> {
  if (password.value === null) return
  await navigator.clipboard.writeText(password.value)
  appStore.notify('success', 'Senha copiada.')
}

async function confirmDelete(): Promise<void> {
  const user = deleting.value
  if (!user) return
  const done = await act(
    () => api('admin:deleteUser', { id: user.id, confirmationEmail: user.email }),
    'Conta excluída.'
  )
  if (done) deleting.value = null
}

// ─── Modelos ─────────────────────────────────────────────────────────────────

const publishing = ref<{
  id: string | null
  name: string
  description: string
  instrumentIds: string[]
} | null>(null)
const removing = ref<CatalogTemplate | null>(null)
const roots = computed(() => catalog.instruments.filter((item) => item.parentId === null))

function openPublish(template: CatalogTemplate | null): void {
  publishing.value = {
    id: template?.id ?? null,
    name: template?.name ?? '',
    description: template?.description ?? '',
    instrumentIds: roots.value.map((item) => item.id)
  }
}

async function publish(): Promise<void> {
  const input = publishing.value
  if (!input) return
  const done = await act(() => api('admin:publishTemplate', input), 'Modelo publicado.')
  if (done) publishing.value = null
}

async function removeTemplate(): Promise<void> {
  const template = removing.value
  if (!template) return
  const done = await act(
    () => api('admin:deleteTemplate', { id: template.id }),
    'Modelo removido. As cópias já feitas continuam.'
  )
  if (done) removing.value = null
}
</script>

<template>
  <div class="p-4 md:p-6">
    <PageHeader
      title="Administração"
      subtitle="Você gerencia contas e modelos. Nomes, resultados e documentos dos pacientes de cada pessoa não aparecem aqui."
      class="mb-4"
    />
    <BaseTabs v-model="tab" :items="TABS" label="Seções da administração" class="mb-4" />

    <section v-if="tab === 'usuarios'">
      <BaseCard padding="md" class="mb-4">
        <BaseCheckbox
          :model-value="registrationOpen"
          :disabled="busy"
          label="Cadastro aberto"
          description="Qualquer pessoa com o endereço pode criar uma conta. Desmarque para fechar; quem já tem conta continua entrando."
          @update:model-value="
            act(() => api('admin:saveSettings', { registrationOpen: $event === true }))
          "
        />
      </BaseCard>
      <BaseCard class="overflow-x-auto">
        <BaseTable :columns="USER_COLUMNS" density="comfortable">
          <tr v-for="user in users" :key="user.id">
            <td>
              <span class="font-medium text-fg">{{ user.name }}</span>
              <BaseBadge v-if="user.role === 'admin'" tone="accent" class="ml-2">Admin</BaseBadge>
              <span class="block text-xs text-fg-subtle">{{ user.email }}</span>
            </td>
            <td>
              <BaseBadge v-if="user.status === 'blocked'" tone="danger">Bloqueada</BaseBadge>
              <BaseBadge v-else-if="user.mustChangePassword" tone="warn">
                Senha provisória
              </BaseBadge>
              <BaseBadge v-else tone="ok">Ativa</BaseBadge>
            </td>
            <td class="tabular whitespace-nowrap text-fg-muted">
              {{ user.lastLoginAt !== null ? formatDateTime(user.lastLoginAt) : 'Nunca' }}
            </td>
            <td class="tabular text-right text-fg-muted">{{ user.patientCount }}</td>
            <td class="tabular text-right text-fg-muted">{{ formatSize(user.storageBytes) }}</td>
            <td class="text-right">
              <BaseMenu
                v-if="user.id !== appStore.account?.id"
                :items="menuOf(user)"
                :label="`Ações de ${user.name}`"
              />
              <span v-else class="text-xs text-fg-faint">Você</span>
            </td>
          </tr>
        </BaseTable>
      </BaseCard>
    </section>

    <section v-else-if="tab === 'modelos'" class="max-w-3xl">
      <SectionHeader
        title="Modelos publicados"
        description="Cada pessoa copia o modelo para a própria conta e adapta. Mudanças suas depois não alteram as cópias."
        class="mb-3"
      >
        <template #actions>
          <BaseButton
            size="sm"
            variant="primary"
            :icon="Plus"
            :disabled="roots.length === 0"
            @click="openPublish(null)"
          >
            Publicar do meu catálogo
          </BaseButton>
        </template>
      </SectionHeader>
      <BaseEmptyState
        v-if="templates.length === 0"
        framed
        title="Nenhum modelo ainda"
        :message="
          roots.length === 0
            ? 'Monte primeiro os testes no seu Catálogo. Depois, publique-os aqui.'
            : 'Publique testes do seu catálogo para as outras contas copiarem.'
        "
      />
      <ul v-else class="space-y-2">
        <BaseCard
          v-for="template in templates"
          :key="template.id"
          as="li"
          padding="md"
          class="flex items-start gap-3"
        >
          <div class="min-w-0 flex-1">
            <p class="font-medium text-fg">{{ template.name }}</p>
            <p v-if="template.description" class="text-sm text-fg-muted">
              {{ template.description }}
            </p>
            <p class="mt-1 text-xs text-fg-subtle">
              {{ template.instrumentCount }} instrumento(s) · atualizado em
              {{ formatDateTime(template.updatedAt) }}
            </p>
          </div>
          <BaseButton variant="link" size="sm" @click="openPublish(template)">Atualizar</BaseButton>
          <BaseButton variant="link-danger" size="sm" @click="removing = template">
            Remover
          </BaseButton>
        </BaseCard>
      </ul>
    </section>

    <BaseCard v-else class="overflow-x-auto">
      <BaseTable
        :columns="LOG_COLUMNS"
        density="comfortable"
        :empty-text="log.length === 0 ? 'Nenhuma ação registrada.' : null"
      >
        <tr v-for="entry in log" :key="entry.id">
          <td class="tabular whitespace-nowrap text-xs text-fg-subtle">
            {{ formatDateTime(entry.timestamp) }}
          </td>
          <td class="text-fg-secondary">{{ entry.actorName }}</td>
          <td class="text-fg-muted">{{ entry.summary }}</td>
        </tr>
      </BaseTable>
    </BaseCard>

    <BaseDialog
      :open="resetting !== null"
      title="Redefinir senha"
      @update:open="(value) => !value && (resetting = null)"
    >
      <template v-if="password === null">
        <p class="text-sm text-fg-secondary">
          Será criada uma senha provisória para <strong>{{ resetting?.name }}</strong>. As sessões
          abertas caem, e a pessoa precisa criar uma senha nova ao entrar. Ela verá que a senha foi
          redefinida.
        </p>
      </template>
      <template v-else>
        <p class="text-sm text-fg-secondary">
          Repasse esta senha a <strong>{{ resetting?.name }}</strong>. Ela não será mostrada de
          novo.
        </p>
        <p
          class="my-4 select-all rounded-control bg-surface-muted px-4 py-3 text-center font-mono text-lg text-fg"
          data-testid="senha-provisoria"
        >
          {{ password }}
        </p>
      </template>
      <template #footer>
        <template v-if="password === null">
          <BaseButton variant="ghost" @click="resetting = null">Cancelar</BaseButton>
          <BaseButton variant="primary" :loading="busy" @click="resetPassword">
            Gerar senha provisória
          </BaseButton>
        </template>
        <template v-else>
          <BaseButton :icon="Copy" @click="copyPassword">Copiar</BaseButton>
          <BaseButton variant="primary" @click="resetting = null">Pronto</BaseButton>
        </template>
      </template>
    </BaseDialog>

    <ConfirmDialog
      :open="deleting !== null"
      title="Excluir conta"
      :message="`A conta de ${deleting?.name ?? ''} e tudo o que há nela (pacientes, avaliações, documentos e arquivos) serão apagados.`"
      :require-typing="deleting?.email ?? ''"
      confirm-label="Excluir conta"
      :busy="busy"
      @update:open="(value) => !value && (deleting = null)"
      @confirm="confirmDelete"
    />

    <BaseDialog
      :open="publishing !== null"
      :title="publishing?.id ? 'Atualizar modelo' : 'Publicar modelo'"
      @update:open="(value) => !value && (publishing = null)"
    >
      <form
        id="admin-view-form"
        v-if="publishing !== null"
        class="space-y-4"
        @submit.prevent="publish"
      >
        <BaseField label="Nome"><BaseInput v-model="publishing.name" required /></BaseField>
        <BaseField label="Descrição"><BaseTextarea v-model="publishing.description" /></BaseField>
        <fieldset>
          <legend class="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">
            Testes incluídos
          </legend>
          <div class="max-h-52 space-y-1 overflow-y-auto rounded-control border border-line p-2">
            <div v-for="item in roots" :key="item.id">
              <BaseCheckbox
                v-model="publishing.instrumentIds"
                :value="item.id"
                :label="item.name"
              />
            </div>
          </div>
        </fieldset>
        <BaseAlert tone="warn" size="sm">
          Tabelas de manuais comerciais podem ter direitos autorais. Publique só o que você pode
          compartilhar.
        </BaseAlert>
      </form>
      <template #footer>
        <BaseButton variant="ghost" @click="publishing = null">Cancelar</BaseButton>
        <BaseButton
          variant="primary"
          :loading="busy"
          :disabled="!publishing?.name.trim() || publishing.instrumentIds.length === 0"
          type="submit"
          form="admin-view-form"
        >
          Publicar
        </BaseButton>
      </template>
    </BaseDialog>

    <ConfirmDialog
      :open="removing !== null"
      title="Remover modelo"
      :message="`“${removing?.name ?? ''}” deixa de aparecer para novas cópias. Quem já copiou não perde nada.`"
      confirm-label="Remover"
      :busy="busy"
      @update:open="(value) => !value && (removing = null)"
      @confirm="removeTemplate"
    />
  </div>
</template>
