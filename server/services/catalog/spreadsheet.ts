/**
 * Planilhas do catálogo. A leitura é guiada pelos títulos das colunas, não pela
 * ordem nem pelo nome das abas: qualquer aba pode trazer funções, testes e faixas.
 */

import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import ExcelJS from 'exceljs'
import { normalize } from './draft'
import type { CatalogRow } from './draft'
import { SCORE_TYPE_LABELS, SCORE_TYPE_SHORT_LABELS } from '@shared/labels'
import { SCORE_TYPES } from '@shared/domain/score-types'
import type { ScoreType } from '@shared/domain/score-types'

type Cell = string | number | null
type Table = { readonly name: string; readonly rows: Cell[][] }

const COLUMNS = {
  test: ['teste', 'instrumento'],
  subtest: ['subteste'],
  acronym: ['sigla'],
  function: ['funcao principal', 'funcao', 'funcao cognitiva'],
  secondary: ['funcoes secundarias', 'funcao secundaria'],
  description: ['descricao'],
  minAge: ['idade minima'],
  maxAge: ['idade maxima'],
  reference: ['referencia'],
  scoreType: ['tipo de escore', 'escore'],
  classification: ['classificacao', 'faixa'],
  min: ['minimo', 'de'],
  max: ['maximo', 'ate'],
  level: ['nivel'],
  color: ['cor'],
  inverted: ['escore alto e pior', 'invertido']
} as const
type Column = keyof typeof COLUMNS

const MAX_ROWS = 20_000

/** Linhas do modelo, ou `null` quando a planilha não tem colunas conhecidas. */
export async function readCatalogSheet(
  path: string,
  name: string
): Promise<{ rows: CatalogRow[]; notes: string[] } | null> {
  const rows: CatalogRow[] = []
  const notes: string[] = []
  let recognized = false

  for (const table of await readTables(path, name)) {
    const headerAt = table.rows.slice(0, 15).findIndex((row) => {
      const found = columnsOf(row)
      return found.has('test') || (found.has('function') && found.has('description'))
    })
    if (headerAt < 0) continue
    recognized = true
    const columns = columnsOf(table.rows[headerAt]!)
    let lastTest = ''

    for (const [offset, cells] of table.rows.slice(headerAt + 1).entries()) {
      const text = (column: Column): string | null => {
        const at = columns.get(column)
        const value = at === undefined ? null : cells[at]
        return value === null || value === undefined || String(value).trim() === ''
          ? null
          : String(value).trim().slice(0, 20_000)
      }
      if (cells.every((cell) => cell === null || String(cell).trim() === '')) continue
      const where = `linha ${headerAt + offset + 2} de "${table.name}"`

      // Célula mesclada ou repetida em branco vale o teste da linha de cima.
      const test = text('test') ?? (text('subtest') || text('classification') ? lastTest : '')
      if (test) lastTest = test
      const instrumentPath = test ? [test, ...splitPath(text('subtest'))] : []
      const functionPath = splitPath(text('function'))
      if (instrumentPath.length === 0 && functionPath.length === 0) continue

      const scoreLabel = text('scoreType')
      const classification = text('classification')
      let range: CatalogRow['range'] = null
      if (classification) {
        const scoreType = scoreTypeOf(scoreLabel)
        if (scoreType === null) {
          notes.push(
            `Faixa da ${where} ignorada: tipo de escore "${scoreLabel ?? 'em branco'}" não reconhecido.`
          )
        } else {
          range = {
            scoreType,
            name: classification,
            min: toNumber(text('min')),
            max: toNumber(text('max')),
            level: toNumber(text('level')),
            color: text('color'),
            inverted: /^(s|sim|x|1|true|verdadeiro)$/i.test(text('inverted') ?? '')
          }
        }
      }

      rows.push({
        instrumentPath: instrumentPath.map((part) => part.slice(0, 200)),
        acronym: text('acronym'),
        functionPath,
        functionDescription: text('description'),
        secondaryFunctionPaths: (text('secondary') ?? '')
          .split(';')
          .map((item) => splitPath(item))
          .filter((item) => item.length > 0),
        minAgeYears: toNumber(text('minAge')),
        maxAgeYears: toNumber(text('maxAge')),
        reference: text('reference'),
        range
      })
    }
  }
  return recognized ? { rows, notes } : null
}

/** Conteúdo como texto separado por tabulação, para a IA ler. */
export async function spreadsheetToText(path: string, name = path): Promise<string> {
  return (await readTables(path, name))
    .map(
      (table) =>
        `## ${table.name}\n${table.rows.map((row) => row.map((cell) => cell ?? '').join('\t')).join('\n')}`
    )
    .join('\n\n')
}

/** Planilha de exemplo para baixar, já com uma linha preenchida em cada aba. */
export async function buildTemplateWorkbook(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = (
    name: string,
    headers: string[],
    rows: (string | number)[][]
  ): ExcelJS.Worksheet => {
    const created = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    created.addRow(headers)
    created.addRows(rows)
    created.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    created.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A365D' } }
    created.columns.forEach((column, index) => {
      column.width = Math.max(14, headers[index]!.length + 4)
    })
    return created
  }

  sheet(
    'Testes',
    [
      'Teste',
      'Subteste',
      'Sigla',
      'Função principal',
      'Funções secundárias',
      'Idade mínima',
      'Idade máxima',
      'Referência'
    ],
    [
      ['Teste de Exemplo', '', 'TEX', 'Atenção', '', 6, 90, 'Manual do teste'],
      [
        'Teste de Exemplo',
        'Parte A',
        '',
        'Atenção > Atenção sustentada',
        'Velocidade de processamento',
        '',
        '',
        ''
      ]
    ]
  )
  const ranges = sheet(
    'Faixas',
    [
      'Teste',
      'Subteste',
      'Tipo de escore',
      'Classificação',
      'Mínimo',
      'Máximo',
      'Nível',
      'Cor',
      'Escore alto é pior'
    ],
    [
      ['Teste de Exemplo', '', 'Percentil', 'Inferior', '', 5, 1, '', 'não'],
      ['Teste de Exemplo', '', 'Percentil', 'Média inferior', 5, 25, 2, '', 'não'],
      ['Teste de Exemplo', '', 'Percentil', 'Média', 25, 75, 3, '', 'não'],
      ['Teste de Exemplo', '', 'Percentil', 'Superior', 75, '', 5, '', 'não']
    ]
  )
  const labels = SCORE_TYPES.filter((type) => type !== 'raw').map(
    (type) => SCORE_TYPE_SHORT_LABELS[type]
  )
  for (let row = 2; row <= 1000; row++) {
    ranges.getCell(`C${row}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`"${labels.join(',')}"`]
    }
    ranges.getCell(`G${row}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"1,2,3,4,5"']
    }
  }
  sheet(
    'Funções',
    ['Função', 'Descrição'],
    [['Atenção > Atenção sustentada', 'Manter o foco por tempo prolongado']]
  )

  const help = workbook.addWorksheet('Como preencher')
  help.getColumn(1).width = 110
  help.addRows([
    [
      'Apague as linhas de exemplo e preencha com os seus testes. Nada é gravado antes de você conferir na tela.'
    ],
    ['Use " > " para indicar o que fica dentro do quê: "Atenção > Atenção sustentada".'],
    ['Separe funções secundárias com ponto e vírgula.'],
    ['Faixas do teste valem para todos os subtestes que não tiverem faixas próprias.'],
    [
      'Cada faixa termina onde a próxima começa. Deixe o mínimo ou o máximo em branco para ir até o fim da escala.'
    ],
    [
      'Nível: 1 muito rebaixado, 2 rebaixado, 3 dentro do esperado, 4 acima, 5 muito acima. Em branco, o Baremo sugere.'
    ],
    ['Cor: nome de uma cor da sua paleta ou código como #2F855A. Em branco, segue o nível.'],
    [`Tipos de escore: ${labels.join(', ')}.`]
  ])
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

async function readTables(path: string, name: string): Promise<Table[]> {
  if (extname(name).toLowerCase() === '.csv') {
    return [{ name: 'Planilha', rows: parseCsv(decode(await readFile(path))) }]
  }
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(path)
  return workbook.worksheets.map((sheet) => {
    const rows: Cell[][] = []
    sheet.eachRow({ includeEmpty: true }, (row) => {
      if (rows.length >= MAX_ROWS) return
      const cells: Cell[] = []
      for (let column = 1; column <= Math.min(row.cellCount, 60); column++) {
        cells.push(cellValue(row.getCell(column)))
      }
      rows.push(cells)
    })
    return { name: sheet.name, rows }
  })
}

function cellValue(cell: ExcelJS.Cell): Cell {
  // Em mesclagem, o ExcelJS repete o valor em toda célula; só a primeira conta.
  if (cell.isMerged && cell.master.address !== cell.address) return null
  const value = cell.type === ExcelJS.ValueType.Formula ? cell.result : cell.value
  if (typeof value === 'number') return value
  return value === null || value === undefined ? null : cell.text
}

/** Excel em português salva CSV em Windows-1252. */
function decode(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function parseCsv(text: string): Cell[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const separator = [';', '\t', ','].sort(
    (a, b) => firstLine.split(b).length - firstLine.split(a).length
  )[0]!
  const rows: Cell[][] = []
  let row: Cell[] = []
  let cell = ''
  let quoted = false

  for (let index = 0; index < text.length && rows.length < MAX_ROWS; index++) {
    const char = text[index]!
    if (quoted) {
      if (char !== '"') cell += char
      else if (text[index + 1] === '"') {
        cell += '"'
        index++
      } else quoted = false
    } else if (char === '"' && cell === '') quoted = true
    else if (char === separator) {
      row.push(cell)
      cell = ''
    } else if (char === '\n') {
      row.push(cell.replace(/\r$/, ''))
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell.replace(/\r$/, '')])
  return rows
}

function columnsOf(row: readonly Cell[]): Map<Column, number> {
  const found = new Map<Column, number>()
  row.forEach((cell, index) => {
    const label = normalize(String(cell ?? ''))
      .replace(/\s*\(.*\)$/, '')
      .replace(/[?*:]/g, '')
      .trim()
    for (const [column, names] of Object.entries(COLUMNS) as [Column, readonly string[]][]) {
      if (names.includes(label) && !found.has(column)) found.set(column, index)
    }
  })
  return found
}

function splitPath(value: string | null): string[] {
  return (value ?? '')
    .split('>')
    .map((part) => part.trim().slice(0, 200))
    .filter((part) => part !== '')
}

function toNumber(value: string | null): number | null {
  if (value === null) return null
  const parsed = Number(value.replace(/\s/g, '').replace(/[−–]/g, '-').replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

const SCORE_ALIASES: Readonly<Record<string, ScoreType>> = {
  'escore z': 'zScore',
  'z-score': 'zScore',
  'escore t': 'tScore',
  't-score': 'tScore',
  'escore padrao': 'standardScore',
  'escore ponderado': 'scaledScore',
  'pontuacao bruta': 'points',
  estanino: 'stanine'
}

export function scoreTypeOf(label: string | null): ScoreType | null {
  if (label === null) return null
  const wanted = normalize(label)
  return (
    SCORE_ALIASES[wanted] ??
    SCORE_TYPES.find((type) =>
      [type, SCORE_TYPE_LABELS[type], SCORE_TYPE_SHORT_LABELS[type]].some(
        (name) => normalize(name) === wanted
      )
    ) ??
    null
  )
}
