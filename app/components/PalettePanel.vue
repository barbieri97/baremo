<script setup lang="ts">
/** Cores usadas nas faixas de classificação. */
import { onMounted, ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import ClassificationBadge from './ClassificationBadge.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { checkContrast, normalizeHex } from '@shared/domain/color'

const appStore = useAppStore()
const catalog = useCatalogStore()

const newColor = ref({ name: '', hex: '#2B6CB0' })
const deletingColorId = ref<string | null>(null)
const deleteColorOpen = ref(false)

onMounted(() => catalog.load(true).catch(appStore.notifyError))

async function addColor(): Promise<void> {
  const hex = normalizeHex(newColor.value.hex)
  if (hex === null || newColor.value.name.trim() === '') return

  try {
    await api('config:saveColor', { id: null, name: newColor.value.name.trim(), hex })
    newColor.value = { name: '', hex: '#2B6CB0' }
    await catalog.load(true)
  } catch (error) {
    appStore.notifyError(error)
  }
}

async function updateColor(id: string, name: string, hex: string): Promise<void> {
  const normalized = normalizeHex(hex)
  if (normalized === null) return
  try {
    await api('config:saveColor', { id, name, hex: normalized })
    await catalog.load(true)
  } catch (error) {
    appStore.notifyError(error)
  }
}

async function confirmDeleteColor(): Promise<void> {
  if (deletingColorId.value === null) return
  try {
    await api('config:deleteColor', { id: deletingColorId.value })
    await catalog.load(true)
    appStore.notify('success', 'Cor removida.')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    deleteColorOpen.value = false
    deletingColorId.value = null
  }
}

function contrastOf(hex: string): ReturnType<typeof checkContrast> {
  return checkContrast(hex)
}
</script>

<template>
  <BaseCard as="section" padding="lg" class="max-w-3xl">
    <p class="mb-4 text-sm text-fg-muted">
      As cores são associadas livremente às faixas de classificação — o sistema não força vínculo
      entre cor e classificação. O aviso de contraste é informativo e não bloqueia.
    </p>

    <ul class="mb-5 divide-y divide-line">
      <li
        v-for="color in catalog.colors"
        :key="color.id"
        class="flex flex-wrap items-center gap-3 py-2"
      >
        <input
          type="color"
          :value="color.hex"
          class="h-8 w-12 rounded-chip border border-line-strong"
          :aria-label="`Cor ${color.name}`"
          @change="updateColor(color.id, color.name, ($event.target as HTMLInputElement).value)"
        />
        <BaseInput
          :model-value="color.name"
          size="sm"
          class="max-w-xs"
          :aria-label="`Nome da cor ${color.name}`"
          @change="updateColor(color.id, ($event.target as HTMLInputElement).value, color.hex)"
        />
        <ClassificationBadge name="Exemplo" :color-hex="color.hex" />
        <span
          v-if="contrastOf(color.hex) && !contrastOf(color.hex)!.passesAA"
          class="text-xs text-warn-strong"
        >
          Contraste {{ contrastOf(color.hex)!.ratio.toFixed(2) }}:1 — abaixo de AA
        </span>
        <BaseButton
          variant="link-danger"
          size="sm"
          class="ml-auto"
          @click="
            () => {
              deletingColorId = color.id
              deleteColorOpen = true
            }
          "
        >
          Remover
        </BaseButton>
      </li>
    </ul>

    <div class="flex items-end gap-3 border-t border-line pt-4">
      <BaseField id="new-color-name" label="Nova cor">
        <BaseInput v-model="newColor.name" placeholder="Nome" />
      </BaseField>
      <input
        v-model="newColor.hex"
        type="color"
        class="h-9 w-12 rounded-chip border border-line-strong"
        aria-label="Cor"
      />
      <BaseButton :disabled="newColor.name.trim() === ''" @click="addColor">Adicionar</BaseButton>
    </div>

    <ConfirmDialog
      v-model:open="deleteColorOpen"
      title="Remover cor"
      message="A cor será removida da paleta. Faixas de classificação que a utilizam impedem a remoção."
      confirm-label="Remover"
      @confirm="confirmDeleteColor"
    />
  </BaseCard>
</template>
