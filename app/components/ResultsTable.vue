<script setup lang="ts">
/**
 * A tabela de resultados da grade da avaliação (spec §4.8).
 *
 * Vive em componente próprio porque a grade passou a mostrar as mesmas linhas em
 * dois agrupamentos (por função e por instrumento) e em vários níveis de
 * acordeão. Duplicar a tabela em cada um deles seria duplicar também a edição
 * inline, que é a parte que não pode divergir.
 */
import { useCatalogStore } from '../stores/catalog'
import ClassificationBadge from './ClassificationBadge.vue'
import AlsoAssessesTag from './AlsoAssessesTag.vue'
import ResultRowEditor from './ResultRowEditor.vue'
import BaseCard from './BaseCard.vue'
import BaseIconButton from './BaseIconButton.vue'
import { Pencil, Trash2 } from 'lucide-vue-next'
import BaseTable, { type TableColumn } from './BaseTable.vue'
import { RESULT_STATUS_LABELS, SCORE_TYPE_SHORT_LABELS } from '@shared/labels'
import { SCORE_TYPE_DOMAINS } from '@shared/domain/score-types'
import type { ChannelOutput } from '@shared/contracts'

/** Ao lado do assistente ou no celular, situação e observação descem para baixo do nome. */
const WIDE = 'hidden @3xl:table-cell'

const COLUMNS: TableColumn[] = [
  { key: 'instrument', label: 'Instrumento', class: '@md:min-w-36' },
  { key: 'scoreType', label: 'Escore', class: 'w-24 hidden @md:table-cell' },
  { key: 'value', label: 'Valor', align: 'right', class: 'w-20' },
  { key: 'classification', label: 'Classificação', class: 'w-36' },
  { key: 'status', label: 'Situação', class: `w-28 ${WIDE}` },
  { key: 'notes', label: 'Observação', class: WIDE },
  { key: 'actions', class: 'w-20' }
]

type ResultRow = ChannelOutput<'results:listByAssessment'>[number]

const props = defineProps<{
  rows: readonly ResultRow[]
  assessmentId: string
  editingId: string | null
  /**
   * Agrupado por instrumento, o acordeão já carrega o caminho — repeti-lo em
   * cada linha só afasta as colunas que importam.
   */
  instrumentLabel: 'path' | 'name'
}>()

const emit = defineEmits<{
  edit: [id: string]
  remove: [result: ResultRow]
  saved: []
  cancel: []
}>()

const catalog = useCatalogStore()

function parentOf(result: ResultRow): string {
  const parentId = catalog.instrumentById.get(result.instrumentId)?.parentId
  return props.instrumentLabel === 'path' && parentId ? catalog.instrumentPath(parentId) : ''
}

function details(result: ResultRow): string {
  const status = result.status === 'applied' ? null : RESULT_STATUS_LABELS[result.status]
  return [status, result.notes].filter(Boolean).join(' · ')
}

function labelOf(result: ResultRow): string {
  return catalog.instrumentById.get(result.instrumentId)?.name ?? result.instrumentName
}

function formatValue(result: ResultRow): string {
  if (result.value === null) return '—'
  return result.value.toFixed(SCORE_TYPE_DOMAINS[result.scoreType].decimals).replace('.', ',')
}
</script>

<template>
  <BaseCard class="@container overflow-x-auto">
    <BaseTable :columns="COLUMNS">
      <template v-for="result in rows" :key="result.id">
        <tr v-if="editingId !== result.id">
          <td class="text-fg">
            {{ labelOf(result) }}
            <AlsoAssessesTag :functions="result.secondaryFunctions" />
            <span v-if="parentOf(result) !== ''" class="block text-xs text-fg-subtle">
              {{ parentOf(result) }}
            </span>
            <span v-if="details(result) !== ''" class="block text-xs text-fg-muted @3xl:hidden">
              {{ details(result) }}
            </span>
          </td>
          <td class="hidden text-fg-muted @md:table-cell">
            {{ SCORE_TYPE_SHORT_LABELS[result.scoreType] }}
          </td>
          <td class="text-right tabular font-medium text-fg">
            {{ formatValue(result) }}
            <span class="block text-xs font-normal text-fg-subtle @md:hidden">
              {{ SCORE_TYPE_SHORT_LABELS[result.scoreType] }}
            </span>
          </td>
          <td>
            <ClassificationBadge
              :name="result.classificationName"
              :color-hex="result.colorHex"
              :overridden="result.manuallyOverridden"
            />
          </td>
          <td class="text-fg-muted" :class="WIDE">
            {{ RESULT_STATUS_LABELS[result.status] }}
          </td>
          <td class="text-fg-subtle" :class="WIDE">{{ result.notes ?? '' }}</td>
          <td class="text-right">
            <span class="inline-flex flex-col gap-1 @md:flex-row">
              <BaseIconButton
                :icon="Pencil"
                :label="`Editar ${labelOf(result)}`"
                variant="accent"
                @click="emit('edit', result.id)"
              />
              <BaseIconButton
                :icon="Trash2"
                :label="`Remover ${labelOf(result)}`"
                variant="danger"
                @click="emit('remove', result)"
              />
            </span>
          </td>
        </tr>
        <tr v-else class="bg-accent-soft/40">
          <td colspan="7">
            <ResultRowEditor
              :assessment-id="assessmentId"
              :result="result"
              @saved="emit('saved')"
              @cancel="emit('cancel')"
            />
          </td>
        </tr>
      </template>
    </BaseTable>
  </BaseCard>
</template>
