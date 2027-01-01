/** Linhas de faixas em edição, comuns ao editor, ao teste novo e à importação. */

import { validateRangeSet } from '@shared/domain/ranges'
import type { RangeIssue } from '@shared/domain/ranges'
import type { ClassificationLevel } from '@shared/domain/levels'
import type { ScoreType } from '@shared/domain/score-types'
import type { ClassificationRangeDraft } from '@shared/contracts/entities'

export interface RangeRow {
  key: number
  classificationName: string
  minValue: number
  maxValue: number
  colorId: string
  level: ClassificationLevel | null
}

let nextKey = 1

export function toRow(range: Omit<RangeRow, 'key'>): RangeRow {
  const { classificationName, minValue, maxValue, colorId, level } = range
  return { key: nextKey++, classificationName, minValue, maxValue, colorId, level }
}

export function toDrafts(rows: readonly RangeRow[], inverted: boolean): ClassificationRangeDraft[] {
  return rows.map(({ key: _key, ...row }) => ({
    ...row,
    classificationName: row.classificationName.trim(),
    inverted
  }))
}

/** Problemas que impedem salvar. Um conjunto vazio é ponto de partida, não erro. */
export function rangeIssues(rows: readonly RangeRow[], scoreType: ScoreType): RangeIssue[] {
  // Um campo numérico vazio chega como texto.
  const incomplete = rows.filter(
    (row) => typeof row.minValue !== 'number' || typeof row.maxValue !== 'number'
  )
  if (incomplete.length > 0) {
    return [
      {
        code: 'inverted_bounds',
        message: 'Preencha os dois limites de cada faixa.',
        rangeIds: incomplete.map((row) => String(row.key))
      }
    ]
  }
  return validateRangeSet(
    rows.map((row) => ({
      ...row,
      id: String(row.key),
      colorHex: '#000000',
      version: 1,
      inverted: false
    })),
    scoreType
  ).filter((issue) => issue.code !== 'empty')
}
