/* global process, console, document, innerWidth, innerHeight, devicePixelRatio */
/**
 * Captura telas reais do app compilado (`npm run build` antes), com banco temporário.
 *
 *   xvfb-run -a node site/scripts/capturar.mjs <pasta-de-dados> <desktop|celular> <saida>
 *
 * O app tem largura mínima de 1024 px. No modo celular esse limite é removido só
 * em memória, neste processo, sem alterar o código.
 */
import { _electron as electron } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, modo, saida] = process.argv.slice(2)
const ids = JSON.parse(readFileSync(join(dir, 'ids.json'), 'utf8'))
const [width, height] = modo === 'celular' ? [390, 844] : [1440, 900]
mkdirSync(saida, { recursive: true })

const app = await electron.launch({
  args: ['out/main/index.js', `--user-data-dir=${dir}`, '--no-sandbox', '--force-device-scale-factor=2', '--hide-scrollbars'],
  env: { ...process.env, NODE_ENV: 'production' }
})
const page = await app.firstWindow()
page.setDefaultTimeout(8000)
await app.evaluate(({ BrowserWindow, session }, [w, h]) => {
  // Sem rede externa durante as capturas.
  session.defaultSession.enableNetworkEmulation({ offline: true })
  const win = BrowserWindow.getAllWindows()[0]
  win.setMinimumSize(200, 200)
  win.setContentSize(w, h)
}, [width, height])
await page.waitForLoadState('load')
const aviso = page.getByRole('button', { name: 'Entendi' })
await aviso.click({ timeout: 4000 }).catch(() => {})

const ir = (rota) => page.evaluate((r) => {
  document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(r)
}, rota)
const foto = async (nome) => {
  await page.waitForTimeout(1300)
  await page.screenshot({ path: join(saida, `${nome}.png`), scale: 'device' })
  console.log(nome, await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.querySelector('main').scrollWidth]))
}
const passo = async (nome, fn) => { try { await fn(); await foto(nome) } catch (e) { console.log('FALHA', nome, e.message.split('\n')[0]) } }

await passo('01-pacientes', () => ir('/pacientes'))
await passo('02-avaliacao', async () => {
  await ir(`/avaliacoes/${ids.first}`)
  await page.getByText('Memória', { exact: true }).first().click()
  await page.getByText('Memória episódica verbal', { exact: true }).first().click()
})
await passo('03-panorama', () => ir(`/avaliacoes/${ids.first}/resultados`))
await passo('04-comparacao', async () => {
  await page.getByRole('checkbox').first().click()
  await page.waitForTimeout(1200)
  await page.getByText(/^Comparação — Lista de Palavras/).evaluate((el) => {
    el.style.scrollMarginTop = '48px'
    el.scrollIntoView({ block: 'start' })
  })
})
await passo('05-faixas', async () => {
  await ir('/instrumentos')
  await page.getByRole('button', { name: /Expandir Lista de Palavras/ }).click()
  await page.getByRole('button', { name: 'Evocação tardia', exact: true }).click()
  await page.getByRole('tab', { name: 'Faixas de classificação' }).click()
})
await passo('06-documento', async () => {
  await ir(`/documentos/${ids.documentId}`)
  await page.getByText('3. Análise').evaluate((el) => el.scrollIntoView({ block: 'start' }))
})
await passo('07-funcoes', async () => {
  await ir('/funcoes')
  await page.getByRole('button', { name: 'Expandir Memória' }).click()
  await page.getByRole('button', { name: 'Memória', exact: true }).click()
})
await app.close()
