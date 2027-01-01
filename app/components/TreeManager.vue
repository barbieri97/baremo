<script setup lang="ts">
/**
 * Árvore editável, comum a funções, instrumentos e ao rascunho de importação.
 * Reordena arrastando ou, pelo teclado, com os botões de cada linha.
 */
import { computed, ref, watch } from 'vue'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseIconButton from './BaseIconButton.vue'
import BaseInput from './BaseInput.vue'
import BaseEmptyState from './BaseEmptyState.vue'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  IndentDecrease,
  IndentIncrease,
  Plus
} from 'lucide-vue-next'
import { descendantIds, siblingsOf } from '@shared/domain/tree'
import type { TreeNode, TreeNodeLike } from '@shared/domain/tree'

interface Props {
  nodes: readonly (TreeNodeLike & { name: string; acronym?: string | null })[]
  tree: readonly TreeNode<TreeNodeLike & { name: string }>[]
  selectedId: string | null
  emptyMessage: string
  /**
   * Começa com todos os ramos recolhidos. Em catálogos grandes, a lista de
   * raízes é o que interessa à primeira vista; os filhos abrem sob demanda.
   */
  collapsedByDefault?: boolean
  /** Só navegação: sem adicionar nem mover. */
  readOnly?: boolean
  /** Itens com problema, destacados. */
  flagged?: ReadonlySet<string>
  addLabel?: string
}

const props = withDefaults(defineProps<Props>(), {
  collapsedByDefault: false,
  readOnly: false,
  flagged: () => new Set<string>(),
  addLabel: 'Adicionar'
})
const emit = defineEmits<{
  select: [id: string]
  addChild: [parentId: string | null]
  move: [payload: { id: string; parentId: string | null; order: number }]
}>()

/**
 * Nós cujo estado difere do padrão — expandidos quando o padrão é recolhido, e
 * vice-versa. Guardar só a exceção faz nós novos nascerem no estado padrão.
 */
const toggled = ref(new Set<string>())

function isCollapsed(id: string): boolean {
  return props.collapsedByDefault !== toggled.value.has(id)
}

function setCollapsed(id: string, value: boolean): void {
  if (isCollapsed(id) === value) return
  const next = new Set(toggled.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  toggled.value = next
}

function toggle(id: string): void {
  setCollapsed(id, !isCollapsed(id))
}

/** Expande os ancestrais do nó, para que ele fique visível. */
function reveal(id: string): void {
  const byId = new Map(props.nodes.map((node) => [node.id, node]))
  let parentId = byId.get(id)?.parentId ?? null
  while (parentId !== null) {
    setCollapsed(parentId, false)
    parentId = byId.get(parentId)?.parentId ?? null
  }
}

// O nó selecionado nunca fica escondido — nem o recém-criado sob um pai
// recolhido.
watch(
  () => [props.selectedId, props.nodes] as const,
  ([id]) => {
    if (id !== null) reveal(id)
  },
  { immediate: true }
)

const query = ref('')
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Com busca: os itens que casam e os ancestrais deles. Nulo sem busca. */
const matches = computed(() => {
  const wanted = fold(query.value.trim())
  if (wanted === '') return null
  const byId = new Map(props.nodes.map((node) => [node.id, node]))
  const kept = new Set<string>()
  for (const node of props.nodes) {
    if (!fold(`${node.name} ${node.acronym ?? ''}`).includes(wanted)) continue
    let id: string | null = node.id
    while (id !== null && !kept.has(id)) {
      kept.add(id)
      id = byId.get(id)?.parentId ?? null
    }
  }
  return kept
})

/** Linhas visíveis, respeitando a busca e os ramos recolhidos. */
const visible = computed(() => {
  const rows: { node: TreeNodeLike & { name: string }; depth: number; hasChildren: boolean }[] = []

  const walk = (branches: readonly TreeNode<TreeNodeLike & { name: string }>[]): void => {
    for (const branch of branches) {
      if (matches.value !== null && !matches.value.has(branch.node.id)) continue
      rows.push({
        node: branch.node,
        depth: branch.depth,
        hasChildren: branch.children.length > 0
      })
      if (matches.value !== null || !isCollapsed(branch.node.id)) walk(branch.children)
    }
  }

  walk(props.tree)
  return rows
})

const byId = computed(() => new Map(props.nodes.map((node) => [node.id, node])))

/** Posição do nó entre os irmãos. */
function indexOf(id: string): number {
  const parentId = byId.value.get(id)?.parentId ?? null
  return siblingsOf(props.nodes, parentId).findIndex((node) => node.id === id)
}

function moveWithinSiblings(id: string, direction: -1 | 1): void {
  const node = byId.value.get(id)
  const order = indexOf(id) + direction
  if (!node || order < 0 || order >= siblingsOf(props.nodes, node.parentId).length) return
  emit('move', { id, parentId: node.parentId, order })
}

/** Aninha o nó sob o irmão imediatamente anterior. */
function indent(id: string): void {
  const node = byId.value.get(id)
  if (!node) return
  const newParent = siblingsOf(props.nodes, node.parentId)[indexOf(id) - 1]
  if (!newParent) return
  setCollapsed(newParent.id, false)
  emit('move', {
    id,
    parentId: newParent.id,
    order: siblingsOf(props.nodes, newParent.id).length
  })
}

/** Promove o nó para o nível do pai. */
function outdent(id: string): void {
  const parentId = byId.value.get(id)?.parentId ?? null
  if (parentId === null) return
  emit('move', {
    id,
    parentId: byId.value.get(parentId)?.parentId ?? null,
    order: indexOf(parentId) + 1
  })
}

// ─── Arrastar ────────────────────────────────────────────────────────────────

const dragging = ref<string | null>(null)
const target = ref<{ id: string; zone: 'before' | 'inside' | 'after' } | null>(null)
/** Um item não pode ir para dentro de si mesmo. */
const forbidden = computed(() =>
  dragging.value === null
    ? new Set<string>()
    : new Set([dragging.value, ...descendantIds(props.nodes, dragging.value)])
)

function onDragOver(event: DragEvent, id: string): void {
  if (dragging.value === null || forbidden.value.has(id)) {
    target.value = null
    return
  }
  event.preventDefault()
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const position = (event.clientY - box.top) / box.height
  target.value = { id, zone: position < 0.3 ? 'before' : position > 0.7 ? 'after' : 'inside' }
}

function onDrop(): void {
  const id = dragging.value
  const over = target.value
  dragging.value = null
  target.value = null
  if (id === null || over === null) return
  if (over.zone === 'inside') {
    setCollapsed(over.id, false)
    emit('move', { id, parentId: over.id, order: siblingsOf(props.nodes, over.id).length })
    return
  }
  const parentId = byId.value.get(over.id)?.parentId ?? null
  // A posição conta os irmãos sem o item arrastado, que é como o servidor insere.
  const siblings = siblingsOf(props.nodes, parentId).filter((node) => node.id !== id)
  const index = siblings.findIndex((node) => node.id === over.id)
  emit('move', { id, parentId, order: over.zone === 'before' ? index : index + 1 })
}
</script>

<template>
  <BaseCard class="overflow-hidden">
    <div class="flex items-center gap-2 border-b border-line p-2">
      <BaseInput
        v-model="query"
        type="search"
        size="sm"
        class="min-w-0 flex-1"
        placeholder="Buscar"
        aria-label="Buscar na lista"
      />
      <BaseButton v-if="!readOnly" size="sm" :icon="Plus" @click="emit('addChild', null)">
        {{ addLabel }}
      </BaseButton>
    </div>

    <ul v-if="visible.length > 0" class="max-h-[65vh] overflow-y-auto py-1">
      <li v-for="row in visible" :key="row.node.id">
        <div
          class="group relative flex items-center gap-1 border-y-2 border-transparent px-2 py-0.5 text-sm"
          :class="[
            selectedId === row.node.id ? 'bg-accent-soft' : 'hover:bg-canvas',
            dragging === row.node.id ? 'opacity-50' : '',
            target?.id === row.node.id
              ? {
                  before: 'border-t-accent!',
                  inside: 'bg-accent-muted',
                  after: 'border-b-accent!'
                }[target.zone]
              : ''
          ]"
          :draggable="!readOnly && matches === null"
          @dragstart="dragging = row.node.id"
          @dragend="((dragging = null), (target = null))"
          @dragover="onDragOver($event, row.node.id)"
          @drop.prevent="onDrop"
          :style="{ paddingLeft: `${row.depth * 1.25 + 0.5}rem` }"
        >
          <BaseIconButton
            v-if="row.hasChildren && matches === null"
            :icon="isCollapsed(row.node.id) ? ChevronRight : ChevronDown"
            :label="
              isCollapsed(row.node.id) ? `Expandir ${row.node.name}` : `Recolher ${row.node.name}`
            "
            :aria-expanded="!isCollapsed(row.node.id)"
            size="sm"
            @click="toggle(row.node.id)"
          />
          <span v-else class="size-5 shrink-0" aria-hidden="true" />

          <button
            type="button"
            class="line-clamp-2 min-w-0 flex-1 text-left leading-snug"
            :class="
              selectedId === row.node.id ? 'font-semibold text-accent-strong' : 'text-fg-secondary'
            "
            @click="emit('select', row.node.id)"
          >
            {{ row.node.name }}
          </button>
          <CircleAlert
            v-if="flagged.has(row.node.id)"
            class="size-4 shrink-0 text-danger"
            role="img"
            aria-label="Precisa de correção"
          />

          <div
            v-if="!readOnly"
            class="absolute inset-y-0 right-1 flex items-center gap-0.5 rounded-chip bg-surface px-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          >
            <BaseIconButton
              :icon="ArrowUp"
              label="Mover para cima"
              size="sm"
              @click="moveWithinSiblings(row.node.id, -1)"
            />
            <BaseIconButton
              :icon="ArrowDown"
              label="Mover para baixo"
              size="sm"
              @click="moveWithinSiblings(row.node.id, 1)"
            />
            <BaseIconButton
              :icon="IndentIncrease"
              label="Aninhar sob o item anterior"
              size="sm"
              @click="indent(row.node.id)"
            />
            <BaseIconButton
              :icon="IndentDecrease"
              label="Promover um nível"
              size="sm"
              @click="outdent(row.node.id)"
            />
            <BaseIconButton
              :icon="Plus"
              label="Adicionar subitem"
              variant="accent"
              size="sm"
              @click="emit('addChild', row.node.id)"
            />
          </div>
        </div>
      </li>
    </ul>

    <BaseEmptyState
      v-else
      :message="matches === null ? emptyMessage : 'Nada encontrado.'"
      class="px-4"
    />
  </BaseCard>
</template>
