<script setup lang="ts">
/** Árvore de funções cognitivas, com a ficha ao lado. */
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import BaseButton from './BaseButton.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import TreeManager from './TreeManager.vue'
import SectionHeader from './SectionHeader.vue'
import BaseCard from './BaseCard.vue'
import BaseEmptyState from './BaseEmptyState.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import BaseSelect from './BaseSelect.vue'
import BaseTextarea from './BaseTextarea.vue'
import type { ChannelOutput } from '@shared/contracts'
import type { CognitiveFunction } from '@shared/contracts/entities'

const appStore = useAppStore()
const catalog = useCatalogStore()

const selectedId = ref<string | null>(null)
const form = ref({ name: '', description: '', parentId: null as string | null })
const isNew = ref(false)
const saving = ref(false)

const deleteOpen = ref(false)
const impact = ref<ChannelOutput<'cognitiveFunctions:impact'> | null>(null)

onMounted(() => catalog.load(true))

const selected = computed<CognitiveFunction | null>(() =>
  selectedId.value === null ? null : (catalog.functionById.get(selectedId.value) ?? null)
)

function select(id: string): void {
  const node = catalog.functionById.get(id)
  if (!node) return

  isNew.value = false
  selectedId.value = id
  form.value = { name: node.name, description: node.description ?? '', parentId: node.parentId }
}

function startNew(parentId: string | null): void {
  isNew.value = true
  selectedId.value = null
  form.value = { name: '', description: '', parentId }
}

async function save(): Promise<void> {
  saving.value = true
  try {
    const input = {
      parentId: form.value.parentId,
      name: form.value.name.trim(),
      description: form.value.description.trim() || null,
      order: catalog.cognitiveFunctions.filter((node) => node.parentId === form.value.parentId)
        .length
    }

    if (isNew.value) {
      const created = await api('cognitiveFunctions:create', { input })
      await catalog.load(true)
      select(created.id)
      appStore.notify('success', 'Função cognitiva criada.')
    } else if (selectedId.value !== null) {
      await api('cognitiveFunctions:update', {
        id: selectedId.value,
        input: { ...input, order: selected.value?.order ?? 0 }
      })
      await catalog.load(true)
      appStore.notify('success', 'Função cognitiva atualizada.')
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
    await api('cognitiveFunctions:move', payload)
    await catalog.load(true)
  } catch (error) {
    appStore.notifyError(error)
  }
}

async function openDelete(): Promise<void> {
  if (selectedId.value === null) return
  try {
    impact.value = await api('cognitiveFunctions:impact', { id: selectedId.value })
    deleteOpen.value = true
  } catch (error) {
    appStore.notifyError(error)
  }
}

async function confirmDelete(): Promise<void> {
  if (selectedId.value === null) return
  try {
    await api('cognitiveFunctions:delete', { id: selectedId.value })
    selectedId.value = null
    await catalog.load(true)
    appStore.notify('success', 'Função cognitiva excluída.')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    deleteOpen.value = false
  }
}

/** Opções de pai, sem o próprio nó nem seus descendentes — evita ciclo. */
const parentOptions = computed(() => {
  if (selectedId.value === null) return catalog.flatFunctions

  const blocked = new Set<string>([selectedId.value])
  let changed = true
  while (changed) {
    changed = false
    for (const node of catalog.cognitiveFunctions) {
      if (node.parentId !== null && blocked.has(node.parentId) && !blocked.has(node.id)) {
        blocked.add(node.id)
        changed = true
      }
    }
  }

  return catalog.flatFunctions.filter((entry) => !blocked.has(entry.node.id))
})
</script>

<template>
  <div>
    <div class="grid items-start gap-6 lg:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
      <TreeManager
        :nodes="catalog.cognitiveFunctions"
        :tree="catalog.functionTree"
        :selected-id="selectedId"
        collapsed-by-default
        add-label="Nova função"
        empty-message="Nenhuma função cadastrada."
        @select="select"
        @add-child="startNew"
        @move="move"
      />

      <div class="min-w-0">
        <BaseEmptyState
          v-if="!isNew && selected === null"
          framed
          message="Selecione uma função para editar, ou adicione uma nova."
        />

        <BaseCard v-else padding="lg">
          <SectionHeader
            :title="isNew ? 'Nova função cognitiva' : (selected?.name ?? '')"
            class="mb-4"
          />

          <form class="space-y-4" @submit.prevent="save">
            <BaseField id="function-name" label="Nome">
              <BaseInput v-model="form.name" required />
            </BaseField>

            <BaseField id="function-parent" label="Função pai">
              <BaseSelect v-model="form.parentId">
                <option :value="null">Nenhuma (raiz)</option>
                <option v-for="entry in parentOptions" :key="entry.node.id" :value="entry.node.id">
                  {{ '— '.repeat(entry.depth) }}{{ entry.node.name }}
                </option>
              </BaseSelect>
            </BaseField>

            <BaseField id="function-description" label="Descrição">
              <BaseTextarea v-model="form.description" class="min-h-24" />
            </BaseField>

            <div class="flex items-center justify-between">
              <BaseButton
                v-if="!isNew && selected !== null"
                variant="danger"
                size="sm"
                @click="openDelete"
              >
                Excluir
              </BaseButton>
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
        </BaseCard>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="deleteOpen"
      title="Excluir função cognitiva"
      message="As subfunções serão excluídas junto. Os instrumentos vinculados permanecem cadastrados, mas perdem o vínculo com esta função."
      :impact="impact"
      confirm-label="Excluir"
      @confirm="confirmDelete"
    />
  </div>
</template>
