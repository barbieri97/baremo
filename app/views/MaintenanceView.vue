<script setup lang="ts">
/** Meus dados: trazer do desktop, conferir arquivos e ver o registro de ações. */
import { onMounted, ref } from 'vue'
import { api, upload } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import { formatDateTime, formatSize } from '../util/format'
import { useQueryTab } from '../util/query-tab'
import { Upload } from 'lucide-vue-next'
import BaseAlert from '../components/BaseAlert.vue'
import BaseButton from '../components/BaseButton.vue'
import BaseCard from '../components/BaseCard.vue'
import BaseProgress from '../components/BaseProgress.vue'
import BaseTable from '../components/BaseTable.vue'
import type { TableColumn } from '../components/BaseTable.vue'
import BaseTabs from '../components/BaseTabs.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import FileButton from '../components/FileButton.vue'
import PageHeader from '../components/PageHeader.vue'
import SectionHeader from '../components/SectionHeader.vue'
import { AUDIT_ACTION_LABELS } from '@shared/labels'
import type { ChannelOutput } from '@shared/contracts'

const TABS = [
  { value: 'importar', label: 'Trazer do desktop' },
  { value: 'arquivos', label: 'Armazenamento' },
  { value: 'registro', label: 'Registro de ações' }
] as const
type Tab = (typeof TABS)[number]['value']

const AUDIT_COLUMNS: TableColumn[] = [
  { key: 'when', label: 'Quando' },
  { key: 'action', label: 'Ação' },
  { key: 'summary', label: 'Resumo' }
]

interface DesktopPreview {
  token: string
  patients: number
  assessments: number
  results: number
  documents: number
  instruments: number
  attachments: number
  missingFiles: number
  alreadyImported: number
}

const appStore = useAppStore()
const catalog = useCatalogStore()
const tab = useQueryTab<Tab>(() => TABS.map((item) => item.value), 'importar')

const sending = ref<number | null>(null)
const preview = ref<DesktopPreview | null>(null)
const applying = ref(false)

const scan = ref<ChannelOutput<'maintenance:scanFiles'> | null>(null)
const quota = ref<ChannelOutput<'attachments:quota'> | null>(null)
const audit = ref<ChannelOutput<'maintenance:listAudit'>>([])
const busy = ref(false)
const cleanupOpen = ref(false)

async function load(): Promise<void> {
  try {
    ;[audit.value, quota.value] = await Promise.all([
      api('maintenance:listAudit', { limit: 200 }),
      api('attachments:quota')
    ])
  } catch (error) {
    appStore.notifyError(error)
  }
}

onMounted(load)

async function sendDesktop([file]: File[]): Promise<void> {
  if (!file) return
  sending.value = 0
  preview.value = null
  try {
    preview.value = await upload<DesktopPreview>('/api/desktop', file, {
      onProgress: (percent) => (sending.value = percent)
    })
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    sending.value = null
  }
}

async function applyDesktop(): Promise<void> {
  if (preview.value === null) return
  applying.value = true
  try {
    const result = await api('desktop:apply', { token: preview.value.token })
    preview.value = null
    await Promise.all([catalog.load(true), appStore.refresh(), load()])
    appStore.notify(
      'success',
      `${result.patients} paciente(s) e ${result.files} arquivo(s) trazidos do desktop.`
    )
  } catch (error) {
    preview.value = null
    appStore.notifyError(error)
  } finally {
    applying.value = false
  }
}

async function runScan(): Promise<void> {
  busy.value = true
  try {
    scan.value = await api('maintenance:scanFiles')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    busy.value = false
  }
}

async function confirmCleanup(): Promise<void> {
  busy.value = true
  try {
    const outcome = await api('maintenance:cleanupFiles', {
      deleteOrphanBlobs: true,
      removeBrokenReferences: true
    })
    appStore.notify(
      'success',
      `${outcome.blobsDeleted} arquivo(s) sem uso apagado(s) e ${outcome.referencesRemoved} registro(s) sem arquivo removido(s).`
    )
    await Promise.all([runScan(), load()])
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    busy.value = false
    cleanupOpen.value = false
  }
}
</script>

<template>
  <div class="p-4 md:p-6">
    <PageHeader
      title="Meus dados"
      subtitle="Para baixar tudo de um paciente, abra a ficha e use Exportar prontuário."
      class="mb-4"
    />
    <BaseTabs v-model="tab" :items="TABS" label="Seções dos meus dados" class="mb-4" />

    <BaseCard v-if="tab === 'importar'" as="section" padding="lg" class="max-w-3xl">
      <SectionHeader
        title="Trazer os dados do Baremo desktop"
        description="Pacientes, avaliações, resultados, documentos, catálogo e arquivos anexados."
        class="mb-4"
      />
      <ol class="mb-4 list-decimal space-y-1.5 pl-5 text-sm text-fg-secondary">
        <li>No computador, atualize o Baremo para a versão 0.19 e feche o aplicativo.</li>
        <li>
          Abra a pasta de dados do Baremo. No Windows, cole
          <code class="rounded-chip bg-surface-muted px-1 font-mono text-xs">%APPDATA%\baremo</code>
          no Explorador de Arquivos.
        </li>
        <li>
          Selecione <strong>baremo.db</strong> e a pasta <strong>arquivos</strong>, compacte os dois
          num .zip e envie aqui. Só o baremo.db também serve, sem os anexos.
        </li>
      </ol>

      <div v-if="sending !== null" class="mb-3">
        <p class="mb-1 text-xs text-fg-muted">
          {{ sending < 100 ? 'Enviando…' : 'Conferindo o arquivo…' }}
        </p>
        <BaseProgress :value="sending" label="Progresso do envio" />
      </div>

      <FileButton
        v-if="preview === null"
        accept=".db,.zip"
        variant="primary"
        size="md"
        :icon="Upload"
        :loading="sending !== null"
        @pick="sendDesktop"
      >
        Escolher arquivo
      </FileButton>

      <BaseAlert v-else title="Confira antes de importar">
        <dl class="my-2 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
          <div
            v-for="[label, value] in [
              ['Pacientes', preview.patients],
              ['Avaliações', preview.assessments],
              ['Resultados', preview.results],
              ['Documentos', preview.documents],
              ['Instrumentos', preview.instruments],
              ['Arquivos', preview.attachments]
            ]"
            :key="label"
            class="flex justify-between gap-3"
          >
            <dt>{{ label }}</dt>
            <dd class="tabular font-semibold">{{ value }}</dd>
          </div>
        </dl>
        <p v-if="preview.missingFiles > 0" class="mt-2 text-warn-strong">
          {{ preview.missingFiles }} arquivo(s) anexado(s) não vieram no envio. Os registros entram,
          mas o conteúdo não. Envie um .zip com a pasta arquivos para trazê-los.
        </p>
        <p v-if="preview.alreadyImported > 0" class="mt-2">
          {{ preview.alreadyImported }} paciente(s) já foram importados antes e não serão
          duplicados.
        </p>
        <div class="mt-3 flex gap-2">
          <BaseButton variant="primary" size="sm" :loading="applying" @click="applyDesktop">
            Importar
          </BaseButton>
          <BaseButton size="sm" :disabled="applying" @click="preview = null">Cancelar</BaseButton>
        </div>
      </BaseAlert>
      <p class="mt-4 text-xs text-fg-subtle">
        As chaves de IA e a base de referências não vêm. Cadastre-as de novo nas configurações.
      </p>
    </BaseCard>

    <BaseCard v-else-if="tab === 'arquivos'" as="section" padding="lg" class="max-w-3xl">
      <SectionHeader title="Arquivos" size="sm" class="mb-3">
        <template #actions>
          <BaseButton size="sm" :loading="busy" @click="runScan">Conferir arquivos</BaseButton>
        </template>
      </SectionHeader>
      <p class="text-sm text-fg-secondary">
        Seus anexos ocupam
        <strong class="tabular">{{ formatSize(quota?.totalBytes ?? 0) }}</strong>.
      </p>
      <p v-if="scan === null" class="mt-2 text-xs text-fg-subtle">
        A conferência procura arquivos sem uso e registros cujo arquivo sumiu.
      </p>
      <div v-else class="mt-3 space-y-2 text-sm text-fg-secondary">
        <p
          v-if="scan.orphanBlobs.length === 0 && scan.brokenReferences.length === 0"
          class="text-ok"
        >
          Tudo certo com os seus arquivos.
        </p>
        <template v-else>
          <p>
            {{ scan.orphanBlobs.length }} arquivo(s) sem uso ({{
              formatSize(scan.orphanBlobs.reduce((sum, blob) => sum + blob.sizeBytes, 0))
            }})
          </p>
          <p>{{ scan.brokenReferences.length }} registro(s) sem arquivo</p>
          <ul
            v-if="scan.brokenReferences.length > 0"
            class="max-h-32 list-disc overflow-y-auto pl-5 text-xs"
          >
            <li v-for="item in scan.brokenReferences" :key="item.attachmentId">
              {{ item.originalName }}
            </li>
          </ul>
          <BaseButton size="sm" variant="danger" @click="cleanupOpen = true">Limpar</BaseButton>
        </template>
      </div>
    </BaseCard>

    <BaseCard v-else class="overflow-x-auto">
      <BaseTable
        :columns="AUDIT_COLUMNS"
        density="comfortable"
        :empty-text="audit.length === 0 ? 'Nenhum registro ainda.' : null"
      >
        <tr v-for="entry in audit" :key="entry.id">
          <td class="tabular whitespace-nowrap text-xs text-fg-subtle">
            {{ formatDateTime(entry.timestamp) }}
          </td>
          <td class="text-fg-secondary">{{ AUDIT_ACTION_LABELS[entry.action] }}</td>
          <td class="text-fg-muted">{{ entry.summary }}</td>
        </tr>
      </BaseTable>
    </BaseCard>

    <ConfirmDialog
      v-model:open="cleanupOpen"
      title="Limpar arquivos"
      message="Arquivos sem uso serão apagados, e registros cujo arquivo sumiu serão removidos. Não há como desfazer."
      confirm-label="Limpar"
      :busy="busy"
      @confirm="confirmCleanup"
    />
  </div>
</template>
