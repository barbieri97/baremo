/** Do arquivo ao catálogo: leitura, rascunho, conferência e cadastro numa página. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import { seedIfEmpty } from '../../server/db/seed'
import {
  createAssessment,
  listAssessmentsByPatient,
  saveResult
} from '../../server/repositories/assessments'
import { listResolvedRangesForInstruments } from '../../server/repositories/classification-ranges'
import { createPatient } from '../../server/repositories/patients'
import { listInstruments, moveInstrument } from '../../server/repositories/trees'
import { extractCatalogRows } from '../../server/services/catalog/ai-extract'
import type { ExtractObject } from '../../server/services/catalog/ai-extract'
import { createFullInstrument, duplicateInstrument } from '../../server/services/catalog/create'
import { buildDraft, findIssues } from '../../server/services/catalog/draft'
import { applyCatalogImport } from '../../server/services/catalog/import'
import { buildTemplateWorkbook, readCatalogSheet } from '../../server/services/catalog/spreadsheet'
import { suggestLevelsByName } from '@shared/domain/levels'

let handle: TestDatabase
let directory: string

beforeEach(async () => {
  handle = await openTestDatabase()
  await seedIfEmpty(handle)
  directory = mkdtempSync(join(tmpdir(), 'baremo-catalogo-'))
})
afterEach(async () => {
  await handle.close()
  rmSync(directory, { recursive: true, force: true })
})

async function draftOf(name: string, content: Buffer | string) {
  const path = join(directory, name)
  writeFileSync(path, content)
  const sheet = await readCatalogSheet(path, name)
  if (!sheet) throw new Error('planilha não reconhecida')
  return await buildDraft(handle, sheet.rows, {
    fileName: name,
    source: 'arquivo',
    notes: sheet.notes
  })
}

const BLANK = {
  parentId: null,
  acronym: null,
  cognitiveFunctionId: null,
  secondaryFunctionIds: [],
  minAgeYears: null,
  maxAgeYears: null,
  reference: null,
  order: 0
}

describe('planilha', () => {
  it('a planilha modelo vira um catálogo válido e gravável', async () => {
    const draft = await draftOf('modelo.xlsx', await buildTemplateWorkbook())
    expect(findIssues(draft.catalog)).toEqual([])
    await applyCatalogImport(handle, draft.catalog)

    const instruments = await listInstruments(handle)
    const test = instruments.find((node) => node.name === 'Teste de Exemplo')!
    const part = instruments.find((node) => node.parentId === test.id)!
    expect(part.name).toBe('Parte A')
    const ranges = await listResolvedRangesForInstruments(handle, [part.id])
    expect(ranges.length).toBeGreaterThan(0)
  })

  it('importar de novo não duplica', async () => {
    const workbook = await buildTemplateWorkbook()
    await applyCatalogImport(handle, (await draftOf('modelo.xlsx', workbook)).catalog)
    const before = (await listInstruments(handle)).length
    await applyCatalogImport(handle, (await draftOf('modelo.xlsx', workbook)).catalog)
    expect((await listInstruments(handle)).length).toBe(before)
  })

  it('CSV com sobreposição é apontado no teste certo', async () => {
    const draft = await draftOf(
      'faixas.csv',
      'Teste;Tipo de escore;Classificação;Mínimo;Máximo\nA;Percentil;Baixo;0;60\nA;Percentil;Alto;40;100\n'
    )
    const issues = findIssues(draft.catalog)
    expect(issues.length).toBeGreaterThan(0)
    expect(issues[0]!.instrumentId).toBe(draft.catalog.instruments[0]!.id)
  })
})

describe('extração por IA', () => {
  const answer = (output: unknown): ExtractObject => (async () => output) as ExtractObject
  const item = (subteste: string | null, faixas: unknown[]) => ({
    teste: 'Escala',
    subteste,
    sigla: null,
    funcao: null,
    idadeMinima: null,
    idadeMaxima: null,
    referencia: null,
    tipoEscore: faixas.length > 0 ? 'percentile' : null,
    escoreAltoEPior: false,
    faixas
  })

  it('mantém subtestes sem faixas e avisa do limite que faltava', async () => {
    const { rows, notes } = await extractCatalogRows(
      { kind: 'text', text: 'documento' },
      answer({
        itens: [
          item(null, [
            { classificacao: 'Limítrofe', minimo: null, maximo: 25 },
            { classificacao: 'Médio', minimo: 25, maximo: null }
          ]),
          item('Labirinto', [])
        ],
        naoEncontrado: []
      })
    )
    const draft = await buildDraft(handle, rows, { fileName: 'x.pdf', source: 'ia', notes })
    expect(draft.catalog.instruments.map((node) => node.name)).toEqual(['Escala', 'Labirinto'])
    expect(draft.notes.some((note) => note.includes('Limites em branco'))).toBe(true)
    expect(draft.catalog.ranges[0]!.entries.map((entry) => entry.level)).toEqual([2, 3])
  })
})

describe('níveis sugeridos pelo nome', () => {
  it('"Médio" fica dentro do esperado, não acima', () => {
    expect(suggestLevelsByName(['Deficitário', 'Limítrofe', 'Médio', 'Alto'], false)).toEqual([
      1, 2, 3, 4
    ])
    expect(suggestLevelsByName(['Média inferior', 'Média', 'Média superior'], false)).toEqual([
      2, 3, 4
    ])
  })

  it('nome desconhecido ou escala invertida usa a posição', () => {
    expect(suggestLevelsByName(['A', 'B', 'C', 'D', 'E'], false)).toEqual([1, 2, 3, 4, 5])
    expect(suggestLevelsByName(['Baixo', 'Médio', 'Alto'], true)[0]).toBe(5)
  })
})

describe('cadastro numa página', () => {
  async function fullTest() {
    const colorId = (await draftOf('m.xlsx', await buildTemplateWorkbook())).catalog.colors[0]!.id
    return await createFullInstrument(handle, {
      input: { ...BLANK, name: 'Bateria' },
      subtests: ['Um', 'Dois'],
      scoreType: 'percentile',
      ranges: [
        {
          classificationName: 'Baixo',
          minValue: 0,
          maxValue: 50,
          colorId,
          level: 2,
          inverted: false
        },
        {
          classificationName: 'Médio',
          minValue: 50,
          maxValue: 100,
          colorId,
          level: 3,
          inverted: false
        }
      ]
    })
  }

  it('cria os subtestes em ordem, herdando as faixas', async () => {
    const test = await fullTest()
    const children = (await listInstruments(handle)).filter((node) => node.parentId === test.id)
    expect(children.map((node) => node.name)).toEqual(['Um', 'Dois'])
    expect(await listResolvedRangesForInstruments(handle, [children[0]!.id])).toHaveLength(2)
  })

  it('a cópia leva subtestes e faixas e não mexe no original', async () => {
    const test = await fullTest()
    const copy = await duplicateInstrument(handle, test.id)
    expect(copy.id).not.toBe(test.id)
    const all = await listInstruments(handle)
    expect(all.filter((node) => node.parentId === copy.id)).toHaveLength(2)
    expect(all.filter((node) => node.parentId === test.id)).toHaveLength(2)
    expect(await listResolvedRangesForInstruments(handle, [copy.id])).toHaveLength(2)
  })

  it('mover para o começo renumera os irmãos', async () => {
    const test = await fullTest()
    const second = (await listInstruments(handle)).find((node) => node.name === 'Dois')!
    await moveInstrument(handle, second.id, test.id, 0)
    const ordered = (await listInstruments(handle))
      .filter((node) => node.parentId === test.id)
      .sort((a, b) => a.order - b.order)
    expect(ordered.map((node) => node.name)).toEqual(['Dois', 'Um'])
    expect(new Set(ordered.map((node) => node.order)).size).toBe(2)
  })
})

it('a lista de avaliações conta os resultados de cada uma', async () => {
  const test = await createFullInstrument(handle, {
    input: { ...BLANK, name: 'Teste' },
    subtests: [],
    scoreType: null,
    ranges: []
  })
  const patient = await createPatient(handle, {
    fullName: 'Paciente de Teste',
    birthDate: '1990-05-04',
    sex: 'unspecified',
    education: null,
    handedness: 'right',
    guardian: null,
    contact: null,
    notes: null
  })
  const create = (date: string) =>
    createAssessment(handle, {
      patientId: patient.id,
      date,
      referralReason: null,
      complaint: null,
      notes: null
    })
  const withResult = await create('2026-01-10')
  const empty = await create('2026-02-10')
  await saveResult(handle, null, {
    assessmentId: withResult.id,
    instrumentId: test.id,
    scoreType: 'raw',
    value: 10,
    status: 'applied',
    notes: null,
    override: null
  })

  const list = await listAssessmentsByPatient(handle, patient.id)
  expect(list.find((item) => item.id === withResult.id)?.resultCount).toBe(1)
  expect(list.find((item) => item.id === empty.id)?.resultCount).toBe(0)
})
