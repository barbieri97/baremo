<script setup lang="ts">
/** Conteúdo do canvas: precisa ficar dentro de TresCanvas para usar o contexto. */
import { useTres } from '@tresjs/core'
import type { PerspectiveCamera, Texture, WebGLRenderer } from 'three'
import { carregarTela, criarNotebook } from '~/utils/notebook'
import type { Enquadramento, Notebook } from '~/utils/notebook'

const props = defineProps<{ tela: string; camera: Enquadramento; mistura: number }>()
const emit = defineEmits<{ pronta: []; trocada: []; falha: [] }>()

const { invalidate, sizes, renderer: motor } = useTres()
const renderer = motor as WebGLRenderer
const notebook = shallowRef<Notebook | null>(null)
const lente = shallowRef<PerspectiveCamera | null>(null)
const texturas = new Map<string, Texture>()

let vivo = true
let pedido = 0

function desenhar(): void {
  const { width, height } = sizes
  if (!notebook.value || !lente.value || !width.value || !height.value) return
  notebook.value.mistura(props.mistura)
  notebook.value.enquadrar(lente.value, props.camera, width.value / height.value)
  invalidate()
}

async function trocar(url: string): Promise<void> {
  const meu = ++pedido
  try {
    let textura = texturas.get(url)
    if (!textura) {
      textura = await carregarTela(url, renderer.capabilities.getMaxAnisotropy())
      if (!vivo) return textura.dispose()
      texturas.set(url, textura)
    }
    if (meu !== pedido) return
    if (notebook.value) {
      notebook.value.mostrar(textura)
      emit('trocada')
    } else {
      notebook.value = criarNotebook(textura)
      await nextTick()
      desenhar()
      // Dois quadros: o primeiro envia a textura, o segundo garante que já está na tela.
      requestAnimationFrame(() => requestAnimationFrame(() => vivo && emit('pronta')))
    }
  } catch {
    if (vivo) emit('falha')
  }
}

const perdeu = (): void => emit('falha')
renderer.domElement.addEventListener('webglcontextlost', perdeu)

watch(() => props.tela, trocar, { immediate: true })
watch(() => [props.camera, props.mistura, sizes.width.value, sizes.height.value], desenhar, {
  deep: true
})

onBeforeUnmount(() => {
  vivo = false
  renderer.domElement.removeEventListener('webglcontextlost', perdeu)
  notebook.value?.descartar()
  for (const textura of texturas.values()) textura.dispose()
})
</script>

<template>
  <TresPerspectiveCamera ref="lente" :fov="26" :near="0.1" :far="60" />
  <TresHemisphereLight :args="['#ffffff', '#cbd5e0', 2.2]" />
  <TresDirectionalLight :position="[-3, 5, 4]" :intensity="1.6" />
  <primitive v-if="notebook" :object="notebook.objeto" />
</template>
