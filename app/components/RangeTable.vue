<script setup lang="ts">
/** Faixas em edição: régua ao vivo, conjuntos prontos e uma linha por faixa. */
import { computed } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import { rangeIssues, toRow } from '../util/ranges'
import type { RangeRow } from '../util/ranges'
import { Plus, X } from 'lucide-vue-next'
import BaseAlert from './BaseAlert.vue'
import BaseButton from './BaseButton.vue'
import BaseCheckbox from './BaseCheckbox.vue'
import BaseIconButton from './BaseIconButton.vue'
import BaseInput from './BaseInput.vue'
import BaseSelect from './BaseSelect.vue'
import { checkContrast } from '@shared/domain/color'
import { CLASSIFICATION_LEVELS, suggestLevelsByName } from '@shared/domain/levels'
import type { ClassificationLevel } from '@shared/domain/levels'
import { buildPreset, presetsFor } from '@shared/domain/range-presets'
import { suggestNextMin } from '@shared/domain/ranges'
import { SCORE_TYPE_DOMAINS } from '@shared/domain/score-types'
import type { ScoreType } from '@shared/domain/score-types'
import { SCORE_TYPE_LABELS } from '@shared/labels'

const props = withDefaults(
  defineProps<{
    scoreType: ScoreType
    /** Cores disponíveis; na importação, as do arquivo também valem. */
    colors: readonly { id: string; name: string; hex: string }[]
    disabled?: boolean
  }>(),
  { disabled: false }
)
const rows = defineModel<RangeRow[]>('rows', { required: true })
const inverted = defineModel<boolean>('inverted', { required: true })

const appStore = useAppStore()
const catalog = useCatalogStore()

const colorById = computed(() => new Map(props.colors.map((color) => [color.id, color])))
const domain = computed(() => SCORE_TYPE_DOMAINS[props.scoreType])
const step = computed(() => 1 / 10 ** domain.value.decimals)
const issues = computed(() => rangeIssues(rows.value, props.scoreType))
const missingLevels = computed(() => rows.value.filter((row) => row.level === null).length)
const presets = computed(() => presetsFor(props.scoreType))

const number = (value: number): string => String(value).replace('.', ',')

// ─── Régua ───────────────────────────────────────────────────────────────────

const ruler = computed(() => {
  const ordered = rows.value
    .filter((row) => Number.isFinite(row.minValue) && row.maxValue > row.minValue)
    .sort((a, b) => a.minValue - b.minValue)
  if (ordered.length === 0) return null
  // Em pontos brutos o teto 999 é só de digitação: a régua mostra o que foi usado.
  const start = domain.value.positional ? domain.value.min! : ordered[0]!.minValue
  const end = domain.value.positional
    ? domain.value.max!
    : Math.max(...ordered.map((row) => row.maxValue))
  const percent = (value: number): number =>
    Math.min(100, Math.max(0, ((value - start) / (end - start)) * 100))
  const segments = ordered.map((row) => {
    const hex = colorById.value.get(row.colorId)?.hex ?? '#a0aec0'
    return {
      key: row.key,
      name: row.classificationName,
      title: `${row.classificationName || 'Sem nome'}: ${number(row.minValue)} a ${number(row.maxValue)}`,
      left: percent(row.minValue),
      width: percent(row.maxValue) - percent(row.minValue),
      hex,
      text: checkContrast(hex)?.textColor ?? '#1a202c'
    }
  })
  const ticks: { value: number; left: number }[] = []
  for (const value of [...new Set(ordered.flatMap((row) => [row.minValue, row.maxValue]))].sort(
    (a, b) => a - b
  )) {
    const left = percent(value)
    // Números colados ficariam ilegíveis.
    if (ticks.length === 0 || left - ticks[ticks.length - 1]!.left >= 4) ticks.push({ value, left })
  }
  return { segments, ticks }
})

// ─── Preencher ───────────────────────────────────────────────────────────────

/** A cor da paleta que combina com o nível; sem ela, a próxima da lista. */
function colorFor(level: ClassificationLevel, index: number): string {
  const wanted = CLASSIFICATION_LEVELS.find((entry) => entry.level === level)!.hex.toLowerCase()
  return (
    props.colors.find((color) => color.hex.toLowerCase() === wanted)?.id ??
    props.colors[index % Math.max(props.colors.length, 1)]?.id ??
    ''
  )
}

/** Testes com faixas próprias, de onde dá para copiar. */
const sources = computed(() =>
  catalog.flatInstruments.filter((entry) => entry.depth === 0).map((entry) => entry.node)
)

async function fill(choice: string): Promise<void> {
  if (choice === '') return
  if (choice.startsWith('p')) {
    const preset = presets.value[Number(choice.slice(1))]!
    rows.value = buildPreset(preset, props.scoreType, inverted.value).map((range, index) =>
      toRow({ ...range, colorId: colorFor(range.level, index) })
    )
    return
  }
  try {
    const source = await api('classifications:list', {
      instrumentId: choice.slice(1),
      scoreType: props.scoreType
    })
    if (source.ranges.length === 0) {
      appStore.notify(
        'info',
        `Este teste não tem faixas de ${SCORE_TYPE_LABELS[props.scoreType].toLowerCase()}.`
      )
      return
    }
    rows.value = source.ranges.map(toRow)
    inverted.value = source.ranges[0]!.inverted
  } catch (error) {
    appStore.notifyError(error)
  }
}

function addRow(): void {
  const min = suggestNextMin(
    rows.value.map((row) => ({
      ...row,
      id: String(row.key),
      colorHex: '#000000',
      version: 1,
      inverted: false
    })),
    props.scoreType
  )
  const max = Math.min(domain.value.max ?? min + 10, min + 10)
  rows.value = [
    ...rows.value,
    toRow({
      classificationName: '',
      minValue: min,
      maxValue: Math.max(min + step.value, max),
      colorId: props.colors[0]?.id ?? '',
      level: null
    })
  ]
}

function applyLevels(): void {
  const ordered = [...rows.value].sort((a, b) => a.minValue - b.minValue)
  const levels = suggestLevelsByName(
    ordered.map((row) => row.classificationName),
    inverted.value
  )
  ordered.forEach((row, index) => (row.level = levels[index] ?? null))
}
</script>

<template>
  <div class="space-y-4">
    <div v-if="!disabled" class="flex flex-wrap items-center gap-2">
      <BaseSelect
        model-value=""
        size="sm"
        class="max-w-72"
        aria-label="Preencher faixas"
        @update:model-value="fill(String($event ?? ''))"
      >
        <option value="">Preencher a partir de…</option>
        <optgroup v-if="presets.length > 0" label="Conjuntos prontos">
          <option v-for="(preset, index) in presets" :key="preset.label" :value="`p${index}`">
            {{ preset.label }}
          </option>
        </optgroup>
        <optgroup v-if="sources.length > 0" label="Copiar de outro teste">
          <option v-for="node in sources" :key="node.id" :value="`t${node.id}`">
            {{ node.name }}
          </option>
        </optgroup>
      </BaseSelect>
      <BaseButton size="sm" :icon="Plus" @click="addRow">Adicionar faixa</BaseButton>
    </div>

    <div v-if="ruler !== null" aria-hidden="true">
      <div class="relative h-8 overflow-hidden rounded-control bg-surface-strong">
        <div
          v-for="segment in ruler.segments"
          :key="segment.key"
          class="absolute inset-y-0 flex items-center justify-center overflow-hidden border-r border-surface px-1 text-xs font-medium"
          :style="{
            left: `${segment.left}%`,
            width: `${segment.width}%`,
            backgroundColor: segment.hex,
            color: segment.text
          }"
          :title="segment.title"
        >
          <span v-if="segment.width > 11" class="truncate">{{ segment.name }}</span>
        </div>
      </div>
      <div class="tabular relative mt-1 h-4 text-xs text-fg-subtle">
        <span
          v-for="tick in ruler.ticks"
          :key="tick.value"
          class="absolute"
          :class="tick.left < 2 ? '' : tick.left > 98 ? '-translate-x-full' : '-translate-x-1/2'"
          :style="{ left: `${tick.left}%` }"
        >
          {{ number(tick.value) }}
        </span>
      </div>
    </div>

    <p v-if="rows.length === 0" class="py-6 text-center text-sm text-fg-subtle">
      Sem faixas de {{ SCORE_TYPE_LABELS[scoreType].toLowerCase() }}. Os resultados ficam sem
      classificação automática.
    </p>

    <div v-else class="@container">
      <div
        class="grid grid-cols-[minmax(0,1fr)_5.75rem_5.75rem_1.5rem] gap-x-2 px-2 pb-1 text-xs font-semibold text-fg-subtle @3xl:grid-cols-[minmax(0,1fr)_5rem_5rem_10rem_14rem_1.5rem]"
        aria-hidden="true"
      >
        <span>Classificação</span>
        <span>De</span>
        <span>Até</span>
        <span class="hidden @3xl:block">Cor</span>
        <span class="hidden @3xl:block">Nível</span>
      </div>
      <ul class="space-y-2">
        <li
          v-for="row in rows"
          :key="row.key"
          class="grid grid-cols-[minmax(0,1fr)_5.75rem_5.75rem_1.5rem] items-center gap-2 rounded-control bg-surface-muted p-2 @3xl:grid-cols-[minmax(0,1fr)_5rem_5rem_10rem_14rem_1.5rem]"
        >
          <BaseInput
            v-model="row.classificationName"
            size="sm"
            placeholder="Ex.: Médio"
            aria-label="Classificação"
            :invalid="row.classificationName.trim() === ''"
            :disabled="disabled"
          />
          <BaseInput
            v-model.number="row.minValue"
            type="number"
            size="sm"
            :step="step"
            class="tabular"
            aria-label="De"
            :disabled="disabled"
          />
          <BaseInput
            v-model.number="row.maxValue"
            type="number"
            size="sm"
            :step="step"
            class="tabular"
            aria-label="Até"
            :disabled="disabled"
          />
          <div class="@3xl:order-last">
            <BaseIconButton
              v-if="!disabled"
              :icon="X"
              variant="danger"
              :label="`Remover faixa ${row.classificationName}`"
              @click="rows = rows.filter((item) => item.key !== row.key)"
            />
          </div>
          <span class="flex items-center gap-1.5">
            <span
              class="size-4 shrink-0 rounded-full"
              :style="{ backgroundColor: colorById.get(row.colorId)?.hex }"
            />
            <BaseSelect v-model="row.colorId" size="sm" aria-label="Cor" :disabled="disabled">
              <option v-for="color in colors" :key="color.id" :value="color.id">
                {{ color.name }}
              </option>
            </BaseSelect>
          </span>
          <div class="col-span-3 @3xl:col-span-1">
            <BaseSelect v-model="row.level" size="sm" aria-label="Nível" :disabled="disabled">
              <option :value="null">Não definido</option>
              <option
                v-for="entry in CLASSIFICATION_LEVELS"
                :key="entry.level"
                :value="entry.level"
              >
                {{ entry.level }} · {{ entry.label }}
              </option>
            </BaseSelect>
          </div>
        </li>
      </ul>
    </div>

    <BaseAlert v-if="issues.length > 0" tone="danger" size="sm" title="Corrija as faixas">
      <ul class="space-y-1">
        <li v-for="(issue, index) in issues" :key="index">{{ issue.message }}</li>
      </ul>
    </BaseAlert>

    <template v-if="rows.length > 0">
      <BaseAlert v-if="missingLevels > 0 && !disabled" tone="warn" size="sm">
        Sem o nível, o panorama não sabe se a faixa é boa ou ruim e mostra o resultado em cinza.
        <template #actions>
          <BaseButton size="sm" @click="applyLevels">Sugerir níveis</BaseButton>
        </template>
      </BaseAlert>
      <BaseCheckbox
        v-model="inverted"
        :disabled="disabled"
        label="Valor alto indica pior desempenho"
        description="Para escalas de sintomas. Muda a direção dos gráficos e a sugestão de níveis."
      />
      <p class="text-xs text-fg-subtle">
        O “até” de uma faixa é o “de” da seguinte. O valor do limite pertence à faixa de cima.
      </p>
    </template>
  </div>
</template>
