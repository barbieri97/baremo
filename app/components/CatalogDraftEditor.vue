<script setup lang="ts">
/**
 * Rascunho lido de um arquivo ou modelo. Tudo aqui é local: nada é gravado até
 * a confirmação, e o servidor confere de novo antes de gravar.
 */
import { computed, ref, watch } from 'vue'
import { api, errorMessage } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import { rangeIssues, toRow } from '../util/ranges'
import type { RangeRow } from '../util/ranges'
import { Plus, Trash2 } from 'lucide-vue-next'
import BaseAlert from './BaseAlert.vue'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseEmptyState from './BaseEmptyState.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import BaseSelect from './BaseSelect.vue'
import BaseTextarea from './BaseTextarea.vue'
import RangeTable from './RangeTable.vue'
import TreeManager from './TreeManager.vue'
import type { CatalogDraft, CatalogImportPlan, CatalogIssue } from '@shared/contracts/catalog'
import { SCORE_TYPES, SCORE_TYPE_DOMAINS } from '@shared/domain/score-types'
import type { ScoreType } from '@shared/domain/score-types'
import { ancestorPath, buildTree, descendantIds, placeAmongSiblings } from '@shared/domain/tree'
import { SCORE_TYPE_LABELS } from '@shared/labels'

const props = defineProps<{ initial: CatalogDraft }>()
const emit = defineEmits<{ done: []; cancel: [] }>()
const appStore = useAppStore()
const store = useCatalogStore()

const draft = ref<CatalogDraft>(JSON.parse(JSON.stringify(props.initial)) as CatalogDraft)
const file = computed(() => draft.value.catalog)
const tree = computed(() => buildTree(file.value.instruments))
const selectedId = ref<string | null>(file.value.instruments[0]?.id ?? null)
const selected = computed(
  () => file.value.instruments.find((node) => node.id === selectedId.value) ?? null
)

/** Paleta da conta e cores do arquivo, sem repetir a mesma cor. */
const colors = computed(() => {
  const known = new Set(file.value.colors.map((color) => color.id))
  const hexes = new Set(file.value.colors.map((color) => color.hex.toLowerCase()))
  return [
    ...file.value.colors,
    ...store.colors.filter((color) => !known.has(color.id) && !hexes.has(color.hex.toLowerCase()))
  ]
})

// ─── Instrumento ─────────────────────────────────────────────────────────────

const SEPARATOR = '\u0000'
const functionOptions = computed(() => {
  const paths = new Map<string, readonly string[]>()
  for (const { node } of store.flatFunctions) {
    const path = ancestorPath(store.cognitiveFunctions, node.id).map((item) => item.name)
    paths.set(path.join(SEPARATOR), path)
  }
  for (const path of [
    ...(file.value.cognitiveFunctions ?? []).map((item) => item.path),
    ...file.value.instruments.flatMap((node) =>
      node.cognitiveFunctionPath === null ? [] : [node.cognitiveFunctionPath]
    )
  ]) {
    if (!paths.has(path.join(SEPARATOR))) paths.set(path.join(SEPARATOR), path)
  }
  return [...paths].map(([key, path]) => ({ key, path: [...path], label: path.join(' › ') }))
})

function setFunction(key: string): void {
  if (selected.value === null) return
  selected.value.cognitiveFunctionPath =
    functionOptions.value.find((option) => option.key === key)?.path ?? null
}

function toAge(value: unknown): number | null {
  return value === '' || value === null ? null : Math.round(Number(value))
}

function add(parentId: string | null): void {
  const id = crypto.randomUUID()
  file.value.instruments.push({
    id,
    parentId,
    name: parentId === null ? 'Novo teste' : 'Novo subteste',
    acronym: null,
    cognitiveFunctionPath: null,
    minAgeYears: null,
    maxAgeYears: null,
    reference: null,
    order: file.value.instruments.filter((node) => node.parentId === parentId).length
  })
  selectedId.value = id
}

function move(payload: { id: string; parentId: string | null; order: number }): void {
  const changes = placeAmongSiblings(
    file.value.instruments,
    payload.id,
    payload.parentId,
    payload.order
  )
  for (const { id, order } of changes) {
    const node = file.value.instruments.find((item) => item.id === id)
    if (node) Object.assign(node, { order, parentId: payload.parentId })
  }
}

function remove(): void {
  const id = selectedId.value
  if (id === null) return
  const gone = new Set([id, ...descendantIds(file.value.instruments, id)])
  selectedId.value = null
  file.value.instruments = file.value.instruments.filter((node) => !gone.has(node.id))
  file.value.ranges = file.value.ranges.filter((set) => !gone.has(set.instrumentId))
}

// ─── Faixas ──────────────────────────────────────────────────────────────────

const scoreTypes = SCORE_TYPES.filter((type) => SCORE_TYPE_DOMAINS[type].autoClassify)
const scoreType = ref<ScoreType>('percentile')
const rows = ref<RangeRow[]>([])
const inverted = ref(false)
const configured = computed(
  () =>
    new Set(
      file.value.ranges
        .filter((set) => set.instrumentId === selectedId.value)
        .map((set) => set.scoreType)
    )
)
function loadRows(): void {
  const set = file.value.ranges.find(
    (item) => item.instrumentId === selectedId.value && item.scoreType === scoreType.value
  )
  rows.value = (set?.entries ?? []).map((entry) => toRow({ ...entry, level: entry.level ?? null }))
  inverted.value = set?.entries[0]?.inverted ?? false
}

watch(
  selectedId,
  () => {
    scoreType.value = scoreTypes.find((type) => configured.value.has(type)) ?? 'percentile'
    loadRows()
  },
  { immediate: true, flush: 'sync' }
)
watch(scoreType, loadRows, { flush: 'sync' })
watch(
  [rows, inverted],
  () => {
    if (selectedId.value === null) return
    const others = file.value.ranges.filter(
      (set) => set.instrumentId !== selectedId.value || set.scoreType !== scoreType.value
    )
    const entries = rows.value.map(({ key: _key, ...row }) => ({
      ...row,
      inverted: inverted.value
    }))
    // Recarregar a tabela ao trocar de item também passa por aqui.
    const current = file.value.ranges.find(
      (set) => set.instrumentId === selectedId.value && set.scoreType === scoreType.value
    )
    const before = (current?.entries ?? []).map((entry) => ({
      classificationName: entry.classificationName,
      minValue: entry.minValue,
      maxValue: entry.maxValue,
      colorId: entry.colorId,
      level: entry.level ?? null,
      inverted: entry.inverted ?? false
    }))
    if (JSON.stringify(before) === JSON.stringify(entries)) return
    file.value.ranges =
      entries.length === 0
        ? others
        : [...others, { instrumentId: selectedId.value, scoreType: scoreType.value, entries }]
    const inFile = new Set(file.value.colors.map((color) => color.id))
    for (const color of colors.value) {
      if (!inFile.has(color.id) && entries.some((entry) => entry.colorId === color.id)) {
        file.value.colors.push({ id: color.id, name: color.name, hex: color.hex })
      }
    }
  },
  { deep: true }
)

// ─── Conferência ─────────────────────────────────────────────────────────────

const issues = ref<CatalogIssue[]>([])
const plan = ref<CatalogImportPlan | null>(null)
const checking = ref(true)
const applying = ref(false)
const failure = ref('')

/** O que nem chega a ser um arquivo válido, conferido antes de ir ao servidor. */
function localIssues(): CatalogIssue[] {
  const found: CatalogIssue[] = []
  for (const node of file.value.instruments) {
    if (node.name.trim() === '') {
      found.push({ instrumentId: node.id, scoreType: null, message: 'Falta o nome.' })
    }
  }
  for (const set of file.value.ranges) {
    const entries = set.entries.map((entry) => toRow({ ...entry, level: entry.level ?? null }))
    if (entries.some((entry) => entry.classificationName.trim() === '')) {
      found.push({
        instrumentId: set.instrumentId,
        scoreType: set.scoreType,
        message: 'Há faixas sem nome.'
      })
    }
    const first = rangeIssues(entries, set.scoreType)[0]
    if (first) {
      found.push({
        instrumentId: set.instrumentId,
        scoreType: set.scoreType,
        message: first.message
      })
    }
  }
  return found
}

let revision = 0
let timer: ReturnType<typeof setTimeout> | undefined
watch(
  draft,
  () => {
    clearTimeout(timer)
    const current = ++revision
    checking.value = true
    timer = setTimeout(async () => {
      failure.value = ''
      issues.value = localIssues()
      plan.value = null
      try {
        if (issues.value.length === 0) {
          const review = await api('catalog:reviewDraft', { draft: draft.value })
          if (current !== revision) return
          issues.value = review.issues
          plan.value = review.plan
        }
      } catch (error) {
        if (current === revision) failure.value = errorMessage(error)
      } finally {
        if (current === revision) checking.value = false
      }
    }, 400)
  },
  { deep: true, immediate: true }
)

const flagged = computed(
  () => new Set(issues.value.flatMap((issue) => (issue.instrumentId ? [issue.instrumentId] : [])))
)
const nameOf = (id: string | null): string =>
  file.value.instruments.find((node) => node.id === id)?.name || 'Sem nome'

function openIssue(issue: CatalogIssue): void {
  if (issue.instrumentId === null) return
  selectedId.value = issue.instrumentId
  if (issue.scoreType !== null) scoreType.value = issue.scoreType as ScoreType
}

const summary = computed(() => {
  const value = plan.value
  if (value === null) return []
  return [
    [value.instruments.created, 'teste(s) e subteste(s) novos'],
    [value.instruments.updated, 'atualizados'],
    [value.functions.created, 'função(ões) nova(s)'],
    [value.rangeSets.created, 'conjunto(s) de faixas novos'],
    [value.rangeSets.updated, 'conjunto(s) de faixas substituídos'],
    [value.colors.created, 'cor(es) nova(s)']
  ]
    .filter(([count]) => Number(count) > 0)
    .map(([count, label]) => `${count} ${label}`)
})

async function apply(): Promise<void> {
  applying.value = true
  try {
    await api('catalog:applyDraft', { draft: draft.value })
    await store.load(true)
    appStore.notify('success', 'Catálogo importado.')
    emit('done')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    applying.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <BaseAlert
      v-if="draft.source === 'ia'"
      tone="warn"
      title="Confira os valores com o documento original"
    >
      A IA leu este arquivo e pode ter errado. O que ela não encontrou ficou em branco.
    </BaseAlert>
    <BaseAlert v-if="draft.notes.length > 0" title="Observações da leitura" size="sm">
      <ul class="max-h-32 list-disc space-y-1 overflow-y-auto pl-4">
        <li v-for="(note, index) in draft.notes" :key="index">{{ note }}</li>
      </ul>
    </BaseAlert>
    <BaseAlert
      v-if="issues.length > 0"
      tone="danger"
      size="sm"
      :title="`${issues.length} item(ns) para corrigir`"
    >
      <ul class="max-h-40 space-y-1 overflow-y-auto">
        <li v-for="(issue, index) in issues" :key="index">
          <button type="button" class="text-left hover:underline" @click="openIssue(issue)">
            <strong>{{ nameOf(issue.instrumentId) }}:</strong> {{ issue.message }}
          </button>
        </li>
      </ul>
    </BaseAlert>
    <BaseAlert v-if="failure !== ''" tone="danger" size="sm">{{ failure }}</BaseAlert>

    <div class="grid items-start gap-6 lg:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
      <div class="space-y-4">
        <TreeManager
          :nodes="file.instruments"
          :tree="tree"
          :selected-id="selectedId"
          :flagged="flagged"
          add-label="Teste"
          empty-message="Nenhum teste neste arquivo."
          @select="selectedId = $event"
          @add-child="add"
          @move="move"
        />
        <BaseCard v-if="(file.cognitiveFunctions?.length ?? 0) > 0" padding="md">
          <p class="text-sm font-medium text-fg">Funções no arquivo</p>
          <ul class="mt-2 max-h-48 space-y-1 overflow-y-auto text-sm text-fg-muted">
            <li v-for="item in file.cognitiveFunctions" :key="item.path.join('/')">
              {{ item.path.join(' › ') }}
            </li>
          </ul>
        </BaseCard>
      </div>

      <div class="min-w-0">
        <BaseEmptyState
          v-if="selected === null"
          framed
          message="Selecione um item para conferir."
        />
        <BaseCard v-else padding="lg" class="space-y-5">
          <div class="grid gap-4 sm:grid-cols-4">
            <BaseField label="Nome" class="sm:col-span-3">
              <BaseInput v-model="selected.name" :invalid="selected.name.trim() === ''" />
            </BaseField>
            <BaseField label="Sigla">
              <BaseInput
                :model-value="selected.acronym ?? ''"
                @update:model-value="selected.acronym = String($event ?? '') || null"
              />
            </BaseField>
            <BaseField label="Função avaliada" class="sm:col-span-2">
              <BaseSelect
                :model-value="selected.cognitiveFunctionPath?.join(SEPARATOR) ?? ''"
                @update:model-value="setFunction(String($event ?? ''))"
              >
                <option value="">
                  {{ selected.parentId === null ? 'Nenhuma' : 'A mesma do teste' }}
                </option>
                <option v-for="option in functionOptions" :key="option.key" :value="option.key">
                  {{ option.label }}
                </option>
              </BaseSelect>
            </BaseField>
            <BaseField label="Idade mínima">
              <BaseInput
                type="number"
                min="0"
                max="120"
                :model-value="selected.minAgeYears ?? ''"
                @update:model-value="selected.minAgeYears = toAge($event)"
              />
            </BaseField>
            <BaseField label="Idade máxima">
              <BaseInput
                type="number"
                min="0"
                max="120"
                :model-value="selected.maxAgeYears ?? ''"
                @update:model-value="selected.maxAgeYears = toAge($event)"
              />
            </BaseField>
            <BaseField v-if="selected.parentId === null" label="Referência" class="sm:col-span-4">
              <BaseTextarea
                rows="2"
                :model-value="selected.reference ?? ''"
                @update:model-value="selected.reference = String($event ?? '') || null"
              />
            </BaseField>
          </div>

          <section class="space-y-4 border-t border-line pt-5">
            <BaseField
              label="Faixas de"
              class="max-w-72"
              :hint="
                selected.parentId !== null && configured.size === 0
                  ? 'Sem faixas próprias, o subteste usa as do teste.'
                  : null
              "
            >
              <BaseSelect v-model="scoreType">
                <option v-for="type in scoreTypes" :key="type" :value="type">
                  {{ SCORE_TYPE_LABELS[type] }}{{ configured.has(type) ? ' ✓' : '' }}
                </option>
              </BaseSelect>
            </BaseField>
            <RangeTable
              v-model:rows="rows"
              v-model:inverted="inverted"
              :score-type="scoreType"
              :colors="colors"
            />
          </section>

          <div class="flex gap-2 border-t border-line pt-4">
            <BaseButton size="sm" variant="danger" :icon="Trash2" @click="remove">
              Tirar da importação
            </BaseButton>
            <BaseButton size="sm" :icon="Plus" @click="add(selected.id)">Subteste</BaseButton>
          </div>
        </BaseCard>
      </div>
    </div>

    <div
      class="sticky bottom-0 -mx-6 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-6 py-3"
    >
      <p class="text-sm text-fg-muted" aria-live="polite">
        <template v-if="checking">Conferindo…</template>
        <template v-else-if="issues.length > 0"
          >Corrija os itens destacados para importar.</template
        >
        <template v-else-if="plan !== null && summary.length === 0">
          Seu catálogo já tem tudo isto.
        </template>
        <template v-else-if="plan !== null">{{ summary.join(' · ') }}</template>
      </p>
      <div class="flex gap-2">
        <BaseButton variant="ghost" @click="emit('cancel')">Descartar</BaseButton>
        <BaseButton
          variant="primary"
          :loading="applying"
          :disabled="checking || plan === null || summary.length === 0"
          @click="apply"
        >
          Importar
        </BaseButton>
      </div>
    </div>
  </div>
</template>
