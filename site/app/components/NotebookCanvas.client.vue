<script setup lang="ts">
import type { Enquadramento } from '~/utils/notebook'

defineProps<{ tela: string; camera: Enquadramento; mistura: number }>()
defineEmits<{ pronta: []; trocada: []; falha: [] }>()
</script>

<template>
  <TresCanvas :alpha="true" :clear-alpha="0" :dpr="[1, 2]" render-mode="on-demand">
    <NotebookCena
      :tela="tela"
      :camera="camera"
      :mistura="mistura"
      @pronta="$emit('pronta')"
      @trocada="$emit('trocada')"
      @falha="$emit('falha')"
    />
  </TresCanvas>
</template>
