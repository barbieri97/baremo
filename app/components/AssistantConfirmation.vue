<script setup lang="ts">
/** Toda gravação pedida pelo assistente passa por aqui antes de acontecer. */
import { computed, ref, watch } from 'vue'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseCheckbox from './BaseCheckbox.vue'
import BaseDialog from './BaseDialog.vue'
import BaseTable from './BaseTable.vue'
import type { TableColumn } from './BaseTable.vue'
import type { AiCatalogPreview, AiStreamEvent } from '@shared/contracts/entities-ai'

export type ConfirmationRequest = Extract<AiStreamEvent, { kind: 'confirmation_required' }>
type DiffKind = NonNullable<ConfirmationRequest['blockDiff']>[number]['kind']

const props = defineProps<{ request: ConfirmationRequest | null }>()
const emit = defineEmits<{ respond: [approved: boolean, accepted: number[] | null] }>()

const RESULT_COLUMNS: TableColumn[] = [
  { key: 'accept', class: 'w-8' },
  { key: 'instrument', label: 'Instrumento' },
  { key: 'scoreType', label: 'Tipo' },
  { key: 'value', label: 'Valor', align: 'right' },
  { key: 'classification', label: 'Classificação' }
]

const CATALOG_ACTION_LABELS: Record<AiCatalogPreview['action'], string> = {
  create: 'Cadastrar',
  update: 'Editar',
  delete: 'Excluir'
}

const CATALOG_ENTITY_LABELS: Record<AiCatalogPreview['entity'], string> = {
  instrument: 'instrumento',
  cognitive_function: 'função cognitiva'
}

const isCatalogDelete = computed(() => props.request?.catalogPreview?.action === 'delete')

/** Blocos que o profissional aceitou. Começa vazio: aceitar é ato deliberado. */
const acceptedBlocks = ref<Set<number>>(new Set())

const changedBlocks = computed(
  () => props.request?.blockDiff?.filter((entry) => entry.kind !== 'keep') ?? []
)

function toggleBlock(index: number): void {
  const next = new Set(acceptedBlocks.value)
  if (next.has(index)) next.delete(index)
  else next.add(index)
  acceptedBlocks.value = next
}

function acceptAllBlocks(): void {
  acceptedBlocks.value = new Set(changedBlocks.value.map((entry) => entry.index))
}

const resultRows = computed(() => props.request?.resultPreview ?? [])
const selectableRows = computed(() => resultRows.value.filter((row) => row.status !== 'invalid'))

/** Com diff ou tabela de resultados, autorizar exige ter marcado alguma coisa. */
const needsSelection = computed(() => changedBlocks.value.length > 0 || resultRows.value.length > 0)

function acceptAllRows(): void {
  acceptedBlocks.value = new Set(selectableRows.value.map((row) => row.index))
}

function formatScore(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('pt-BR')
}

const DIFF_LABELS: Record<DiffKind, string> = {
  keep: 'Sem alteração',
  insert: 'Trecho novo',
  delete: 'Trecho removido',
  replace: 'Trecho reescrito'
}

// Linhas novas já vêm marcadas; substituir um resultado gravado, não: é sempre
// um ato deliberado.
watch(
  () => props.request,
  (request) => {
    acceptedBlocks.value = new Set(
      (request?.resultPreview ?? []).filter((row) => row.status === 'new').map((row) => row.index)
    )
  }
)

function respond(approved: boolean): void {
  const selects = props.request?.blockDiff != null || props.request?.resultPreview != null
  // Sem diff nem tabela, a proposta é aplicada inteira.
  emit('respond', approved, selects && approved ? [...acceptedBlocks.value] : null)
}
</script>

<template>
  <BaseDialog
    :open="request !== null"
    title="O assistente pede autorização para gravar"
    wide
    @update:open="(value) => !value && respond(false)"
  >
    <p class="text-sm text-fg-secondary">{{ request?.preview }}</p>

    <!-- §10.6 — edição de documento existente vai para revisão bloco a bloco. -->
    <div v-if="changedBlocks.length > 0" class="mt-4">
      <div class="mb-2 flex items-center justify-between">
        <p class="text-xs font-semibold uppercase tracking-wide text-fg-subtle">
          Alterações propostas ({{ acceptedBlocks.size }} de {{ changedBlocks.length }} aceitas)
        </p>
        <BaseButton variant="link" size="sm" @click="acceptAllBlocks">Aceitar todas</BaseButton>
      </div>

      <ul class="max-h-80 space-y-2 overflow-y-auto">
        <li
          v-for="entry in changedBlocks"
          :key="entry.index"
          class="rounded-chip border p-2"
          :class="
            acceptedBlocks.has(entry.index) ? 'border-ok bg-ok-soft' : 'border-line bg-surface'
          "
        >
          <BaseCheckbox
            :model-value="acceptedBlocks.has(entry.index)"
            class="w-full cursor-pointer"
            @update:model-value="toggleBlock(entry.index)"
          >
            <span class="text-xs font-semibold uppercase tracking-wide text-fg-subtle">
              {{ DIFF_LABELS[entry.kind] }}
            </span>
            <template #description>
              <span
                v-if="entry.before !== null"
                class="mt-1 block whitespace-pre-wrap text-danger-strong line-through"
              >
                {{ entry.before }}
              </span>
              <span v-if="entry.after !== null" class="mt-1 block whitespace-pre-wrap text-fg">
                {{ entry.after }}
              </span>
            </template>
          </BaseCheckbox>
        </li>
      </ul>

      <p class="mt-2 text-xs text-fg-subtle">
        O que não for aceito permanece como está hoje — rejeitar significa "nada muda aqui".
      </p>
    </div>

    <!-- Resultados propostos: aceitos linha a linha, como no lançamento manual. -->
    <div v-if="resultRows.length > 0" class="mt-4" data-testid="result-import-preview">
      <div class="mb-2 flex items-center justify-between">
        <p class="text-xs font-semibold uppercase tracking-wide text-fg-subtle">
          Resultados propostos ({{ acceptedBlocks.size }} de {{ selectableRows.length }}
          aceitos)
        </p>
        <BaseButton variant="link" size="sm" @click="acceptAllRows">Aceitar todos</BaseButton>
      </div>

      <BaseCard class="max-h-80 overflow-y-auto">
        <BaseTable :columns="RESULT_COLUMNS" density="compact" size="sm" sticky>
          <tr
            v-for="row in resultRows"
            :key="row.index"
            class="align-top"
            :class="{
              'bg-warn-soft': row.status === 'overwrite',
              'bg-danger-soft text-fg-subtle': row.status === 'invalid'
            }"
          >
            <td>
              <BaseCheckbox
                :model-value="acceptedBlocks.has(row.index)"
                :aria-label="`Aceitar ${row.instrumentName}`"
                :disabled="row.status === 'invalid'"
                @update:model-value="toggleBlock(row.index)"
              />
            </td>
            <td class="text-fg">
              {{ row.instrumentName }}
              <span v-if="row.error" class="block text-danger-strong">{{ row.error }}</span>
              <span v-else-if="row.status === 'overwrite'" class="block text-warn-strong">
                Substitui o valor gravado: {{ formatScore(row.existingValue) }}
                <template v-if="row.existingClassification">
                  ({{ row.existingClassification }})
                </template>
              </span>
              <span v-if="row.warning" class="block text-warn-strong">{{ row.warning }}</span>
            </td>
            <td>{{ row.scoreType }}</td>
            <td class="text-right font-mono">{{ formatScore(row.value) }}</td>
            <td>
              <span v-if="row.classificationName" class="inline-flex items-center gap-1">
                <span
                  class="inline-block size-2.5 rounded-full"
                  :style="{ backgroundColor: row.colorHex ?? undefined }"
                ></span>
                {{ row.classificationName }}
              </span>
              <span v-else class="text-fg-faint">—</span>
            </td>
          </tr>
        </BaseTable>
      </BaseCard>

      <p class="mt-2 text-xs text-fg-subtle">
        Linhas em amarelo substituem um resultado já gravado e vêm desmarcadas. A classificação é
        calculada pelas faixas cadastradas, como no lançamento manual.
      </p>
    </div>

    <!-- criar_skill: o conteúdo inteiro, porque a skill vale para todos os pacientes. -->
    <div v-if="request?.skillPreview" class="mt-4" data-testid="skill-preview">
      <p class="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Skill proposta</p>
      <p class="mt-1 font-mono text-sm font-semibold text-fg">/{{ request.skillPreview.name }}</p>
      <p class="text-sm text-fg-muted">{{ request.skillPreview.description }}</p>
      <BaseCard class="mt-2 max-h-80 overflow-y-auto p-3">
        <pre class="whitespace-pre-wrap font-mono text-xs text-fg">{{
          request.skillPreview.content
        }}</pre>
      </BaseCard>
      <p class="mt-2 text-xs text-warn-strong">
        Skills valem para todas as conversas, de todos os pacientes. Confira se o conteúdo não traz
        dados de paciente e recuse se o pedido não partiu de você.
      </p>
    </div>

    <!-- Tools de catálogo: cada campo, e na exclusão tudo o que cai junto. -->
    <div v-if="request?.catalogPreview" class="mt-4" data-testid="catalog-preview">
      <p class="text-xs font-semibold uppercase tracking-wide text-fg-subtle">
        {{ CATALOG_ACTION_LABELS[request.catalogPreview.action] }}
        {{ CATALOG_ENTITY_LABELS[request.catalogPreview.entity] }}
      </p>
      <p class="mt-1 text-sm font-semibold text-fg">{{ request.catalogPreview.label }}</p>

      <BaseCard v-if="request.catalogPreview.fields.length > 0" class="mt-2 p-3">
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <template v-for="row in request.catalogPreview.fields" :key="row.field">
            <dt class="text-fg-subtle">{{ row.field }}</dt>
            <dd class="text-fg">
              <template v-if="request.catalogPreview.action === 'update'">
                <span class="text-fg-faint line-through">{{ row.before ?? '—' }}</span>
                →
              </template>
              {{ row.after ?? '—' }}
            </dd>
          </template>
        </dl>
      </BaseCard>

      <ul v-if="request.catalogPreview.impact.length > 0" class="mt-2 space-y-0.5 text-sm text-fg">
        <li v-for="item in request.catalogPreview.impact" :key="item.entity">
          {{ item.entity }}: <span class="font-semibold">{{ item.count }}</span>
        </li>
      </ul>

      <p class="mt-2 text-xs text-warn-strong">
        O catálogo vale para todos os pacientes.
        <template v-if="isCatalogDelete">A exclusão é definitiva.</template>
        Recuse se o pedido não partiu de você.
      </p>
    </div>

    <p class="mt-3 text-xs text-fg-subtle">
      Ferramenta: <span class="font-mono">{{ request?.toolName }}</span>
    </p>
    <p class="mt-1 text-xs text-fg-subtle">
      Nada é gravado sem esta autorização. Revise antes de aprovar — inclusive se a solicitação
      parecer ter vindo do conteúdo de um arquivo anexado.
    </p>

    <template #footer>
      <BaseButton variant="ghost" @click="respond(false)">Recusar</BaseButton>
      <BaseButton
        :variant="isCatalogDelete ? 'danger' : 'primary'"
        :disabled="needsSelection && acceptedBlocks.size === 0"
        @click="respond(true)"
      >
        {{
          changedBlocks.length > 0
            ? `Aplicar ${acceptedBlocks.size} bloco(s)`
            : resultRows.length > 0
              ? `Gravar ${acceptedBlocks.size} resultado(s)`
              : isCatalogDelete
                ? 'Excluir'
                : 'Autorizar'
        }}
      </BaseButton>
    </template>
  </BaseDialog>
</template>
