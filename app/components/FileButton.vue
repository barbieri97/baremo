<script setup lang="ts">
/** Botão que abre o seletor de arquivos do navegador. */
import { ref } from 'vue'
import type { Component } from 'vue'
import BaseButton from './BaseButton.vue'
import type { ButtonVariant } from './BaseButton.vue'

withDefaults(
  defineProps<{
    accept: string
    multiple?: boolean
    variant?: ButtonVariant
    size?: 'sm' | 'md'
    icon?: Component
    loading?: boolean
    disabled?: boolean
  }>(),
  { multiple: false, variant: 'secondary', size: 'sm', icon: undefined }
)
const emit = defineEmits<{ pick: [files: File[]] }>()
const input = ref<HTMLInputElement | null>(null)

function onChange(): void {
  const files = [...(input.value?.files ?? [])]
  // Sem isto, escolher o mesmo arquivo de novo não dispara `change`.
  if (input.value) input.value.value = ''
  if (files.length > 0) emit('pick', files)
}
</script>

<template>
  <BaseButton
    :variant="variant"
    :size="size"
    :icon="icon"
    :loading="loading"
    :disabled="disabled"
    @click="input?.click()"
  >
    <slot />
  </BaseButton>
  <input
    ref="input"
    type="file"
    class="hidden"
    tabindex="-1"
    aria-hidden="true"
    :accept="accept"
    :multiple="multiple"
    @change="onChange"
  />
</template>
