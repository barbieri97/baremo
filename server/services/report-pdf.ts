/** Relatórios e documentos em PDF: dados numa transação curta, impressão fora dela. */

import { z } from 'zod'
import { inDatabase } from '../db'
import type { BaremoDatabase } from '../db'
import { invalid, notFound } from '../rpc'
import { renderPdf } from '../pdf/render'
import { REPORT_CSS } from '../pdf/styles'
import { renderComparativeReport, renderResultsReport } from '../pdf/templates'
import { buildComparativeReport } from './reports'
import { buildResultsOverview } from './results-overview'
import { renderResultsCharts } from '../pdf/results-charts'
import { DOCUMENT_CSS, renderDocumentReport } from '../pdf/document-template'
import { buildDocumentReport } from './document-report'
import { recordAudit } from './audit'
import { idSchema } from '@shared/contracts/entities'
import { formatIsoDate, today } from '@shared/domain/dates'
import { REPORT_KIND_LABELS, REPORT_KINDS } from '@shared/labels'
import { slug } from '../util/slug'

export const reportRequestSchema = z.object({
  kind: z.enum(REPORT_KINDS),
  assessmentId: idSchema.nullable().default(null),
  comparisonAssessmentId: idSchema.nullable().default(null),
  comparisonAssessmentIds: z.array(idSchema).max(6).default([]),
  documentId: idSchema.nullable().default(null)
})
export type ReportRequest = z.output<typeof reportRequestSchema>

interface Prepared {
  readonly bodyHtml: string
  readonly title: string
  readonly patientName: string
  readonly suggestedFileName: string
}

export async function generateReport(
  input: ReportRequest
): Promise<{ fileName: string; pdf: Buffer }> {
  const prepared = await inDatabase((handle) => prepare(handle, input))
  const pdf = await renderPdf({
    title: prepared.title,
    bodyHtml: prepared.bodyHtml,
    // Os dois, sempre: um documento usa blocos que só o DOCUMENT_CSS estiliza.
    css: REPORT_CSS + DOCUMENT_CSS,
    header: { left: prepared.patientName, right: prepared.title },
    issuedAt: formatIsoDate(today())
  })
  await inDatabase((handle) =>
    recordAudit(handle, {
      entity: 'report',
      entityId: input.assessmentId ?? input.documentId,
      action: 'export',
      summary: `${REPORT_KIND_LABELS[input.kind]} exportado em PDF.`
    })
  )
  return { fileName: prepared.suggestedFileName, pdf }
}

async function prepare(handle: BaremoDatabase, input: ReportRequest): Promise<Prepared> {
  switch (input.kind) {
    case 'results': {
      if (input.assessmentId === null) throw invalid('Informe a avaliação do relatório.')
      const overview = await buildResultsOverview(
        handle,
        input.assessmentId,
        input.comparisonAssessmentIds
      )
      return {
        bodyHtml: renderResultsReport(overview, renderResultsCharts(overview)),
        title: 'Relatório de Resultados',
        patientName: overview.patient.fullName,
        suggestedFileName: fileName(overview.patient.fullName, 'resultados')
      }
    }

    case 'comparative': {
      if (input.assessmentId === null || input.comparisonAssessmentId === null) {
        throw invalid('O relatório comparativo exige duas avaliações.')
      }
      if (input.assessmentId === input.comparisonAssessmentId) {
        throw invalid('Selecione duas avaliações diferentes para comparar.')
      }
      const report = await buildComparativeReport(
        handle,
        input.assessmentId,
        input.comparisonAssessmentId
      )
      return {
        bodyHtml: renderComparativeReport(report),
        title: 'Relatório Comparativo',
        patientName: report.patient.fullName,
        suggestedFileName: fileName(report.patient.fullName, 'comparativo')
      }
    }

    case 'document': {
      if (input.documentId === null) throw notFound('Documento não informado.')
      const report = await buildDocumentReport(handle, input.documentId)
      return {
        bodyHtml: renderDocumentReport(report),
        title: report.title,
        patientName: report.patient.fullName,
        suggestedFileName: fileName(report.patient.fullName, slug(report.title))
      }
    }
  }
}

/**
 * Nome sugerido do arquivo.
 *
 * O nome do paciente entra aqui, então passa por `slug` antes: um nome com
 * barra ou dois pontos não é aceito em alguns sistemas.
 */
function fileName(patientName: string, suffix: string): string {
  return `${slug(patientName)}-${suffix}-${today()}.pdf`
}
