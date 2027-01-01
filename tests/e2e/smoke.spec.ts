/** Caminho principal: conta, catálogo por planilha, paciente, resultado e PDF. */

import { expect, test } from '@playwright/test'

test('da primeira conta ao PDF', async ({ page, browser }) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) problems.push(message.text())
  })

  await page.goto('/')
  await page.getByLabel('Nome').fill('Conta Fictícia')
  await page.getByLabel('E-mail').fill('admin@exemplo.test')
  await page.getByLabel('Senha').fill('senha-de-teste-1')
  await page.getByRole('button', { name: 'Criar conta' }).click()
  await expect(page.getByRole('heading', { name: 'Pacientes' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Administração' })).toBeVisible()

  // O exemplo que vem na planilha modelo precisa entrar sem retoque.
  await page.goto('/catalogo')
  const template = await page.request.get('/api/catalogo/planilha-modelo')
  await page.locator('input[type=file]').setInputFiles({
    name: 'modelo.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await template.body()
  })
  await expect(page.getByRole('heading', { name: 'Conferir importação' })).toBeVisible()
  await page.getByRole('button', { name: 'Importar', exact: true }).click()
  await expect(page.getByText('Teste de Exemplo').first()).toBeVisible()

  await page.goto('/pacientes')
  await page.getByRole('button', { name: 'Novo paciente' }).first().click()
  await page.getByLabel('Nome completo').fill('Paciente Fictício')
  await page.getByLabel('Nome completo').press('Enter')
  await expect(page.getByRole('heading', { name: 'Paciente Fictício' })).toBeVisible()

  await page.getByRole('button', { name: 'Nova avaliação' }).click()
  await page.getByRole('button', { name: 'Criar avaliação' }).click()
  await expect(page.getByRole('heading', { name: /^Avaliação de/ })).toBeVisible()
  const assessmentId = new URL(page.url()).pathname.split('/').pop()!

  await page.getByRole('button', { name: 'Lançar resultado' }).first().click()
  await page.getByLabel('Teste', { exact: true }).selectOption({ index: 1 })
  await page.getByLabel(/^Valor — .*Parte A/).fill('10')
  await page.getByRole('button', { name: 'Lançar 1 resultado(s)' }).click()
  await expect(page.getByText('Média inferior').first()).toBeVisible()

  await page.goto(`/avaliacoes/${assessmentId}/resultados`)
  await expect(page.getByRole('heading', { name: 'Panorama por função' })).toBeVisible()

  const pdf = await page.request.post('/api/relatorio', {
    headers: { origin: new URL(page.url()).origin },
    data: { kind: 'results', assessmentId }
  })
  expect(pdf.status()).toBe(200)
  expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF')

  // Outra conta não vê nada disso, nem pelo endereço direto.
  const other = await browser.newPage()
  await other.goto('/')
  await other.getByRole('button', { name: 'Criar uma conta' }).click()
  await other.getByLabel('Nome').fill('Outra Conta')
  await other.getByLabel('E-mail').fill('outra@exemplo.test')
  await other.getByLabel('Senha').fill('senha-de-teste-2')
  await other.getByRole('button', { name: 'Criar conta' }).click()
  await expect(other.getByRole('heading', { name: 'Pacientes' })).toBeVisible()
  await expect(other.getByRole('link', { name: 'Administração' })).toHaveCount(0)
  await other.goto(`/avaliacoes/${assessmentId}`)
  await expect(other.getByText('Paciente Fictício')).toHaveCount(0)
  await expect(other.getByText('Média inferior')).toHaveCount(0)

  expect(problems).toEqual([])
})
