/**
 * Notebook em geometria simples, sem modelo externo.
 *
 * A tela tem 16:10, a proporção exata das capturas (1440x900), e usa material
 * sem iluminação nem tone mapping para que as cores do app não mudem.
 */
import {
  CanvasTexture,
  Group,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  TextureLoader,
  Vector3
} from 'three'
import type { PerspectiveCamera, Texture } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const LARGURA = 2.88
const ALTURA = 1.8
const BORDA = 0.09
const ABERTURA = (14 * Math.PI) / 180

/** Para onde a câmera olha; `u` e `v` são frações da tela a partir do canto superior esquerdo. */
export interface Enquadramento {
  u: number
  v: number
  /** Largura visível, em frações da largura da tela. */
  largura: number
  /** Ângulos em graus; zero é de frente para a tela. */
  guinada: number
  inclinacao: number
}

export interface Notebook {
  objeto: Group
  mostrar: (textura: Texture) => void
  mistura: (valor: number) => void
  enquadrar: (camera: PerspectiveCamera, alvo: Enquadramento, proporcao: number) => void
  descartar: () => void
}

export async function carregarTela(url: string, anisotropia: number): Promise<Texture> {
  const textura = await new TextureLoader().loadAsync(url)
  textura.colorSpace = SRGBColorSpace
  textura.minFilter = LinearMipmapLinearFilter
  textura.magFilter = LinearFilter
  textura.anisotropy = anisotropia
  return textura
}

function sombra(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 64)
  g.addColorStop(0, 'rgba(26,54,93,.34)')
  g.addColorStop(0.6, 'rgba(26,54,93,.12)')
  g.addColorStop(1, 'rgba(26,54,93,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return new CanvasTexture(canvas)
}

export function criarNotebook(inicial: Texture): Notebook {
  const objeto = new Group()
  const metal = new MeshStandardMaterial({ color: '#cbd5e0', roughness: 0.55, metalness: 0.15 })
  const escuro = new MeshStandardMaterial({ color: '#1a202c', roughness: 0.7 })
  const teclas = new MeshStandardMaterial({ color: '#2d3748', roughness: 0.8 })
  const recuo = new MeshStandardMaterial({ color: '#a0aec0', roughness: 0.7 })
  const larguraTotal = LARGURA + BORDA * 2
  const profundidade = 2.05

  const base = new Mesh(new RoundedBoxGeometry(larguraTotal, 0.1, profundidade, 4, 0.045), metal)
  base.position.set(0, -0.05, profundidade / 2)
  objeto.add(base)

  // Teclado: 5 fileiras de 14 teclas e uma fileira com barra de espaço.
  const passo = 0.19
  const geometriaTecla = new RoundedBoxGeometry(0.165, 0.02, 0.15, 2, 0.01)
  const teclado = new InstancedMesh(geometriaTecla, teclas, 5 * 14 + 8)
  const m = new Matrix4()
  let i = 0
  for (let linha = 0; linha < 5; linha++) {
    for (let coluna = 0; coluna < 14; coluna++) {
      m.makeTranslation((coluna - 6.5) * passo, 0.008, 0.24 + linha * 0.175)
      teclado.setMatrixAt(i++, m)
    }
  }
  for (const coluna of [0, 1, 2, 3, 10, 11, 12, 13]) {
    m.makeTranslation((coluna - 6.5) * passo, 0.008, 0.24 + 5 * 0.175)
    teclado.setMatrixAt(i++, m)
  }
  const espaco = new Mesh(new RoundedBoxGeometry(passo * 6 - 0.025, 0.02, 0.15, 2, 0.01), teclas)
  espaco.position.set(0, 0.008, 0.24 + 5 * 0.175)
  objeto.add(teclado, espaco)

  const trackpad = new Mesh(new RoundedBoxGeometry(1.05, 0.008, 0.62, 2, 0.004), recuo)
  trackpad.position.set(0, 0.001, 1.64)
  objeto.add(trackpad)

  // Tampa: o eixo de rotação fica na dobradiça, na borda de trás da base.
  const tampa = new Group()
  tampa.rotation.x = -ABERTURA
  tampa.position.set(0, 0.01, 0.03)
  const alturaTampa = ALTURA + BORDA * 2
  const costas = new Mesh(new RoundedBoxGeometry(larguraTotal, alturaTampa, 0.05, 4, 0.024), metal)
  costas.position.set(0, alturaTampa / 2, -0.03)
  const moldura = new Mesh(
    new RoundedBoxGeometry(larguraTotal - 0.02, alturaTampa - 0.02, 0.02, 3, 0.009),
    escuro
  )
  moldura.position.set(0, alturaTampa / 2, 0)
  const plano = new PlaneGeometry(LARGURA, ALTURA)
  const fundo = new Mesh(plano, new MeshBasicMaterial({ map: inicial, toneMapped: false }))
  fundo.position.set(0, alturaTampa / 2, 0.012)
  const frente = new Mesh(
    plano,
    new MeshBasicMaterial({ map: inicial, toneMapped: false, transparent: true, opacity: 0 })
  )
  frente.position.set(0, alturaTampa / 2, 0.014)
  tampa.add(costas, moldura, fundo, frente)
  objeto.add(tampa)

  const chao = new Mesh(
    new PlaneGeometry(3.9, 2.9),
    new MeshBasicMaterial({ map: sombra(), transparent: true, depthWrite: false })
  )
  chao.rotation.x = -Math.PI / 2
  chao.position.set(0, -0.102, 1)
  objeto.add(chao)

  const alvo = new Vector3()
  const direcao = new Vector3()

  return {
    objeto,
    mostrar(textura) {
      if (frente.material.opacity > 0.5) fundo.material.map = frente.material.map
      frente.material.map = textura
      frente.material.opacity = 0
    },
    mistura(valor) {
      frente.material.opacity = valor
    },
    enquadrar(camera, q, proporcao) {
      tampa.updateMatrixWorld()
      alvo.set((q.u - 0.5) * LARGURA, alturaTampa / 2 + (0.5 - q.v) * ALTURA, 0.014)
      tampa.localToWorld(alvo)
      const g = (q.guinada * Math.PI) / 180
      const p = ABERTURA + (q.inclinacao * Math.PI) / 180
      direcao.set(Math.sin(g) * Math.cos(p), Math.sin(p), Math.cos(g) * Math.cos(p))
      const meia = Math.tan((camera.fov * Math.PI) / 360) * proporcao
      const distancia = (q.largura * LARGURA) / 2 / meia
      camera.position.copy(alvo).addScaledVector(direcao, distancia)
      camera.lookAt(alvo)
    },
    descartar() {
      objeto.traverse((no) => {
        if (!(no instanceof Mesh)) return
        no.geometry.dispose()
        const material = no.material as MeshBasicMaterial | MeshStandardMaterial
        material.map?.dispose()
        material.dispose()
      })
    }
  }
}
