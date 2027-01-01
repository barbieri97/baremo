/**
 * Geração de PDF com o Chromium do contêiner.
 *
 * O conteúdo pode ter texto colado pelo usuário, então as defesas são em camadas:
 * templates com escape, serializador com allowlist, DOMPurify e, aqui, uma página
 * sem JavaScript, com toda requisição de rede abortada, sob `default-src 'none'`.
 */

import { Buffer } from 'node:buffer'
import { chromium } from 'playwright-core'
import type { Browser } from 'playwright-core'
import {
  buildPrintDocument,
  PRINT_PAGE_OPTIONS,
  PRINT_CSP,
  printFooterTemplate,
  printHeaderTemplate
} from './document-html'
import type { PdfHeader } from './document-html'

export type { PdfHeader }

export interface RenderOptions {
  readonly title: string
  /** HTML do corpo, já montado pelos templates. */
  readonly bodyHtml: string
  readonly css: string
  readonly header: PdfHeader
  /** Data de emissão do rodapé (§7.2). */
  readonly issuedAt: string
}

const PRINT_URL = 'http://impressao.invalid/'
/** Cada página consome memória; o excedente espera a vez. */
const MAX_PARALLEL = 2

let browser: Promise<Browser> | null = null
let active = 0
const waiting: (() => void)[] = []

function launch(): Promise<Browser> {
  browser ??= chromium
    .launch({
      ...(process.env['CHROMIUM_PATH'] ? { executablePath: process.env['CHROMIUM_PATH'] } : {}),
      // O contêiner roda sem root e sem user namespaces; o conteúdo não executa script.
      args: process.env['CHROMIUM_NO_SANDBOX'] === '1' ? ['--no-sandbox'] : []
    })
    .then((opened) => {
      opened.on('disconnected', () => (browser = null))
      return opened
    })
    .catch((error: unknown) => {
      browser = null
      throw error
    })
  return browser
}

/** Um contexto por chamada: nada de um relatório passa para o próximo. */
export async function renderPdf(options: RenderOptions): Promise<Buffer> {
  if (active >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve))
  active++
  try {
    const context = await (await launch()).newContext({ javaScriptEnabled: false })
    try {
      const page = await context.newPage()
      await page.route('**/*', (route) =>
        route.request().url() === PRINT_URL
          ? route.fulfill({
              contentType: 'text/html; charset=utf-8',
              headers: { 'content-security-policy': PRINT_CSP },
              body: buildPrintDocument(options)
            })
          : route.abort()
      )
      await page.goto(PRINT_URL, { waitUntil: 'load' })
      return Buffer.from(
        await page.pdf({
          ...PRINT_PAGE_OPTIONS,
          headerTemplate: printHeaderTemplate(options.header),
          footerTemplate: printFooterTemplate(options.issuedAt)
        })
      )
    } finally {
      await context.close()
    }
  } finally {
    active--
    waiting.shift()?.()
  }
}

export async function closeBrowser(): Promise<void> {
  const opened = await browser?.catch(() => null)
  browser = null
  await opened?.close()
}
