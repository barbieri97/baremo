/**
 * Normalização da logo do perfil profissional (spec §4.1, §7.2).
 *
 * O upload aceitava a imagem como veio: um PNG de 1 MB virava ~1,4 MB de base64
 * gravado no banco e recarregado por inteiro a cada PDF gerado, para caber num
 * espaço de 40 × 22 mm no cabeçalho. O CSS escondia o excesso; a memória e o
 * tamanho de cada arquivo, não.
 *
 * O navegador também reduz antes de enviar; aqui é a autoridade, e um arquivo
 * ilegível vira erro de validação em vez de uma logo quebrada no laudo.
 */

import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { invalid } from '../rpc'

/**
 * Caixa máxima, em pixels.
 *
 * 40 × 22 mm é o espaço real no cabeçalho impresso (`.doc-header__logo`), e a
 * 300 dpi isso dá 472 × 260 px. Arredondado para 480 × 260: acima disso são
 * pixels que a impressão descarta.
 */
const MAX_WIDTH = 480
const MAX_HEIGHT = 260

const DATA_URL = /^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,/i

/**
 * Reduz a logo à caixa de impressão, devolvendo um data URL PNG.
 *
 * PNG na saída, e não JPEG, para preservar a transparência: uma logo com fundo
 * branco sólido sobre o cabeçalho denuncia o recorte.
 */
export async function normalizeLogo(dataUrl: string | null): Promise<string | null> {
  if (dataUrl === null || dataUrl.trim() === '') return null
  if (!DATA_URL.test(dataUrl)) {
    throw invalid('A logo precisa ser uma imagem PNG, JPEG, WebP, GIF ou AVIF.')
  }

  const source = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
  try {
    const image = sharp(source, { limitInputPixels: 50_000_000 })
    const { width, height } = await image.metadata()
    // Já cabe: devolver o original evita uma recompressão que só perderia qualidade.
    if (width <= MAX_WIDTH && height <= MAX_HEIGHT) return dataUrl

    const png = await image
      .rotate()
      .resize({ width: MAX_WIDTH, height: MAX_HEIGHT, fit: 'inside' })
      .png()
      .toBuffer()
    return `data:image/png;base64,${png.toString('base64')}`
  } catch {
    throw invalid('Não foi possível ler a imagem enviada. Tente um arquivo PNG ou JPEG.')
  }
}
