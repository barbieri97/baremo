/**
 * Captura telas reais do app, com dados fictícios. Na raiz do repositório:
 *
 *   node site/scripts/capturar.mjs <endereço do app> <pasta de saída>
 *
 * Use um banco vazio e descartável: o script cria contas e pacientes. Veja o README do site.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { criarDados } from './dados-ficticios.mjs'

const [endereco, saida] = process.argv.slice(2)
if (!endereco || !saida) throw new Error('informe o endereço do app e a pasta de saída')
if (!['localhost', '127.0.0.1'].includes(new URL(endereco).hostname)) throw new Error('use um app local')
const origem = new URL(endereco).origin
mkdirSync(saida, { recursive: true })

const navegador = await chromium.launch({ channel: process.env.PW_CHANNEL })
const contexto = await navegador.newContext({
  baseURL: origem, locale: 'pt-BR', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce'
})

async function enviar(rota, data) {
  const resposta = await contexto.request.post(rota, { headers: { origin: origem }, data })
  const corpo = await resposta.json()
  if (!resposta.ok() || corpo.ok === false) throw new Error(`${rota}: ${JSON.stringify(corpo)}`)
  return corpo.data ?? corpo
}
const criarConta = (email) =>
  enviar('/api/auth/register', { name: 'Profissional Exemplo', email, password: crypto.randomUUID() })
// A primeira conta do banco vira administradora e ganha um menu que a maioria não vê.
await criarConta('admin@exemplo.test')
await contexto.clearCookies()
await criarConta('profissional@exemplo.test')
const ids = await criarDados((canal, input) => enviar(`/api/rpc/${canal}`, { input }))

const page = await contexto.newPage()
page.setDefaultTimeout(8000)
async function foto(nome, rota, preparar = async () => {}) {
  await page.goto(rota, { waitUntil: 'networkidle' })
  await preparar()
  await page.mouse.move(1439, 899) // sem realce de cursor
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1300) // os gráficos terminam de desenhar
  await page.screenshot({ path: join(saida, `${nome}.png`) })
  console.log(nome)
}
const aoTopo = (alvo) => alvo.evaluate((el) => {
  el.style.scrollMarginTop = '48px'
  el.scrollIntoView({ block: 'start' })
})

await foto('01-pacientes', '/pacientes')
await foto('03-panorama', `/avaliacoes/${ids.primeira}/resultados`)
await foto('04-comparacao', `/avaliacoes/${ids.primeira}/resultados`, async () => {
  await page.getByRole('checkbox').first().click()
  await aoTopo(page.getByText(/^Comparação — Lista de Palavras/))
})
await foto('05-faixas', '/catalogo', async () => {
  await page.getByRole('button', { name: /Lista de Palavras Exemplo/ }).last().click()
  await page.getByRole('tab', { name: 'Faixas de classificação' }).click()
})
await foto('06-documento', `/documentos/${ids.documento}`, () => aoTopo(page.getByText('3. Análise')))
await navegador.close()
