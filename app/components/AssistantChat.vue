<script setup lang="ts">
/** Conversa com o assistente. A mesma na tela cheia e no painel lateral. */
import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import {
  Copy,
  FileText,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  SendHorizontal,
  Square,
  Trash2
} from 'lucide-vue-next'
import { api, errorMessage, upload } from '../api'
import { useAppStore } from '../stores/app'
import { useAssistant } from '../util/assistant'
import { formatDateTime } from '../util/format'
import AssistantConfirmation from './AssistantConfirmation.vue'
import BaseButton from './BaseButton.vue'
import BaseDialog from './BaseDialog.vue'
import BaseEmptyState from './BaseEmptyState.vue'
import BaseField from './BaseField.vue'
import BaseIconButton from './BaseIconButton.vue'
import BaseInput from './BaseInput.vue'
import BaseSelect from './BaseSelect.vue'
import BaseTextarea from './BaseTextarea.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import FileButton from './FileButton.vue'
import MarkdownText from './MarkdownText.vue'
import ModelPicker from './ModelPicker.vue'
import SkillCommandMenu from './SkillCommandMenu.vue'
import type { SkillCommandItem } from './SkillCommandMenu.vue'
import ToolActivityAccordion from './ToolActivityAccordion.vue'
import type { Attachment } from '@shared/contracts/entities'

const props = withDefaults(
  defineProps<{
    patientId: string
    assessmentId?: string | null
    documentId?: string | null
    compact?: boolean
  }>(),
  { assessmentId: null, documentId: null, compact: false }
)

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.csv,.txt'

const appStore = useAppStore()
const router = useRouter()
const chat = useAssistant(props.patientId, () => ({
  assessmentId: props.assessmentId,
  documentId: props.documentId
}))
const {
  ready,
  config,
  granted,
  skills,
  sessions,
  session,
  sessionId,
  messages,
  callsByMessage,
  streaming,
  streamText,
  liveCalls,
  confirmation,
  model
} = chat

const suggestions = computed(() => {
  if (props.documentId !== null) {
    return [
      'Revise este documento e aponte trechos pouco claros',
      'O texto está de acordo com os resultados da avaliação?',
      'Sugira uma conclusão para este documento'
    ]
  }
  return [
    'Resuma os resultados e destaque o que está abaixo do esperado',
    'Quais pontos fortes e fragilidades aparecem na avaliação?',
    'Compare as avaliações deste paciente',
    'Escreva um rascunho de relatório com estes resultados'
  ]
})

// ─── Compor ──────────────────────────────────────────────────────────────────

const draft = ref('')
const files = ref<{ name: string }[]>([])
const attaching = ref(false)
const menu = ref<InstanceType<typeof SkillCommandMenu> | null>(null)
const menuDismissed = ref(false)

const menuItems = computed<SkillCommandItem[]>(() => {
  const query = /^\/([a-z0-9-]*)$/.exec(draft.value)?.[1]
  if (query === undefined || menuDismissed.value) return []
  return skills.value.filter((skill) => skill.name.includes(query))
})
const invokedSkill = computed(() => {
  const name = /^\/([a-z0-9-]+)(?:\s|$)/.exec(draft.value.trimStart())?.[1]
  return skills.value.find((skill) => skill.name === name) ?? null
})

async function attach(picked: File[]): Promise<void> {
  attaching.value = true
  for (const file of picked) {
    try {
      const saved = await upload<Attachment>('/api/anexos', file, {
        query: { paciente: props.patientId, avaliacao: props.assessmentId }
      })
      files.value.push({ name: saved.originalName })
    } catch (error) {
      appStore.notify('error', `${file.name}: ${errorMessage(error)}`)
    }
  }
  attaching.value = false
}

async function submit(text = draft.value): Promise<void> {
  if (streaming.value || model.value === '') return
  // O arquivo já está na ficha; o nome diz ao assistente qual deles abrir.
  const attached = files.value.map((file) => `“${file.name}”`).join(', ')
  const body = text.trim() || (attached ? 'Leia e resuma.' : '')
  if (body === '') return
  const message = attached ? `${body}\n\nArquivo anexado à ficha: ${attached}` : body
  const before = { draft: draft.value, files: files.value }
  draft.value = ''
  files.value = []
  if (!(await chat.send(message))) {
    draft.value = before.draft
    files.value = before.files
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (menuItems.value.length > 0) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      menuDismissed.value = true
      return
    }
    if (menu.value?.handleKey(event) === true) {
      event.preventDefault()
      return
    }
  }
  // `isComposing`: Enter que confirma um acento não envia a mensagem.
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    void submit()
  }
}

// ─── Rolagem ─────────────────────────────────────────────────────────────────

const transcript = ref<HTMLElement | null>(null)
let pinned = true

/** Quem rolou para cima para reler não é puxado de volta a cada palavra. */
function onScroll(): void {
  const element = transcript.value
  if (element) pinned = element.scrollHeight - element.scrollTop - element.clientHeight < 80
}

watch([ready, messages, streamText, () => liveCalls.value.length, streaming], async () => {
  await nextTick()
  const element = transcript.value
  if (element && pinned) element.scrollTop = element.scrollHeight
})
watch([sessionId, streaming], () => (pinned = true))

// ─── Respostas ───────────────────────────────────────────────────────────────

const lastReplyId = computed(
  () => messages.value.findLast((message) => message.role === 'model')?.id ?? null
)
const converting = ref<string | null>(null)

async function copy(text: string): Promise<void> {
  await navigator.clipboard.writeText(text)
  appStore.notify('success', 'Resposta copiada.')
}

async function toDocument(messageId: string): Promise<void> {
  converting.value = messageId
  try {
    const document = await api('ai:messageToDocument', {
      messageId,
      assessmentId: props.assessmentId
    })
    appStore.notify('success', 'Rascunho criado a partir da resposta.')
    await router.push(`/documentos/${document.id}`)
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    converting.value = null
  }
}

// ─── Conversas ───────────────────────────────────────────────────────────────

const renaming = ref<{ id: string; title: string } | null>(null)
const deleting = ref<{ id: string; title: string } | null>(null)

async function saveName(): Promise<void> {
  const target = renaming.value
  if (!target || target.title.trim() === '') return
  renaming.value = null
  await chat.rename(target.id, target.title.trim())
}

async function confirmDelete(): Promise<void> {
  const target = deleting.value
  deleting.value = null
  if (target) await chat.remove(target.id)
}

function startNew(): void {
  void chat.select(null)
}
</script>

<template>
  <div v-if="!ready" class="p-6 text-sm text-fg-subtle">Carregando…</div>

  <div
    v-else-if="!config?.enabled || !config.hasKey"
    class="flex flex-1 items-center justify-center p-6"
  >
    <BaseEmptyState
      title="Assistente desligado"
      :message="
        config?.hasKey
          ? 'Ative o assistente nas configurações para conversar.'
          : 'Cadastre sua chave da Vercel AI Gateway e ative o assistente. O resto do Baremo funciona sem ele.'
      "
      class="max-w-sm"
    >
      <template #actions>
        <RouterLink to="/configuracoes?aba=ia">
          <BaseButton variant="primary" tabindex="-1">Abrir configurações</BaseButton>
        </RouterLink>
      </template>
    </BaseEmptyState>
  </div>

  <div v-else-if="!granted" class="flex-1 overflow-y-auto p-6">
    <div class="mx-auto max-w-xl space-y-3 text-sm text-fg-secondary">
      <h2 class="text-base font-semibold text-fg">Autorize o uso com este paciente</h2>
      <p>
        Para responder, o assistente envia dados deste prontuário ao provedor do modelo que você
        escolheu, pela <strong>Vercel AI Gateway</strong> e com a sua chave. São serviços de
        terceiros, e cada provedor tem a própria regra de retenção. Na lista de modelos, o selo
        <em>Não guarda dados</em> mostra os que oferecem retenção zero.
      </p>
      <p v-if="config.pseudonymize">
        O nome vira iniciais, o nascimento vira idade, e responsável, escola, endereço e contatos
        não são enviados. <strong>Isso vale para o cadastro.</strong> Arquivos, documentos e
        transcrições são enviados como estão e podem conter nomes.
      </p>
      <p v-else class="text-warn-strong">
        A troca de dados pessoais está desligada nas configurações: o nome completo será enviado.
      </p>
      <p>
        A responsabilidade técnica pelos documentos é de quem assina. Confirme que você tem o
        consentimento do paciente ou do responsável para este uso.
      </p>
      <BaseButton variant="primary" @click="chat.grant">Concordo e autorizo</BaseButton>
    </div>
  </div>

  <div v-else class="flex min-h-0 flex-1">
    <aside
      v-if="!compact"
      class="flex w-64 shrink-0 flex-col border-r border-line bg-surface max-md:hidden"
    >
      <div class="p-3">
        <BaseButton
          class="w-full"
          size="sm"
          :icon="Plus"
          :disabled="streaming || sessionId === null"
          @click="startNew"
        >
          Nova conversa
        </BaseButton>
      </div>
      <ul class="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
        <li v-for="item in sessions" :key="item.id">
          <button
            type="button"
            class="w-full rounded-control px-2.5 py-2 text-left disabled:cursor-default"
            :class="
              sessionId === item.id
                ? 'bg-accent-soft text-accent-strong'
                : 'text-fg-secondary hover:bg-surface-muted'
            "
            :aria-current="sessionId === item.id ? 'true' : undefined"
            :disabled="streaming"
            @click="chat.select(item.id)"
          >
            <span class="line-clamp-2 text-sm leading-snug">{{ item.title }}</span>
            <span class="text-xs text-fg-faint">{{ formatDateTime(item.updatedAt) }}</span>
          </button>
        </li>
      </ul>
    </aside>

    <section class="flex min-w-0 flex-1 flex-col" aria-label="Conversa com o assistente">
      <div class="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
        <BaseSelect
          :model-value="sessionId ?? ''"
          size="xs"
          class="min-w-0 flex-1"
          :class="{ 'md:hidden': !compact }"
          aria-label="Conversa"
          :disabled="streaming"
          @update:model-value="chat.select($event ? String($event) : null)"
        >
          <option value="">Nova conversa</option>
          <option v-for="item in sessions" :key="item.id" :value="item.id">{{ item.title }}</option>
        </BaseSelect>
        <h2
          v-if="!compact"
          class="min-w-0 flex-1 truncate text-sm font-semibold text-fg max-md:hidden"
        >
          {{ session?.title ?? 'Nova conversa' }}
        </h2>
        <template v-if="session !== null">
          <BaseIconButton
            :icon="Pencil"
            label="Renomear conversa"
            @click="renaming = { id: session.id, title: session.title }"
          />
          <BaseIconButton
            :icon="Trash2"
            label="Excluir conversa"
            variant="danger"
            :disabled="streaming"
            @click="deleting = { id: session.id, title: session.title }"
          />
        </template>
        <ModelPicker
          kind="chat"
          compact
          :model-value="model"
          :disabled="streaming"
          @update:model-value="chat.setModel"
        />
      </div>

      <div ref="transcript" class="min-h-0 flex-1 overflow-y-auto px-4 py-5" @scroll="onScroll">
        <div class="mx-auto max-w-3xl space-y-5">
          <div v-if="messages.length === 0 && !streaming" :class="compact ? 'py-4' : 'py-12'">
            <p class="text-base font-semibold text-fg">Como posso ajudar com este caso?</p>
            <p class="mb-4 mt-1 text-sm text-fg-muted">
              Consulto só este paciente, e nada é gravado sem a sua confirmação.
            </p>
            <div class="grid gap-2" :class="{ 'sm:grid-cols-2': !compact }">
              <button
                v-for="suggestion in suggestions"
                :key="suggestion"
                type="button"
                class="rounded-control border border-line bg-surface px-3 py-2.5 text-left text-sm text-fg-secondary hover:border-accent-line hover:bg-accent-soft disabled:opacity-60"
                :disabled="model === ''"
                @click="submit(suggestion)"
              >
                {{ suggestion }}
              </button>
            </div>
            <p v-if="model === ''" class="mt-3 text-sm text-warn-strong">
              Escolha um modelo acima para começar.
            </p>
          </div>

          <template v-for="message in messages" :key="message.id">
            <div v-if="message.role === 'user'" class="flex justify-end">
              <p
                class="max-w-[85%] whitespace-pre-wrap rounded-surface bg-accent-soft px-4 py-2.5 text-sm text-fg"
              >
                {{ message.text }}
              </p>
            </div>
            <div v-else class="group">
              <MarkdownText :text="message.text" />
              <div class="mt-1.5 flex gap-1">
                <BaseIconButton
                  :icon="Copy"
                  label="Copiar resposta"
                  size="sm"
                  @click="copy(message.text)"
                />
                <BaseIconButton
                  :icon="FileText"
                  label="Transformar em documento"
                  size="sm"
                  :disabled="converting !== null || streaming"
                  @click="toDocument(message.id)"
                />
                <BaseIconButton
                  v-if="message.id === lastReplyId"
                  :icon="RefreshCw"
                  label="Refazer resposta"
                  size="sm"
                  :disabled="streaming"
                  @click="chat.regenerate"
                />
              </div>
            </div>
            <ToolActivityAccordion
              v-if="callsByMessage.has(message.id)"
              :calls="callsByMessage.get(message.id)!"
            />
          </template>

          <ToolActivityAccordion v-if="liveCalls.length > 0" :calls="liveCalls" open />
          <MarkdownText v-if="streamText !== ''" :text="streamText" />
          <p v-if="streaming && streamText === ''" class="animate-pulse text-sm text-fg-subtle">
            {{ liveCalls.length > 0 ? 'Consultando o prontuário…' : 'Pensando…' }}
          </p>
        </div>
      </div>

      <form class="border-t border-line bg-surface px-4 py-3" @submit.prevent="submit()">
        <div class="mx-auto max-w-3xl">
          <ul v-if="files.length > 0" class="mb-2 flex flex-wrap gap-1.5">
            <li
              v-for="(file, index) in files"
              :key="index"
              class="flex items-center gap-1.5 rounded-chip bg-surface-muted px-2 py-1 text-xs text-fg-secondary"
            >
              <Paperclip class="size-3" aria-hidden="true" />
              {{ file.name }}
            </li>
          </ul>
          <div class="relative flex items-end gap-2">
            <SkillCommandMenu
              ref="menu"
              :items="menuItems"
              @pick="(item) => (draft = `/${item.name} `)"
            />
            <BaseTextarea
              v-model="draft"
              rows="2"
              class="max-h-48 flex-1 resize-none field-sizing-content"
              aria-label="Mensagem ao assistente"
              placeholder="Pergunte ou peça um rascunho"
              @keydown="onKeydown"
              @input="menuDismissed = false"
            />
            <FileButton
              :accept="ACCEPT"
              multiple
              size="md"
              :icon="Paperclip"
              :loading="attaching"
              @pick="attach"
            >
              <span class="sr-only">Anexar arquivo</span>
            </FileButton>
            <BaseButton v-if="streaming" :icon="Square" @click="chat.cancel">Parar</BaseButton>
            <BaseButton
              v-else
              type="submit"
              variant="primary"
              :icon="SendHorizontal"
              :disabled="(draft.trim() === '' && files.length === 0) || attaching || model === ''"
            >
              Enviar
            </BaseButton>
          </div>
          <p v-if="invokedSkill !== null" class="mt-1 text-xs text-accent-strong">
            A skill <span class="font-mono">/{{ invokedSkill.name }}</span> será aplicada.
          </p>
          <p class="mt-1.5 text-xs text-fg-faint">
            <template v-if="skills.length > 0">Digite / para usar uma skill. </template>
            O assistente pode errar e não substitui o julgamento clínico.
          </p>
        </div>
      </form>
    </section>

    <AssistantConfirmation :request="confirmation" @respond="chat.respond" />

    <BaseDialog
      :open="renaming !== null"
      title="Renomear conversa"
      @update:open="(value) => !value && (renaming = null)"
    >
      <form id="assistant-chat-form" v-if="renaming !== null" @submit.prevent="saveName">
        <BaseField label="Nome"><BaseInput v-model="renaming.title" maxlength="200" /></BaseField>
      </form>
      <template #footer>
        <BaseButton variant="ghost" @click="renaming = null">Cancelar</BaseButton>
        <BaseButton variant="primary" type="submit" form="assistant-chat-form">Salvar</BaseButton>
      </template>
    </BaseDialog>

    <ConfirmDialog
      :open="deleting !== null"
      title="Excluir conversa"
      :message="`“${deleting?.title ?? ''}” será apagada. Documentos criados a partir dela continuam.`"
      confirm-label="Excluir"
      @update:open="(value) => !value && (deleting = null)"
      @confirm="confirmDelete"
    />
  </div>
</template>
