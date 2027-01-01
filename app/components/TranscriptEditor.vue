<script setup lang="ts">
/** Revisão da transcrição: nomear quem fala, corrigir o texto, ouvir e usar. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { ArrowLeft, Copy, FileText, Play, Trash2 } from 'lucide-vue-next'
import BaseAlert from './BaseAlert.vue'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseField from './BaseField.vue'
import BaseIconButton from './BaseIconButton.vue'
import BaseInput from './BaseInput.vue'
import BaseSelect from './BaseSelect.vue'
import FileButton from './FileButton.vue'
import { formatTimestamp, transcriptToText } from '@shared/domain/transcript'
import { speakerLabel } from '@shared/contracts/transcription'
import type { TranscriptionDetail, TranscriptSegment } from '@shared/contracts/transcription'

const props = defineProps<{ id: string; audio: File | null }>()
const emit = defineEmits<{ close: [] }>()

const SUGGESTIONS = ['Profissional', 'Paciente', 'Responsável', 'Mãe', 'Pai', 'Professora']
const DOTS = ['bg-accent', 'bg-warn', 'bg-ok', 'bg-danger', 'bg-fg-subtle']
const SAVE_DELAY = 1200

const router = useRouter()
const appStore = useAppStore()
const item = ref<TranscriptionDetail | null>(null)
const saveState = ref<'idle' | 'pending' | 'saving' | 'saved'>('idle')
const creating = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

onMounted(async () => {
  try {
    item.value = await api('transcriptions:get', { id: props.id })
  } catch (error) {
    appStore.notifyError(error)
    emit('close')
  }
})

const speakers = computed(() => [
  ...new Set((item.value?.segments ?? []).map((segment) => segment.speaker))
])
const nameOf = (speaker: string): string => speakerLabel(item.value!.speakers, speaker)
const dotOf = (speaker: string): string => DOTS[speakers.value.indexOf(speaker) % DOTS.length]!

function changed(): void {
  saveState.value = 'pending'
  clearTimeout(timer)
  timer = setTimeout(save, SAVE_DELAY)
}

async function save(): Promise<boolean> {
  clearTimeout(timer)
  const current = item.value
  if (current === null) return false
  saveState.value = 'saving'
  try {
    await api('transcriptions:update', {
      id: current.id,
      title: current.title.trim() || 'Transcrição',
      segments: current.segments,
      speakers: current.speakers
    })
    // Uma edição feita durante o envio continua pendente.
    if (saveState.value === 'saving') saveState.value = 'saved'
    return true
  } catch (error) {
    saveState.value = 'pending'
    appStore.notifyError(error)
    return false
  }
}

async function flush(): Promise<boolean> {
  return saveState.value === 'pending' ? await save() : true
}

async function close(): Promise<void> {
  if (await flush()) emit('close')
}

function rename(speaker: string, name: string): void {
  item.value!.speakers = { ...item.value!.speakers, [speaker]: name }
  changed()
}

function remove(index: number): void {
  item.value!.segments.splice(index, 1)
  changed()
}

async function copy(): Promise<void> {
  const current = item.value!
  await navigator.clipboard.writeText(transcriptToText(current.segments, current.speakers))
  appStore.notify('success', 'Transcrição copiada.')
}

async function createDocument(): Promise<void> {
  creating.value = true
  try {
    if (!(await flush())) return
    const document = await api('transcriptions:createDocument', { id: props.id })
    await router.push(`/documentos/${document.id}`)
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    creating.value = false
  }
}

// ─── Ouvir ───────────────────────────────────────────────────────────────────

const player = ref<HTMLAudioElement | null>(null)
const audioUrl = ref<string | null>(null)
let stopAt = Infinity

function useAudio([file]: (File | null)[]): void {
  if (audioUrl.value !== null) URL.revokeObjectURL(audioUrl.value)
  audioUrl.value = file ? URL.createObjectURL(file) : null
}
useAudio([props.audio])

onBeforeUnmount(() => {
  if (saveState.value === 'pending') void save()
  useAudio([null])
})

function play(segment: TranscriptSegment): void {
  if (!player.value) return
  player.value.currentTime = segment.start
  stopAt = segment.end
  void player.value.play()
}

function onTime(): void {
  if (player.value && player.value.currentTime >= stopAt) {
    player.value.pause()
    stopAt = Infinity
  }
}
</script>

<template>
  <section>
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <BaseButton variant="link-muted" size="sm" :icon="ArrowLeft" @click="close">
        Transcrições
      </BaseButton>
      <span class="text-xs text-fg-faint" role="status">
        {{
          { idle: '', pending: 'Alterações não salvas', saving: 'Salvando…', saved: 'Salvo' }[
            saveState
          ]
        }}
      </span>
      <div class="ml-auto flex gap-2">
        <BaseButton size="sm" :icon="Copy" @click="copy">Copiar</BaseButton>
        <BaseButton
          size="sm"
          variant="primary"
          :icon="FileText"
          :loading="creating"
          @click="createDocument"
        >
          Criar documento
        </BaseButton>
      </div>
    </div>

    <template v-if="item !== null">
      <BaseAlert v-if="item.simulated" tone="warn" size="sm" class="mb-3">
        Este texto é fictício, gerado pelo modo de teste. Não veio do áudio enviado.
      </BaseAlert>

      <BaseCard padding="md" class="mb-3 space-y-4">
        <BaseField label="Título">
          <BaseInput v-model="item.title" class="max-w-lg" @input="changed" />
        </BaseField>
        <div>
          <p class="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">
            Quem está falando
          </p>
          <div class="flex flex-wrap gap-3">
            <label v-for="speaker in speakers" :key="speaker" class="flex items-center gap-2">
              <span class="size-2.5 rounded-full" :class="dotOf(speaker)" aria-hidden="true" />
              <BaseInput
                :model-value="item.speakers[speaker] ?? ''"
                size="sm"
                class="w-40"
                list="nomes-de-falantes"
                :placeholder="`Falante ${speaker}`"
                :aria-label="`Nome do falante ${speaker}`"
                @update:model-value="rename(speaker, String($event ?? ''))"
              />
            </label>
          </div>
          <datalist id="nomes-de-falantes">
            <option v-for="name in SUGGESTIONS" :key="name" :value="name" />
          </datalist>
        </div>
        <audio
          v-if="audioUrl !== null"
          ref="player"
          :src="audioUrl"
          controls
          class="w-full"
          @timeupdate="onTime"
        />
        <div v-else class="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
          <FileButton accept="audio/*,video/mp4" @pick="useAudio">
            Abrir o áudio para ouvir
          </FileButton>
          O arquivo é lido do seu computador e não é enviado.
        </div>
      </BaseCard>

      <BaseCard>
        <ol class="divide-y divide-line">
          <li
            v-for="(segment, index) in item.segments"
            :key="index"
            class="group flex flex-wrap gap-x-3 gap-y-1 px-4 py-3 sm:flex-nowrap"
          >
            <div class="flex w-full shrink-0 items-start gap-2 sm:w-52">
              <span
                class="mt-1.5 size-2.5 shrink-0 rounded-full"
                :class="dotOf(segment.speaker)"
                aria-hidden="true"
              />
              <div class="min-w-0 flex-1">
                <BaseSelect
                  v-model="segment.speaker"
                  size="xs"
                  :aria-label="`Quem fala em ${formatTimestamp(segment.start)}`"
                  @change="changed"
                >
                  <option v-for="speaker in speakers" :key="speaker" :value="speaker">
                    {{ nameOf(speaker) }}
                  </option>
                </BaseSelect>
                <span class="tabular mt-1 flex items-center gap-1 text-xs text-fg-faint">
                  <BaseIconButton
                    v-if="audioUrl !== null"
                    :icon="Play"
                    :label="`Ouvir a partir de ${formatTimestamp(segment.start)}`"
                    size="sm"
                    variant="accent"
                    @click="play(segment)"
                  />
                  {{ formatTimestamp(segment.start) }}
                </span>
              </div>
            </div>
            <textarea
              v-model="segment.text"
              rows="1"
              class="field-sizing-content min-w-0 flex-1 resize-none rounded-chip border border-transparent bg-transparent px-2 py-1 text-sm leading-relaxed text-fg hover:border-line focus:border-line-strong"
              :aria-label="`Texto em ${formatTimestamp(segment.start)}`"
              @input="changed"
            />
            <BaseIconButton
              :icon="Trash2"
              label="Remover trecho"
              class="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
              @click="remove(index)"
            />
          </li>
        </ol>
      </BaseCard>
    </template>
  </section>
</template>
