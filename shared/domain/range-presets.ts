/**
 * Conjuntos de faixas para começar sem digitar tudo.
 *
 * Não são normas de teste nenhum: são os cortes estatísticos de 1 e 2 desvios
 * padrão, na unidade de cada escore. A pessoa ajusta ao manual que utiliza.
 */

import { CLASSIFICATION_LEVELS, levelLabel, suggestLevels } from './levels'
import type { ClassificationLevel } from './levels'
import { isBounded, SCORE_TYPE_DOMAINS } from './score-types'
import type { ScoreType } from './score-types'

export interface RangePreset {
  readonly label: string
  readonly cuts: readonly number[]
}

export interface PresetRange {
  readonly classificationName: string
  readonly minValue: number
  readonly maxValue: number
  readonly level: ClassificationLevel
}

/** Cortes em -2, -1, +1 e +2 desvios padrão. */
const DEVIATION_CUTS: Partial<Record<ScoreType, readonly [number, number, number, number]>> = {
  percentile: [2, 16, 84, 98],
  zScore: [-2, -1, 1, 2],
  tScore: [30, 40, 60, 70],
  standardScore: [70, 85, 115, 130],
  scaledScore: [4, 7, 13, 16]
}

export function presetsFor(scoreType: ScoreType): RangePreset[] {
  const domain = SCORE_TYPE_DOMAINS[scoreType]
  if (!isBounded(domain)) return []
  const even = (count: number): RangePreset => ({
    label: `${count} partes iguais`,
    cuts: Array.from({ length: count - 1 }, (_, index) =>
      Number(
        (domain.min + ((domain.max - domain.min) * (index + 1)) / count).toFixed(domain.decimals)
      )
    )
  })
  const cuts = DEVIATION_CUTS[scoreType]
  return [
    ...(cuts
      ? [
          { label: '5 faixas por desvio padrão', cuts },
          { label: '3 faixas por desvio padrão', cuts: [cuts[1], cuts[2]] }
        ]
      : []),
    even(5),
    even(7)
  ]
}

export function buildPreset(
  preset: RangePreset,
  scoreType: ScoreType,
  inverted: boolean
): PresetRange[] {
  const domain = SCORE_TYPE_DOMAINS[scoreType]
  if (!isBounded(domain)) return []
  const limits = [domain.min, ...preset.cuts, domain.max]
  const count = limits.length - 1
  // Três faixas são abaixo, dentro e acima: não os extremos da escala.
  const levels: ClassificationLevel[] =
    count === 3 ? (inverted ? [4, 3, 2] : [2, 3, 4]) : suggestLevels(count, inverted)
  return levels.map((level, index) => ({
    // Com mais faixas que níveis, o nome repetido seria enganoso.
    classificationName: count <= CLASSIFICATION_LEVELS.length ? levelLabel(level) : '',
    minValue: limits[index]!,
    maxValue: limits[index + 1]!,
    level
  }))
}
