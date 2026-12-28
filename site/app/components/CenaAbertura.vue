<script setup lang="ts">
import type { Enquadramento } from '~/utils/notebook'

const figura = ref<HTMLElement | null>(null)
const { ativa, pronta, desligar } = useCena(figura)
const camera = reactive<Enquadramento>({
  u: 0.6,
  v: 0.72,
  largura: 1.66,
  guinada: -20,
  inclinacao: -6
})
const tela = ref('/telas/03-panorama.webp')
let desfazer = (): void => {}

watch(ativa, (sim) => {
  if (sim && matchMedia('(max-width: 767px)').matches) tela.value = '/telas/03-panorama-tela.webp'
})

async function animar(): Promise<void> {
  pronta.value = true
  const { gsap, ScrollTrigger } = await carregarGsap()
  if (!figura.value) return
  // A rolagem traz a tela para a frente de quem lê.
  const animacao = gsap.to(camera, {
    guinada: 0,
    inclinacao: -8,
    v: 0.68,
    u: 0.5,
    largura: 1.52,
    ease: 'none',
    scrollTrigger: { trigger: figura.value, start: 'top 15%', end: 'bottom 25%', scrub: 0.4 }
  })
  ScrollTrigger.refresh()
  desfazer = () => {
    animacao.scrollTrigger?.kill()
    animacao.kill()
  }
}
watch(ativa, (sim) => sim || desfazer())
onBeforeUnmount(() => desfazer())
</script>

<template>
  <figure ref="figura" class="abertura-figura">
    <div class="palco" :class="{ 'com-3d': pronta }">
      <picture>
        <source media="(max-width: 767px)" srcset="/abertura-celular.webp" >
        <img
          src="/abertura.webp"
          width="1600"
          height="1200"
          fetchpriority="high"
          alt="Notebook com a tela de resultados do Baremo: funções cognitivas em cartões coloridos e gráfico de radar."
        >
      </picture>
      <LazyNotebookCanvas
        v-if="ativa"
        class="canvas"
        aria-hidden="true"
        :tela="tela"
        :camera="camera"
        :mistura="0"
        @pronta="animar"
        @falha="desligar"
      />
    </div>
    <figcaption>Tela real do aplicativo, com dados fictícios.</figcaption>
  </figure>
</template>
