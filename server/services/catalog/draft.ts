/**
 * Monta um rascunho de catálogo a partir de linhas soltas, vindas de uma
 * planilha ou da extração por IA. As duas origens seguem as mesmas regras:
 * casar com o que a conta já tem pelo nome e anotar tudo o que foi ajustado.
 */

import { randomUUID } from 'node:crypto'
import type { BaremoDatabase } from '../../db/gateway'
import { listColors } from '../../repositories/config'
import { listCognitiveFunctions, listInstruments } from '../../repositories/trees'
import { CATALOG_FILE_SCHEMA } from '@shared/contracts/catalog'
import type {
  CatalogColor,
  CatalogDraft,
  CatalogFile,
  CatalogInstrument,
  CatalogIssue,
  CatalogRangeSet
} from '@shared/contracts/catalog'
import {
  isClassificationLevel,
  levelColor,
  levelLabel,
  suggestLevelsByName
} from '@shared/domain/levels'
import type { ClassificationLevel } from '@shared/domain/levels'
import { validateRangeSet } from '@shared/domain/ranges'
import { isBounded, SCORE_TYPE_DOMAINS } from '@shared/domain/score-types'
import type { ScoreType } from '@shared/domain/score-types'
import { SCORE_TYPE_LABELS } from '@shared/labels'
import { ancestorPath } from '@shared/domain/tree'

export interface CatalogRow {
  /** Do teste ao subteste. Vazio quando a linha só descreve uma função. */
  readonly instrumentPath: readonly string[]
  readonly acronym?: string | null
  readonly functionPath?: readonly string[] | null
  readonly functionDescription?: string | null
  readonly secondaryFunctionPaths?: readonly (readonly string[])[]
  readonly minAgeYears?: number | null
  readonly maxAgeYears?: number | null
  readonly reference?: string | null
  readonly range?: {
    readonly scoreType: ScoreType
    readonly name: string
    readonly min: number | null
    readonly max: number | null
    readonly level: number | null
    readonly color: string | null
    readonly inverted: boolean
  } | null
}

type RangeRow = NonNullable<CatalogRow['range']>

interface PendingInstrument extends CatalogInstrument {
  readonly sets: Map<ScoreType, RangeRow[]>
}

const MAX_NOTES = 200

export async function buildDraft(
  handle: BaremoDatabase,
  rows: readonly CatalogRow[],
  options: { fileName: string; source: CatalogDraft['source']; notes: readonly string[] }
): Promise<CatalogDraft> {
  const notes = [...options.notes]
  const note = (message: string): void => {
    if (notes.length < MAX_NOTES && !notes.includes(message)) notes.push(message.slice(0, 500))
  }

  const existing = await listInstruments(handle)
  const functionRows = await listCognitiveFunctions(handle)
  const idByPath = new Map(
    existing.map((node) => [keyOf(ancestorPath(existing, node.id).map((item) => item.name)), node])
  )
  /** "Memória de trabalho" sozinha casa com a função de mesmo nome dentro de "Memória". */
  const functionPathByName = new Map<string, string[] | null>()
  for (const row of functionRows) {
    const key = normalize(row.name)
    const path = ancestorPath(functionRows, row.id).map((item) => item.name)
    functionPathByName.set(key, functionPathByName.has(key) ? null : path)
  }
  const resolvePath = (path: readonly string[]): string[] =>
    (path.length === 1 && functionPathByName.get(normalize(path[0]!))) || [...path]

  const functions = new Map<string, { path: string[]; description: string | null }>()
  const declareFunction = (
    path: readonly string[],
    description: string | null = null
  ): string[] => {
    const resolved = resolvePath(path)
    const key = keyOf(resolved)
    const known = functions.get(key)
    if (!known) functions.set(key, { path: resolved, description })
    else if (description !== null && known.description === null) known.description = description
    return resolved
  }

  const instruments = new Map<string, PendingInstrument>()
  const ensure = (path: readonly string[]): PendingInstrument => {
    const key = keyOf(path)
    const known = instruments.get(key)
    if (known) return known

    const parent = path.length > 1 ? ensure(path.slice(0, -1)) : null
    const stored = idByPath.get(key)
    const functionId = stored?.cognitiveFunctionId ?? null
    const pathOf = (id: string): string[] => ancestorPath(functionRows, id).map((item) => item.name)
    const created: PendingInstrument = {
      id: stored?.id ?? randomUUID(),
      parentId: parent?.id ?? null,
      name: stored?.name ?? path.at(-1)!,
      acronym: stored?.acronym ?? null,
      cognitiveFunctionPath: functionId === null ? null : pathOf(functionId),
      ...(stored ? { secondaryFunctionPaths: stored.secondaryFunctionIds.map(pathOf) } : {}),
      minAgeYears: stored?.minAgeYears ?? null,
      maxAgeYears: stored?.maxAgeYears ?? null,
      reference: stored?.reference ?? null,
      order: stored?.order ?? instruments.size,
      ...(stored ? { inheritsRanges: stored.inheritsRanges } : {}),
      sets: new Map()
    }
    instruments.set(key, created)
    return created
  }

  for (const row of rows) {
    const functionPath = row.functionPath?.length
      ? declareFunction(
          row.functionPath,
          row.instrumentPath.length === 0 ? row.functionDescription : null
        )
      : null
    if (row.instrumentPath.length === 0) continue

    const target = ensure(row.instrumentPath) as {
      -readonly [K in keyof PendingInstrument]: PendingInstrument[K]
    }
    if (row.acronym) target.acronym = row.acronym.slice(0, 200)
    if (functionPath) target.cognitiveFunctionPath = functionPath
    if (row.secondaryFunctionPaths?.length) {
      target.secondaryFunctionPaths = row.secondaryFunctionPaths.map((path) =>
        declareFunction(path)
      )
    }
    if (isAge(row.minAgeYears)) target.minAgeYears = row.minAgeYears
    if (isAge(row.maxAgeYears)) target.maxAgeYears = row.maxAgeYears
    if (row.reference) target.reference = row.reference.slice(0, 20_000)
    if (row.range) {
      const bucket = target.sets.get(row.range.scoreType) ?? []
      bucket.push(row.range)
      target.sets.set(row.range.scoreType, bucket)
    }
  }

  // ── Faixas e cores ──
  const palette = await listColors(handle)
  const colors = new Map<string, CatalogColor>()
  const colorFor = (row: RangeRow, level: ClassificationLevel): string => {
    const wanted = row.color?.trim() ?? ''
    const hex = /^#[0-9a-f]{6}$/i.test(wanted) ? wanted.toUpperCase() : null
    const named = palette.find((color) => normalize(color.name) === normalize(wanted))
    const value = hex ?? named?.hex.toUpperCase() ?? levelColor(level).toUpperCase()
    const stored = palette.find((color) => color.hex.toUpperCase() === value)
    const color = colors.get(value) ?? {
      id: stored?.id ?? randomUUID(),
      name: stored?.name ?? (hex ? value : levelLabel(level)),
      hex: value
    }
    colors.set(value, color)
    return color.id
  }

  const ranges: CatalogRangeSet[] = []
  for (const instrument of instruments.values()) {
    for (const [scoreType, entries] of instrument.sets) {
      const label = `"${instrument.name}" (${SCORE_TYPE_LABELS[scoreType]})`
      const set = completeLimits(entries, scoreType, label, note)
      if (set.length === 0) continue

      const inverted = set.some((entry) => entry.inverted)
      const suggested = suggestLevelsByName(
        set.map((entry) => entry.name),
        inverted
      )
      if (set.some((entry) => !isClassificationLevel(entry.level))) {
        note(`Níveis de ${label} sugeridos pelos nomes e pela ordem das faixas. Confira.`)
      }
      ranges.push({
        instrumentId: instrument.id,
        scoreType,
        entries: set.map((entry, index) => {
          const level = isClassificationLevel(entry.level) ? entry.level : suggested[index]!
          return {
            classificationName: entry.name.slice(0, 200),
            minValue: entry.min,
            maxValue: entry.max,
            colorId: colorFor(entry, level),
            level,
            inverted
          }
        })
      })
      ;(instrument as { inheritsRanges?: boolean }).inheritsRanges = false
    }
  }

  const catalog: CatalogFile = {
    schema: CATALOG_FILE_SCHEMA,
    exportedAt: new Date().toISOString(),
    appVersion: '',
    colors: [...colors.values()],
    cognitiveFunctions: [...functions.values()],
    instruments: [...instruments.values()].map(({ sets: _sets, ...instrument }) => ({
      ...instrument,
      // Subteste sem faixas próprias acompanha o teste.
      inheritsRanges: instrument.inheritsRanges ?? true
    })),
    ranges
  }
  return { fileName: options.fileName, source: options.source, catalog, notes }
}

/**
 * Manuais escrevem "25 a 74" e "75 a 100"; aqui a faixa termina onde a próxima
 * começa. Pontas em branco vão até o fim da escala. Tudo que é completado vira
 * nota, e um limite que não dá para deduzir elimina a faixa em vez de chutar.
 */
function completeLimits(
  entries: readonly RangeRow[],
  scoreType: ScoreType,
  label: string,
  note: (message: string) => void
): (RangeRow & { min: number; max: number })[] {
  const domain = SCORE_TYPE_DOMAINS[scoreType]
  if (!isBounded(domain)) {
    note(`Faixas de ${label} ignoradas: escore bruto não recebe classificação automática.`)
    return []
  }

  const position = (entry: RangeRow): number =>
    entry.min ?? (entry.max === null ? Infinity : entry.max - 1e-6)
  const sorted = [...entries].sort((a, b) => position(a) - position(b))
  const result: (RangeRow & { min: number; max: number })[] = []

  for (const [index, entry] of sorted.entries()) {
    const previous = result.at(-1)
    const next = sorted[index + 1]
    let { min, max } = entry

    if (min === null && max === null) {
      note(`A faixa "${entry.name}" de ${label} veio sem limites e ficou de fora.`)
      continue
    }
    if (min === null) {
      min = previous?.max ?? domain.min
      note(
        `Limites em branco de ${label} foram completados pela faixa vizinha ou pelo fim da escala. Confira.`
      )
    }
    if (max === null) {
      max = next?.min ?? domain.max
      note(
        `Limites em branco de ${label} foram completados pela faixa vizinha ou pelo fim da escala. Confira.`
      )
    }
    const gap = next?.min === null || next === undefined ? 0 : next.min - max
    const tolerance = Number.isInteger(max) && Number.isInteger(next?.min ?? max) ? 1 : 0.1
    if (gap > 0 && gap <= tolerance + 1e-9) {
      max = next!.min!
      note(
        'Faixas escritas como "25 a 74, 75 a 100" foram emendadas: cada uma termina onde a próxima começa.'
      )
    }
    result.push({ ...entry, min, max })
  }
  return result
}

/** Problemas que impedem a importação, presos ao instrumento certo. */
export function findIssues(catalog: CatalogFile): CatalogIssue[] {
  const issues: CatalogIssue[] = []
  const seen = new Set<string>()

  for (const instrument of catalog.instruments) {
    const key = `${instrument.parentId ?? ''}/${normalize(instrument.name)}`
    if (seen.has(key)) {
      issues.push({
        instrumentId: instrument.id,
        scoreType: null,
        message: 'Há dois itens com este nome no mesmo nível.'
      })
    }
    seen.add(key)
    const { minAgeYears: min, maxAgeYears: max } = instrument
    if (min !== null && max !== null && min > max) {
      issues.push({
        instrumentId: instrument.id,
        scoreType: null,
        message: 'A idade mínima é maior que a máxima.'
      })
    }
  }

  for (const set of catalog.ranges) {
    if (!SCORE_TYPE_DOMAINS[set.scoreType].autoClassify) continue
    for (const issue of validateRangeSet(
      set.entries.map((entry, index) => ({
        ...entry,
        id: String(index),
        colorHex: '#000000',
        version: 1,
        level: entry.level ?? null,
        inverted: entry.inverted ?? false
      })),
      set.scoreType
    )) {
      issues.push({
        instrumentId: set.instrumentId,
        scoreType: set.scoreType,
        message: issue.message
      })
    }
  }
  return issues
}

function isAge(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 120
}

function keyOf(path: readonly string[]): string {
  return path.map(normalize).join('\u0000')
}

export function normalize(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase()
}
