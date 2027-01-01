<script setup lang="ts">
/** Arquivos do prontuário. O servidor confere o tipo real pelo conteúdo. */
import { computed, onMounted, ref } from 'vue'
import { api, download, errorMessage, upload } from '../api'
import { formatSize } from '../util/format'
import { Paperclip } from 'lucide-vue-next'
import FileButton from './FileButton.vue'
import BaseProgress from './BaseProgress.vue'
import { useAppStore } from '../stores/app'
import BaseButton from './BaseButton.vue'
import BaseDialog from './BaseDialog.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import AttachmentPreview from './AttachmentPreview.vue'
import SectionHeader from './SectionHeader.vue'
import BaseCard from './BaseCard.vue'
import BaseBadge from './BaseBadge.vue'
import BaseEmptyState from './BaseEmptyState.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import BaseTextarea from './BaseTextarea.vue'
import { formatIsoDate } from '@shared/domain/dates'
import type { Attachment } from '@shared/contracts/entities'

const props = defineProps<{
  patientId: string
  assessmentId: string | null
}>()

const appStore = useAppStore()

const attachments = ref<Attachment[]>([])
const loading = ref(false)
const dragging = ref(false)
const quota = ref<{ totalBytes: number; warnAboveBytes: number } | null>(null)

const previewing = ref<Attachment | null>(null)
const editing = ref<Attachment | null>(null)
const editForm = ref({ description: '', tags: '' })
const deleting = ref<Attachment | null>(null)
const deleteOpen = ref(false)

async function load(): Promise<void> {
  loading.value = true
  try {
    attachments.value = await api('attachments:list', {
      patientId: props.patientId,
      assessmentId: props.assessmentId,
      includeArchived: false
    })
    quota.value = await api('attachments:quota')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    loading.value = false
  }
}

onMounted(load)

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv,.txt,.mp3,.m4a,.wav,.mp4'
const sending = ref<{ name: string; percent: number } | null>(null)

async function sendFiles(files: File[]): Promise<void> {
  let added = 0
  for (const file of files) {
    sending.value = { name: file.name, percent: 0 }
    try {
      await upload('/api/anexos', file, {
        query: { paciente: props.patientId, avaliacao: props.assessmentId },
        onProgress: (percent) => (sending.value = { name: file.name, percent })
      })
      added++
    } catch (error) {
      appStore.notify('error', `${file.name}: ${errorMessage(error)}`)
    }
  }
  sending.value = null
  if (added > 0) {
    appStore.notify('success', `${added} arquivo(s) anexado(s).`)
    await load()
  }
}

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false
  await sendFiles([...(event.dataTransfer?.files ?? [])])
}

function openEdit(attachment: Attachment): void {
  editing.value = attachment
  editForm.value = {
    description: attachment.description ?? '',
    tags: attachment.tags.join(', ')
  }
}

async function saveEdit(): Promise<void> {
  if (editing.value === null) return
  try {
    await api('attachments:update', {
      id: editing.value.id,
      description: editForm.value.description.trim() || null,
      tags: editForm.value.tags
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0),
      assessmentId: editing.value.assessmentId
    })
    editing.value = null
    await load()
  } catch (error) {
    appStore.notifyError(error)
  }
}

async function confirmDelete(): Promise<void> {
  if (deleting.value === null) return
  try {
    await api('attachments:delete', { id: deleting.value.id })
    appStore.notify('success', 'Arquivo excluído.')
    await load()
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    deleteOpen.value = false
    deleting.value = null
  }
}

async function save(attachment: Attachment): Promise<void> {
  try {
    await download(`/api/arquivos/${attachment.id}?baixar`)
  } catch (error) {
    appStore.notifyError(error)
  }
}

/** Tipos com visualização na própria tela; o resto é baixado. */
function hasInternalPreview(mime: string): boolean {
  return mime.startsWith('image/') || mime.startsWith('audio/') || mime === 'application/pdf'
}

const overQuota = computed(
  () => quota.value !== null && quota.value.totalBytes > quota.value.warnAboveBytes
)
</script>

<template>
  <section>
    <SectionHeader title="Arquivos" :count="attachments.length" class="mb-2">
      <template #actions>
        <FileButton
          :accept="ACCEPT"
          multiple
          :icon="Paperclip"
          :loading="sending !== null"
          @pick="sendFiles"
        >
          Anexar arquivo
        </FileButton>
      </template>
    </SectionHeader>

    <p v-if="overQuota" class="mb-2 text-xs text-warn-strong">
      Seus arquivos já ocupam {{ formatSize(quota!.totalBytes) }}. Considere excluir os que não usa
      mais.
    </p>

    <BaseCard
      padding="sm"
      :variant="dragging ? 'accent' : 'default'"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <div v-if="sending !== null" class="mb-2">
        <p class="mb-1 text-xs text-fg-muted">Enviando {{ sending.name }}…</p>
        <BaseProgress :value="sending.percent" label="Progresso do envio" />
      </div>

      <BaseEmptyState v-if="loading" message="Carregando arquivos…" />

      <BaseEmptyState v-else-if="attachments.length === 0">
        Arraste arquivos aqui ou use "Anexar arquivo". Aceitos: PDF, PNG, JPEG, WebP, DOCX, XLSX,
        CSV, TXT, MP3, M4A, WAV e MP4, até 100 MB cada.
      </BaseEmptyState>

      <ul v-else class="divide-y divide-line">
        <li
          v-for="attachment in attachments"
          :key="attachment.id"
          class="flex flex-wrap items-center gap-3 py-2"
        >
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-fg">{{ attachment.originalName }}</p>
            <p class="text-xs text-fg-subtle">
              {{ attachment.detectedMime }} · {{ formatSize(attachment.sizeBytes) }} ·
              {{ formatIsoDate(attachment.createdAt.slice(0, 10)) }}
              <span v-if="attachment.description"> · {{ attachment.description }}</span>
            </p>
            <div v-if="attachment.tags.length > 0" class="mt-1 flex flex-wrap gap-1">
              <BaseBadge v-for="tag in attachment.tags" :key="tag">{{ tag }}</BaseBadge>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <BaseButton
              v-if="hasInternalPreview(attachment.detectedMime)"
              variant="link"
              size="sm"
              @click="previewing = attachment"
            >
              Visualizar
            </BaseButton>
            <BaseButton v-else variant="link" size="sm" @click="save(attachment)">
              Baixar
            </BaseButton>
            <BaseButton variant="link-muted" size="sm" @click="openEdit(attachment)">
              Editar
            </BaseButton>
            <BaseButton
              variant="link-danger"
              size="sm"
              @click="
                () => {
                  deleting = attachment
                  deleteOpen = true
                }
              "
            >
              Excluir
            </BaseButton>
          </div>
        </li>
      </ul>
    </BaseCard>

    <AttachmentPreview
      v-if="previewing !== null"
      :attachment="previewing"
      @close="previewing = null"
    />

    <BaseDialog
      :open="editing !== null"
      title="Editar arquivo"
      @update:open="(value) => !value && (editing = null)"
    >
      <div class="space-y-4">
        <BaseField id="attachment-description" label="Descrição">
          <BaseTextarea v-model="editForm.description" />
        </BaseField>
        <BaseField id="attachment-tags" label="Tags">
          <BaseInput v-model="editForm.tags" placeholder="Separadas por vírgula" />
        </BaseField>
      </div>

      <template #footer>
        <BaseButton variant="ghost" @click="editing = null">Cancelar</BaseButton>
        <BaseButton variant="primary" @click="saveEdit">Salvar</BaseButton>
      </template>
    </BaseDialog>

    <ConfirmDialog
      v-model:open="deleteOpen"
      title="Excluir arquivo"
      :message="`O arquivo &quot;${deleting?.originalName ?? ''}&quot; será removido do prontuário. Não há como recuperá-lo depois.`"
      confirm-label="Excluir"
      @confirm="confirmDelete"
    />
  </section>
</template>
