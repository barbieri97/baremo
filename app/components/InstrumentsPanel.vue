<script setup lang="ts">
/** Testes e subtestes: árvore à esquerda, ficha e faixas à direita. */
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import BaseButton from './BaseButton.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import TreeManager from './TreeManager.vue'
import RangeEditor from './RangeEditor.vue'
import BaseCard from './BaseCard.vue'
import BaseTabs from './BaseTabs.vue'
import BaseEmptyState from './BaseEmptyState.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import BaseSelect from './BaseSelect.vue'
import BaseTextarea from './BaseTextarea.vue'
import BaseIconButton from './BaseIconButton.vue'
import FunctionSelect from './FunctionSelect.vue'
import NewTestForm from './NewTestForm.vue'
import { ArrowDown, ArrowUp, Copy, X } from 'lucide-vue-next'
import { resolveFunctions } from '@shared/domain/instrument-functions'
import type { ChannelOutput } from '@shared/contracts'
import type { Instrument } from '@shared/contracts/entities'

const appStore = useAppStore()
const catalog = useCatalogStore()

const selectedId = ref<string | null>(null)
const isNew = ref(false)
const saving = ref(false)
const tab = ref<'details' | 'ranges'>('details')
const tabs = computed(() => [
  { value: 'details' as const, label: 'Dados' },
  ...(!isNew.value && selected.value !== null
    ? [{ value: 'ranges' as const, label: 'Faixas de classificação' }]
    : [])
])

const form = ref({
  name: '',
  acronym: '',
  parentId: null as string | null,
  cognitiveFunctionId: null as string | null,
  secondaryFunctionIds: [] as string[],
  minAgeYears: null as number | null,
  maxAgeYears: null as number | null,
  reference: ''
})

const deleteOpen = ref(false)
const impact = ref<ChannelOutput<'instruments:impact'> | null>(null)

onMounted(() => catalog.load(true))

const selected = computed<Instrument | null>(() =>
  selectedId.value === null ? null : (catalog.instrumentById.get(selectedId.value) ?? null)
)

function select(id: string): void {
  const node = catalog.instrumentById.get(id)
  if (!node) return

  isNew.value = false
  creatingTest.value = false
  selectedId.value = id
  form.value = {
    name: node.name,
    acronym: node.acronym ?? '',
    parentId: node.parentId,
    cognitiveFunctionId: node.cognitiveFunctionId,
    secondaryFunctionIds: [...node.secondaryFunctionIds],
    minAgeYears: node.minAgeYears,
    maxAgeYears: node.maxAgeYears,
    reference: node.reference ?? ''
  }
}

/** Um teste inteiro tem o próprio formulário; aqui só nascem subtestes. */
const creatingTest = ref(false)

function startNew(parentId: string | null): void {
  creatingTest.value = parentId === null
  isNew.value = parentId !== null
  selectedId.value = null
  tab.value = 'details'
  form.value = {
    name: '',
    acronym: '',
    parentId,
    cognitiveFunctionId: null,
    secondaryFunctionIds: [],
    minAgeYears: null,
    maxAgeYears: null,
    reference: ''
  }
}

async function save(): Promise<void> {
  saving.value = true
  try {
    const input = {
      parentId: form.value.parentId,
      name: form.value.name.trim(),
      acronym: form.value.acronym.trim() || null,
      cognitiveFunctionId: form.value.cognitiveFunctionId,
      // F4: sem principal, as secundárias não são gravadas.
      secondaryFunctionIds:
        form.value.cognitiveFunctionId === null ? [] : form.value.secondaryFunctionIds,
      minAgeYears: form.value.minAgeYears,
      maxAgeYears: form.value.maxAgeYears,
      reference: form.value.reference.trim() || null,
      order:
        selected.value?.order ??
        catalog.instruments.filter((node) => node.parentId === form.value.parentId).length
    }

    if (isNew.value) {
      const created = await api('instruments:create', { input })
      await catalog.load(true)
      select(created.id)
      appStore.notify('success', 'Instrumento criado.')
    } else if (selectedId.value !== null) {
      await api('instruments:update', { id: selectedId.value, input })
      await catalog.load(true)
      appStore.notify('success', 'Instrumento atualizado.')
    }
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    saving.value = false
  }
}

async function move(payload: {
  id: string
  parentId: string | null
  order: number
}): Promise<void> {
  try {
    await api('instruments:move', payload)
    await catalog.load(true)
  } catch (error) {
    appStore.notifyError(error)
  }
}

const duplicating = ref(false)

async function duplicate(): Promise<void> {
  if (selectedId.value === null) return
  duplicating.value = true
  try {
    const copy = await api('instruments:duplicate', { id: selectedId.value })
    await catalog.load(true)
    select(copy.id)
    appStore.notify('success', 'Cópia criada com subtestes e faixas.')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    duplicating.value = false
  }
}

async function openDelete(): Promise<void> {
  if (selectedId.value === null) return
  try {
    impact.value = await api('instruments:impact', { id: selectedId.value })
    deleteOpen.value = true
  } catch (error) {
    appStore.notifyError(error)
  }
}

async function confirmDelete(): Promise<void> {
  if (selectedId.value === null) return
  try {
    await api('instruments:delete', { id: selectedId.value })
    selectedId.value = null
    await catalog.load(true)
    appStore.notify('success', 'Instrumento excluído.')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    deleteOpen.value = false
  }
}

// ─── Funções principal e secundárias ─────────────────────────────────────────

function functionName(id: string): string {
  return catalog.functionById.get(id)?.name ?? '—'
}

/** Funções que ainda podem virar secundária: nem a principal, nem as já escolhidas. */
const secondaryOptions = computed(() =>
  catalog.flatFunctions.filter(
    (entry) =>
      entry.node.id !== form.value.cognitiveFunctionId &&
      !form.value.secondaryFunctionIds.includes(entry.node.id)
  )
)

function addSecondary(id: string): void {
  if (id === '' || form.value.secondaryFunctionIds.includes(id)) return
  form.value.secondaryFunctionIds = [...form.value.secondaryFunctionIds, id]
}

function removeSecondary(index: number): void {
  form.value.secondaryFunctionIds = form.value.secondaryFunctionIds.filter((_, i) => i !== index)
}

function moveSecondary(index: number, delta: -1 | 1): void {
  const list = [...form.value.secondaryFunctionIds]
  const target = index + delta
  if (target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target]!, list[index]!]
  form.value.secondaryFunctionIds = list
}

/** A principal escolhida não pode continuar na lista de secundárias (F1). */
function changePrimary(id: string | null): void {
  form.value.cognitiveFunctionId = id
  form.value.secondaryFunctionIds = form.value.secondaryFunctionIds.filter((item) => item !== id)
}

/**
 * Sem principal própria, o que viria do instrumento-pai (F3) — calculado com o
 * pai do FORMULÁRIO, para refletir a troca de pai antes de salvar.
 */
const inherited = computed(() => {
  if (form.value.cognitiveFunctionId !== null || form.value.parentId === null) return null
  const resolved = resolveFunctions(
    form.value.parentId,
    catalog.instruments,
    catalog.instruments.flatMap((node) =>
      node.secondaryFunctionIds.map((cognitiveFunctionId, order) => ({
        instrumentId: node.id,
        cognitiveFunctionId,
        order
      }))
    )
  )
  if (resolved.primaryId === null) return null
  const owner = catalog.instrumentById.get(resolved.inheritedFrom ?? form.value.parentId)
  return {
    from: owner?.name ?? '—',
    primary: functionName(resolved.primaryId),
    secondary: resolved.secondaryIds.map(functionName)
  }
})

const parentOptions = computed(() => {
  if (selectedId.value === null) return catalog.flatInstruments

  const blocked = new Set<string>([selectedId.value])
  let changed = true
  while (changed) {
    changed = false
    for (const node of catalog.instruments) {
      if (node.parentId !== null && blocked.has(node.parentId) && !blocked.has(node.id)) {
        blocked.add(node.id)
        changed = true
      }
    }
  }

  return catalog.flatInstruments.filter((entry) => !blocked.has(entry.node.id))
})
</script>

<template>
  <div>
    <div class="grid items-start gap-6 lg:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
      <TreeManager
        :nodes="catalog.instruments"
        :tree="catalog.instrumentTree"
        :selected-id="selectedId"
        collapsed-by-default
        add-label="Novo teste"
        empty-message="Nenhum teste ainda. Crie um ou importe um arquivo."
        @select="select"
        @add-child="startNew"
        @move="move"
      />

      <div class="min-w-0">
        <BaseCard v-if="creatingTest">
          <NewTestForm @created="select" @cancel="creatingTest = false" />
        </BaseCard>
        <BaseEmptyState
          v-else-if="!isNew && selected === null"
          framed
          message="Selecione um teste para editar ou crie um novo."
        />

        <BaseCard v-else>
          <BaseTabs v-model="tab" :items="tabs" label="Ficha do instrumento" class="px-3 pt-1" />

          <div v-if="tab === 'details'" class="p-5">
            <form class="grid gap-4 sm:grid-cols-2" @submit.prevent="save">
              <BaseField id="instrument-name" label="Nome" class="sm:col-span-2">
                <BaseInput v-model="form.name" required />
              </BaseField>

              <BaseField id="instrument-acronym" label="Sigla">
                <BaseInput v-model="form.acronym" />
              </BaseField>

              <BaseField
                id="instrument-parent"
                label="Instrumento pai"
                hint="Subtestes sem faixas próprias usam as do pai."
              >
                <BaseSelect v-model="form.parentId">
                  <option :value="null">Nenhum (raiz)</option>
                  <option
                    v-for="entry in parentOptions"
                    :key="entry.node.id"
                    :value="entry.node.id"
                  >
                    {{ '— '.repeat(entry.depth) }}{{ entry.node.name }}
                  </option>
                </BaseSelect>
              </BaseField>

              <BaseField
                id="instrument-function"
                label="Função principal"
                class="sm:col-span-2"
                :hint="
                  inherited === null
                    ? 'O panorama e o relatório agrupam os resultados por esta função.'
                    : `Herdada de ${inherited.from}: ${inherited.primary}${inherited.secondary.length > 0 ? ` (também avalia: ${inherited.secondary.join(', ')})` : ''}. Escolha uma função para usar a própria.`
                "
              >
                <FunctionSelect
                  :model-value="form.cognitiveFunctionId"
                  :none-label="inherited === null ? 'Nenhuma' : `Herdada de ${inherited.from}`"
                  data-testid="instrument-primary-function"
                  @update:model-value="changePrimary"
                />
              </BaseField>

              <BaseField
                id="instrument-secondary-functions"
                label="Funções secundárias"
                class="sm:col-span-2"
                :hint="
                  form.cognitiveFunctionId === null
                    ? 'Escolha antes a função principal.'
                    : 'Aparecem como “também avalia” e não mudam o agrupamento.'
                "
              >
                <ul
                  v-if="form.cognitiveFunctionId !== null && form.secondaryFunctionIds.length > 0"
                  class="mb-2 flex flex-col gap-1"
                  data-testid="instrument-secondary-list"
                >
                  <li
                    v-for="(functionId, index) in form.secondaryFunctionIds"
                    :key="functionId"
                    class="flex items-center gap-1 rounded-chip bg-surface-muted px-2 py-1 text-sm"
                  >
                    <span class="flex-1">{{ functionName(functionId) }}</span>
                    <BaseIconButton
                      :icon="ArrowUp"
                      label="Subir"
                      size="sm"
                      :disabled="index === 0"
                      @click="moveSecondary(index, -1)"
                    />
                    <BaseIconButton
                      :icon="ArrowDown"
                      label="Descer"
                      size="sm"
                      :disabled="index === form.secondaryFunctionIds.length - 1"
                      @click="moveSecondary(index, 1)"
                    />
                    <BaseIconButton
                      :icon="X"
                      :label="`Remover ${functionName(functionId)}`"
                      variant="danger"
                      size="sm"
                      @click="removeSecondary(index)"
                    />
                  </li>
                </ul>
                <BaseSelect
                  model-value=""
                  :disabled="form.cognitiveFunctionId === null"
                  data-testid="instrument-secondary-add"
                  @update:model-value="addSecondary(String($event ?? ''))"
                >
                  <option value="">Adicionar função secundária…</option>
                  <option
                    v-for="entry in secondaryOptions"
                    :key="entry.node.id"
                    :value="entry.node.id"
                  >
                    {{ '— '.repeat(entry.depth) }}{{ entry.node.name }}
                  </option>
                </BaseSelect>
              </BaseField>

              <BaseField id="instrument-min-age" label="Idade mínima (anos)">
                <BaseInput
                  :model-value="form.minAgeYears ?? ''"
                  type="number"
                  min="0"
                  max="120"
                  class="tabular"
                  @update:model-value="form.minAgeYears = $event === '' ? null : Number($event)"
                />
              </BaseField>

              <BaseField id="instrument-max-age" label="Idade máxima (anos)">
                <BaseInput
                  :model-value="form.maxAgeYears ?? ''"
                  type="number"
                  min="0"
                  max="120"
                  class="tabular"
                  @update:model-value="form.maxAgeYears = $event === '' ? null : Number($event)"
                />
              </BaseField>

              <BaseField
                id="instrument-reference"
                label="Referência bibliográfica"
                class="sm:col-span-2"
              >
                <BaseTextarea
                  v-model="form.reference"
                  placeholder="Manual, edição e normatização utilizada"
                />
              </BaseField>

              <div class="sm:col-span-2 flex items-center justify-between">
                <div v-if="!isNew && selected !== null" class="flex gap-2">
                  <BaseButton variant="danger" size="sm" @click="openDelete">Excluir</BaseButton>
                  <BaseButton size="sm" :icon="Copy" :loading="duplicating" @click="duplicate">
                    Duplicar
                  </BaseButton>
                </div>
                <span v-else />

                <BaseButton
                  variant="primary"
                  :loading="saving"
                  :disabled="form.name.trim() === ''"
                  @click="save"
                >
                  Salvar
                </BaseButton>
              </div>
            </form>
          </div>

          <RangeEditor v-else-if="selected !== null" :instrument="selected" class="p-5" />
        </BaseCard>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="deleteOpen"
      title="Excluir instrumento"
      message="Os subtestes e as faixas de classificação serão excluídos junto. A exclusão é recusada se houver resultados já lançados em avaliações."
      :impact="impact"
      confirm-label="Excluir"
      @confirm="confirmDelete"
    />
  </div>
</template>
