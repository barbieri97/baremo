<script setup lang="ts">
/** Transcrições do paciente: enviar o áudio, acompanhar, revisar e usar. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, upload } from '../api'
import { useAppStore } from '../stores/app'
import { formatDateTime } from '../util/format'
import { AudioLines, Mic } from 'lucide-vue-next'
import BaseAlert from './BaseAlert.vue'
import BaseBadge from './BaseBadge.vue'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseCheckbox from './BaseCheckbox.vue'
import BaseDialog from './BaseDialog.vue'
import BaseEmptyState from './BaseEmptyState.vue'
import BaseProgress from './BaseProgress.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import FileButton from './FileButton.vue'
import SectionHeader from './SectionHeader.vue'
import TranscriptEditor from './TranscriptEditor.vue'
import { formatTimestamp } from '@shared/domain/transcript'
import type { Transcription } from '@shared/contracts/transcription'

const props = defineProps<{ patientId: string; assessmentId: string | null }>()

const ACCEPT = 'audio/*,video/mp4,.mp3,.m4a,.wav,.ogg,.opus,.flac,.aac,.webm,.mp4'
const STATUS = {
  queued: { label: 'Na fila', tone: 'neutral' },
  processing: { label: 'Transcrevendo', tone: 'accent' },
  ready: { label: 'Pronta', tone: 'ok' },
  failed: { label: 'Falhou', tone: 'danger' }
} as const

const appStore = useAppStore()
const items = ref<Transcription[] | null>(null)
const openId = ref<string | null>(null)
const deleting = ref<Transcription | null>(null)
const simulated = ref(false)
const hasKey = ref(true)

const file = ref<File | null>(null)
const consent = ref(false)
const progress = ref<number | null>(null)

/** O áudio só existe no computador da pessoa: serve para ouvir durante a revisão. */
const localAudio = ref(new Map<string, File>())

const running = computed(
  () =>
    items.value?.some((item) => item.status === 'queued' || item.status === 'processing') ?? false
)
let timer: ReturnType<typeof setTimeout> | undefined

async function load(): Promise<void> {
  clearTimeout(timer)
  try {
    items.value = await api('transcriptions:list', {
      patientId: props.patientId,
      assessmentId: props.assessmentId
    })
  } catch (error) {
    appStore.notifyError(error)
  }
  if (running.value) timer = setTimeout(load, 2000)
}

onMounted(async () => {
  await load()
  try {
    const config = await api('ai:getConfig')
    simulated.value = config.transcriptionMode === 'simulada'
    hasKey.value = config.hasKey
  } catch (error) {
    appStore.notifyError(error)
  }
})
onBeforeUnmount(() => clearTimeout(timer))

function choose([picked]: File[]): void {
  file.value = picked ?? null
  consent.value = false
}

async function send(): Promise<void> {
  const picked = file.value
  if (picked === null || !consent.value) return
  progress.value = 0
  try {
    const created = await upload<Transcription>('/api/transcricoes', picked, {
      query: {
        paciente: props.patientId,
        avaliacao: props.assessmentId,
        consentimento: 'sim'
      },
      onProgress: (percent) => (progress.value = percent)
    })
    localAudio.value.set(created.id, picked)
    file.value = null
    await load()
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    progress.value = null
  }
}

async function retry(item: Transcription): Promise<void> {
  try {
    await api('transcriptions:retry', { id: item.id })
    await load()
  } catch (error) {
    appStore.notifyError(error)
  }
}

async function confirmDelete(): Promise<void> {
  const item = deleting.value
  if (item === null) return
  try {
    await api('transcriptions:delete', { id: item.id })
    await load()
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    deleting.value = null
  }
}
</script>

<template>
  <TranscriptEditor
    v-if="openId !== null"
    :id="openId"
    :audio="localAudio.get(openId) ?? null"
    @close="
      () => {
        openId = null
        void load()
      }
    "
  />

  <section v-else>
    <SectionHeader
      title="Transcrições"
      :count="items?.length"
      description="O áudio vira texto, com cada pessoa identificada, e é apagado do servidor em seguida."
      class="mb-3"
    >
      <template #actions>
        <FileButton
          :accept="ACCEPT"
          variant="primary"
          :icon="Mic"
          :disabled="!hasKey && !simulated"
          @pick="choose"
        >
          Transcrever áudio
        </FileButton>
      </template>
    </SectionHeader>

    <BaseAlert v-if="simulated" tone="warn" size="sm" class="mb-3">
      Modo de teste: o texto gerado é fictício e o áudio não sai deste servidor.
    </BaseAlert>
    <BaseAlert v-else-if="!hasKey" size="sm" class="mb-3">
      Para transcrever, cadastre sua chave da Vercel AI Gateway em
      <RouterLink to="/configuracoes?aba=ia" class="text-accent underline">Configurações</RouterLink
      >.
    </BaseAlert>

    <BaseCard>
      <BaseEmptyState v-if="items === null" message="Carregando transcrições…" />
      <BaseEmptyState
        v-else-if="items.length === 0"
        title="Nenhuma transcrição"
        message="Envie a gravação de uma entrevista ou devolutiva: MP3, M4A, WAV e outros, até 2 horas."
        class="px-4"
      />
      <ul v-else class="divide-y divide-line">
        <li
          v-for="item in items"
          :key="item.id"
          class="flex flex-wrap items-center gap-3 px-4 py-3"
        >
          <AudioLines class="size-5 shrink-0 text-fg-faint" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-fg">{{ item.title }}</p>
            <p class="text-xs text-fg-subtle">
              {{ formatDateTime(item.createdAt) }}
              <template v-if="item.durationSeconds !== null">
                · {{ formatTimestamp(item.durationSeconds) }}
              </template>
              <template v-if="item.simulated"> · texto fictício</template>
            </p>
            <p v-if="item.error !== null" class="mt-0.5 text-xs text-danger">
              {{ item.error }}
              <template v-if="item.audioStored">
                O áudio fica guardado por até 24 horas para uma nova tentativa.
              </template>
            </p>
          </div>
          <BaseBadge :tone="STATUS[item.status].tone">{{ STATUS[item.status].label }}</BaseBadge>
          <BaseButton v-if="item.status === 'ready'" size="sm" @click="openId = item.id">
            Abrir
          </BaseButton>
          <BaseButton
            v-else-if="item.status === 'failed' && item.audioStored"
            size="sm"
            @click="retry(item)"
          >
            Tentar de novo
          </BaseButton>
          <BaseButton variant="link-danger" size="sm" @click="deleting = item">Excluir</BaseButton>
        </li>
      </ul>
    </BaseCard>

    <BaseDialog
      :open="file !== null"
      title="Transcrever áudio"
      @update:open="(value) => !value && progress === null && (file = null)"
    >
      <p class="text-sm text-fg-secondary">
        <strong>{{ file?.name }}</strong>
      </p>
      <p class="mt-2 text-sm text-fg-muted">
        {{
          simulated
            ? 'Neste servidor de teste, o áudio não é enviado a ninguém e o texto é fictício.'
            : 'O áudio será enviado ao provedor de transcrição pela Vercel, com a sua chave. Nele há nomes e vozes, que não podem ser trocados antes do envio.'
        }}
      </p>
      <BaseCheckbox v-model="consent" class="mt-4">
        As pessoas gravadas, ou seus responsáveis, autorizaram a gravação e a transcrição.
      </BaseCheckbox>
      <div v-if="progress !== null" class="mt-4">
        <p class="mb-1 text-xs text-fg-muted">Enviando…</p>
        <BaseProgress :value="progress" label="Progresso do envio" />
      </div>
      <template #footer>
        <BaseButton variant="ghost" :disabled="progress !== null" @click="file = null">
          Cancelar
        </BaseButton>
        <BaseButton
          variant="primary"
          :disabled="!consent"
          :loading="progress !== null"
          @click="send"
        >
          Transcrever
        </BaseButton>
      </template>
    </BaseDialog>

    <ConfirmDialog
      :open="deleting !== null"
      title="Excluir transcrição"
      :message="`O texto de “${deleting?.title ?? ''}” será apagado. Documentos criados a partir dele continuam.`"
      confirm-label="Excluir"
      @update:open="(value) => !value && (deleting = null)"
      @confirm="confirmDelete"
    />
  </section>
</template>
