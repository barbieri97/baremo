/**
 * Decide quando uma cena 3D pode carregar. Até lá, e sempre que alguma condição
 * falhar, a página mostra a imagem estática que já está no HTML.
 */
import type { Ref } from 'vue'

function temWebgl(): boolean {
  try {
    // Sem aceleração de vídeo o 3D travaria a rolagem: melhor a imagem.
    const gl = document
      .createElement('canvas')
      .getContext('webgl2', { failIfMajorPerformanceCaveat: true })
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return gl !== null
  } catch {
    return false
  }
}

export function useCena(
  elemento: Ref<HTMLElement | null>,
  opcoes: { larguraMinima?: number } = {}
) {
  const ativa = ref(false)
  const pronta = ref(false)
  const limpeza: (() => void)[] = []

  function desligar(): void {
    ativa.value = false
    pronta.value = false
  }

  onMounted(() => {
    const reduzido = matchMedia('(prefers-reduced-motion: reduce)')
    const cabe = matchMedia(`(min-width: ${opcoes.larguraMinima ?? 0}px)`)
    const estreita = matchMedia('(max-width: 767px)')
    const economia = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    let perto = false
    let liberada = false

    const avaliar = (): void => {
      if (reduzido.matches || !cabe.matches || economia?.saveData) return desligar()
      if (perto && liberada && !ativa.value) ativa.value = temWebgl()
    }

    const observador = new IntersectionObserver(
      (entradas) => {
        perto = entradas.some((e) => e.isIntersecting)
        avaliar()
      },
      { rootMargin: '300px 0px' }
    )
    observador.observe(elemento.value!)

    const liberar = (): void => {
      liberada = true
      avaliar()
    }
    const sinais = ['scroll', 'pointerdown', 'keydown'] as const
    if (estreita.matches) {
      // No celular o 3D só é baixado depois da primeira interação.
      for (const s of sinais) addEventListener(s, liberar, { once: true, passive: true })
    } else if (document.readyState === 'complete') {
      setTimeout(liberar, 200)
    } else {
      addEventListener('load', () => setTimeout(liberar, 200), { once: true })
    }

    reduzido.addEventListener('change', avaliar)
    cabe.addEventListener('change', avaliar)
    limpeza.push(() => {
      observador.disconnect()
      for (const s of sinais) removeEventListener(s, liberar)
      reduzido.removeEventListener('change', avaliar)
      cabe.removeEventListener('change', avaliar)
    })
  })
  onBeforeUnmount(() => limpeza.forEach((f) => f()))

  return { ativa, pronta, desligar }
}
