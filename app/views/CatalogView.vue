<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api, download, upload } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import { useQueryTab } from '../util/query-tab'
import { Download, FileSpreadsheet, LibraryBig, Upload } from 'lucide-vue-next'
import BaseAlert from '../components/BaseAlert.vue'
import BaseButton from '../components/BaseButton.vue'
import BaseDialog from '../components/BaseDialog.vue'
import BaseMenu from '../components/BaseMenu.vue'
import BaseTabs from '../components/BaseTabs.vue'
import CatalogDraftEditor from '../components/CatalogDraftEditor.vue'
import FileButton from '../components/FileButton.vue'
import FunctionsPanel from '../components/FunctionsPanel.vue'
import InstrumentsPanel from '../components/InstrumentsPanel.vue'
import PageHeader from '../components/PageHeader.vue'
import type { CatalogTemplate } from '@shared/contracts/account'
import type { CatalogDraft } from '@shared/contracts/catalog'

const appStore = useAppStore()
const catalog = useCatalogStore()
const tab = useQueryTab<'instrumentos' | 'funcoes'>(
  () => ['instrumentos', 'funcoes'],
  'instrumentos'
)
const TABS = [
  { value: 'instrumentos', label: 'Instrumentos' },
  { value: 'funcoes', label: 'Funções cognitivas' }
] as const

const draft = ref<CatalogDraft | null>(null)
const reading = ref(false)
const templates = ref<CatalogTemplate[]>([])
const templatesOpen = ref(false)

onMounted(async () => {
  try {
    ;[templates.value] = await Promise.all([api('templates:list'), catalog.load(true)])
  } catch (error) {
    appStore.notifyError(error)
  }
})

async function read(files: File[]): Promise<void> {
  reading.value = true
  try {
    draft.value = await upload<CatalogDraft>('/api/catalogo/importar', files[0]!)
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    reading.value = false
  }
}

async function openTemplate(id: string): Promise<void> {
  try {
    draft.value = await api('templates:open', { id })
    templatesOpen.value = false
  } catch (error) {
    appStore.notifyError(error)
  }
}

const save = (path: string) => (): Promise<void> => download(path).catch(appStore.notifyError)

const menu = computed(() => [
  {
    label: 'Baixar planilha modelo',
    icon: FileSpreadsheet,
    run: save('/api/catalogo/planilha-modelo')
  },
  ...(templates.value.length > 0
    ? [
        {
          label: 'Copiar um modelo pronto',
          icon: LibraryBig,
          run: () => (templatesOpen.value = true)
        }
      ]
    : []),
  ...(catalog.instruments.length > 0
    ? [{ label: 'Exportar meu catálogo', icon: Download, run: save('/api/catalogo/exportar') }]
    : [])
])
</script>

<template>
  <div class="p-6">
    <template v-if="draft !== null">
      <PageHeader
        title="Conferir importação"
        :subtitle="`${draft.fileName} · nada é gravado até você confirmar`"
        class="mb-5"
      />
      <CatalogDraftEditor :initial="draft" @done="draft = null" @cancel="draft = null" />
    </template>

    <template v-else>
      <PageHeader
        title="Catálogo"
        subtitle="Testes, subtestes, faixas e funções que você usa nas avaliações."
        class="mb-4"
      >
        <template #actions>
          <FileButton
            accept=".xlsx,.csv,.json,.pdf,.docx,.txt"
            :icon="Upload"
            :loading="reading"
            @pick="read"
          >
            Importar arquivo
          </FileButton>
          <BaseMenu :items="menu" label="Mais opções do catálogo" />
        </template>
      </PageHeader>

      <BaseAlert v-if="reading" class="mb-4">
        Lendo o arquivo. PDF e Word são lidos pela IA e podem levar um ou dois minutos.
      </BaseAlert>
      <BaseAlert
        v-if="catalog.loaded && catalog.instruments.length === 0"
        title="Comece por um arquivo"
        class="mb-4"
      >
        A planilha modelo é lida sem IA. PDF, Word e outras planilhas precisam da sua chave de IA.
        <template #actions>
          <BaseButton
            size="sm"
            :icon="FileSpreadsheet"
            @click="save('/api/catalogo/planilha-modelo')()"
          >
            Baixar planilha modelo
          </BaseButton>
          <BaseButton v-if="templates.length > 0" size="sm" @click="templatesOpen = true">
            Ver modelos prontos
          </BaseButton>
        </template>
      </BaseAlert>

      <BaseTabs v-model="tab" :items="TABS" label="Catálogo" class="mb-5" />
      <InstrumentsPanel v-if="tab === 'instrumentos'" />
      <FunctionsPanel v-else />
    </template>

    <BaseDialog
      v-model:open="templatesOpen"
      title="Modelos prontos"
      description="A cópia é sua: você pode adaptar sem mudar o original."
    >
      <ul class="divide-y divide-line">
        <li v-for="template in templates" :key="template.id" class="flex items-center gap-3 py-3">
          <div class="min-w-0 flex-1">
            <p class="font-medium text-fg">{{ template.name }}</p>
            <p v-if="template.description" class="text-sm text-fg-muted">
              {{ template.description }}
            </p>
            <p class="text-xs text-fg-subtle">
              {{ template.instrumentCount }} teste(s) e subteste(s)
            </p>
          </div>
          <BaseButton size="sm" @click="openTemplate(template.id)">Conferir e copiar</BaseButton>
        </li>
      </ul>
    </BaseDialog>
  </div>
</template>
