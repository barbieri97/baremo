<script setup lang="ts">
/** Menu de ações secundárias, para o cabeçalho não virar uma fila de botões. */
import type { Component } from 'vue'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { Ellipsis } from 'lucide-vue-next'

export interface MenuItem {
  readonly label: string
  readonly icon?: Component
  readonly danger?: boolean
  readonly run: () => unknown
}

withDefaults(defineProps<{ items: readonly MenuItem[]; label?: string }>(), {
  label: 'Mais ações'
})
</script>

<template>
  <DropdownMenuRoot :modal="false">
    <DropdownMenuTrigger
      class="inline-flex size-8 shrink-0 items-center justify-center rounded-control border border-line-strong bg-surface text-fg-secondary hover:bg-surface-muted"
      :aria-label="label"
      :title="label"
    >
      <Ellipsis class="size-4" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        class="z-50 min-w-48 rounded-control border border-line-strong bg-surface p-1 shadow-lg"
      >
        <DropdownMenuItem
          v-for="item in items"
          :key="item.label"
          class="flex cursor-pointer items-center gap-2 rounded-chip px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-muted"
          :class="item.danger ? 'text-danger' : 'text-fg-secondary'"
          @select="item.run()"
        >
          <component :is="item.icon" v-if="item.icon" class="size-4" aria-hidden="true" />
          {{ item.label }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
