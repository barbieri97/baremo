<script setup lang="ts">
/** Moldura das telas sem menu: entrar, criar conta e trocar a senha. */
import BaseCard from './BaseCard.vue'

defineProps<{ title: string; subtitle: string }>()
</script>

<template>
  <main class="flex min-h-full items-center justify-center bg-surface-muted p-4">
    <div class="w-full max-w-sm">
      <div class="mb-6 flex items-center justify-center gap-3">
        <img src="/icone.png" alt="" class="size-10" />
        <div>
          <p class="text-xl font-bold leading-tight tracking-tight text-fg">Baremo</p>
          <p class="text-xs text-fg-subtle">Avaliação neuropsicológica</p>
        </div>
      </div>
      <BaseCard class="p-6 shadow-sm">
        <h1 class="text-lg font-semibold text-fg">{{ title }}</h1>
        <p class="mb-5 mt-1 text-sm text-fg-muted">{{ subtitle }}</p>
        <slot />
      </BaseCard>
    </div>
  </main>
</template>
