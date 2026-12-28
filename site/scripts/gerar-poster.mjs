/**
 * Fotografa a cena de abertura e gera os pôsteres estáticos e a imagem de Open Graph.
 * Com o site gerado e servido:  node scripts/gerar-poster.mjs http://localhost:4173
 * Depois rode `npm run build` de novo para publicar as imagens novas.
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'

// Playwright vem do projeto principal ou da instalação global.
const { chromium } = createRequire(import.meta.url)('playwright')
const url = process.argv[2] ?? 'http://localhost:4173'
const navegador = await chromium.launch({
  // Opcional: caminho de um Chromium já instalado.
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
})

async function pose(largura, altura, saida, tamanho) {
  const pagina = await navegador.newPage({ viewport: { width: largura, height: altura }, deviceScaleFactor: 2 })
  // Renderização por software: ignora só aqui a exigência de placa de vídeo.
  await pagina.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (tipo, opcoes) {
      return original.call(this, tipo, { ...opcoes, failIfMajorPerformanceCaveat: false })
    }
  })
  await pagina.goto(url, { waitUntil: 'networkidle' }) // a tecla só vale depois da hidratação
  await pagina.keyboard.press('Shift')
  await pagina.waitForSelector('.palco.com-3d', { timeout: 40000 })
  await pagina.waitForTimeout(800)
  await pagina.addStyleTag({ content: 'html,body{background:transparent!important}' })
  const png = await pagina.locator('.palco').screenshot({ omitBackground: true })
  await sharp(png).resize(tamanho).webp({ quality: 84 }).toFile(saida)
  await pagina.close()
  return png
}

const [grande] = await Promise.all([
  pose(1440, 900, 'public/abertura.webp', 1600),
  pose(390, 844, 'public/abertura-celular.webp', 780)
])

const og = await navegador.newPage({ viewport: { width: 1200, height: 630 } })
const b64 = (d) => d.toString('base64')
const serifa = b64(readFileSync('node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2'))
await og.setContent(`<style>@font-face{font-family:S;src:url(data:font/woff2;base64,${serifa})}
body{margin:0;background:#f8fafc;color:#1a202c;font-family:S;width:1200px;height:630px;overflow:hidden;position:relative}
.m{position:absolute;left:60px;top:52px;display:flex;gap:14px;align-items:center;font-size:32px}.m img{width:46px}
h1{position:absolute;left:60px;top:150px;width:480px;margin:0;font:600 50px/1.14 S}
.n{position:absolute;left:520px;top:62px;width:690px}</style>
<div class=m><img src="data:image/png;base64,${b64(readFileSync('public/icone.png'))}">Baremo</div>
<h1>Resultados de avaliação neuro&shy;psicológica, organizados por função cognitiva</h1>
<img class=n src="data:image/png;base64,${b64(grande)}">`)
await og.evaluate(() => document.fonts.ready)
await sharp(await og.screenshot()).png({ palette: true }).toFile('public/og.png')
await navegador.close()
