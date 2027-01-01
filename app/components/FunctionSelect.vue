<script setup lang="ts">
/** Escolha de função cognitiva, com a criação ali mesmo. */
import { ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import BaseButton from './BaseButton.vue'
import BaseSelect from './BaseSelect.vue'

withDefaults(defineProps<{ noneLabel?: string }>(), { noneLabel: 'Nenhuma' })
const model = defineModel<string | null>({ required: true })

const CREATE = '+'
const appStore = useAppStore()
const catalog = useCatalogStore()
const creating = ref(false)
const saving = ref(false)
const name = ref('')
const parentId = ref<string | null>(null)

function choose(value: string | null): void {
  if (value !== CREATE) {
    creating.value = false
    model.value = value
    return
  }
  name.value = ''
  parentId.value = null
  creating.value = true
}

async function create(): Promise<void> {
  if (name.value.trim() === '' || saving.value) return
  saving.value = true
  try {
    const created = await api('cognitiveFunctions:create', {
      input: {
        parentId: parentId.value,
        name: name.value.trim(),
        description: null,
        order: catalog.cognitiveFunctions.filter((node) => node.parentId === parentId.value).length
      }
    })
    await catalog.load(true)
    model.value = created.id
    creating.value = false
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div>
    <BaseSelect
      :model-value="creating ? CREATE : model"
      @update:model-value="choose($event as string | null)"
    >
      <option :value="null">{{ noneLabel }}</option>
      <option v-for="entry in catalog.flatFunctions" :key="entry.node.id" :value="entry.node.id">
        {{ '— '.repeat(entry.depth) }}{{ entry.node.name }}
      </option>
      <option :value="CREATE">+ Criar nova função…</option>
    </BaseSelect>
    <div v-if="creating" class="mt-2 flex flex-wrap gap-2 rounded-control bg-surface-muted p-2">
      <input
        v-model="name"
        class="min-w-40 flex-1 rounded-control border border-line-strong bg-surface px-2.5 py-1 text-sm"
        placeholder="Nome da função"
        aria-label="Nome da função"
        maxlength="200"
        @keydown.enter.prevent="create"
      />
      <select
        v-model="parentId"
        class="min-w-40 flex-1 rounded-control border border-line-strong bg-surface px-2.5 py-1 text-sm"
        aria-label="Dentro de"
      >
        <option :value="null">Sem função pai</option>
        <option v-for="entry in catalog.flatFunctions" :key="entry.node.id" :value="entry.node.id">
          {{ '— '.repeat(entry.depth) }}{{ entry.node.name }}
        </option>
      </select>
      <BaseButton size="sm" :loading="saving" :disabled="name.trim() === ''" @click="create">
        Criar
      </BaseButton>
      <BaseButton size="sm" variant="ghost" @click="creating = false">Cancelar</BaseButton>
    </div>
  </div>
</template>
