<script setup lang="ts">
import { FUNCIONALIDADES } from '~/data/conteudo'

const lista = ref<HTMLElement | null>(null)
const { ativa, pronta, desligar } = useCena(lista, { larguraMinima: 1024 })
const atual = ref(0)
const estado = reactive({ camera: { ...FUNCIONALIDADES[0]!.camera }, mistura: 0 })
const tela = computed(() => `/telas/${FUNCIONALIDADES[atual.value]!.tela}.webp`)

let gsapCarregado: Awaited<ReturnType<typeof carregarGsap>>['gsap'] | null = null
let desfazer = (): void => {}

async function animar(): Promise<void> {
  const { gsap, ScrollTrigger } = await carregarGsap()
  if (!lista.value || !ativa.value) return
  gsapCarregado = gsap
  const gatilhos = Array.from(lista.value.querySelectorAll('article')).map((artigo, i) =>
    ScrollTrigger.create({
      trigger: artigo,
      start: 'top 50%',
      end: 'bottom 50%',
      onToggle: ({ isActive }) => {
        if (!isActive) return
        atual.value = i
        gsap.to(estado.camera, {
          ...FUNCIONALIDADES[i]!.camera,
          duration: 0.9,
          ease: 'power2.inOut',
          overwrite: true
        })
      }
    })
  )
  ScrollTrigger.refresh()
  pronta.value = true
  desfazer = () => {
    gatilhos.forEach((g) => g.kill())
    gsap.killTweensOf([estado, estado.camera])
  }
}

function misturar(): void {
  gsapCarregado?.fromTo(
    estado,
    { mistura: 0 },
    { mistura: 1, duration: 0.45, ease: 'none', overwrite: true }
  )
}

watch(ativa, (sim) => sim || desfazer())
onBeforeUnmount(() => desfazer())
</script>

<template>
  <div ref="lista" class="funcionalidades" :class="{ 'com-3d': pronta }">
    <article v-for="item in FUNCIONALIDADES" :key="item.tela">
      <div class="texto">
        <h3>{{ item.titulo }}</h3>
        <p>{{ item.texto }}</p>
      </div>
      <picture>
        <source
          media="(max-width: 767px)"
          :srcset="`/telas/${item.tela}-recorte.webp`"
          :width="item.recorte[0]"
          :height="item.recorte[1]"
        >
        <img
          :src="`/telas/${item.tela}-1440.webp`"
          width="1440"
          height="900"
          loading="lazy"
          decoding="async"
          :alt="item.alt"
        >
      </picture>
    </article>
    <div v-if="ativa" class="trilho" aria-hidden="true">
      <div class="fixo">
        <LazyNotebookCanvas
          :tela="tela"
          :camera="estado.camera"
          :mistura="estado.mistura"
          @pronta="animar"
          @trocada="misturar"
          @falha="desligar"
        />
      </div>
    </div>
  </div>
</template>
