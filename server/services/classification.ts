/**
 * Resolução e gravação da classificação (spec §4.6, §4.8, ADR-004).
 *
 * O ponto central deste módulo é o snapshot: quando um resultado é gravado, a
 * classificação e a cor viram COLUNA no resultado, e não uma referência viva à
 * faixa. Editar depois a tabela de faixas de um instrumento não pode
 * reclassificar retroativamente uma avaliação que já saiu em laudo — é
 * documento com validade técnica.
 *
 * `rangeId` e `rangeVersion` ficam guardados só para rastreabilidade: permitem
 * responder "que faixa gerou esta classificação?" sem que a resposta mude o
 * dado.
 */

import { and, eq, inArray } from 'drizzle-orm'
import type { BaremoDatabase } from '../db/gateway'
import { classificationRanges, colors, instruments } from '../db/schema'
import { resolveRange } from '@shared/domain/ranges'
import type { RangeLike } from '@shared/domain/ranges'
import { indexRangeOwnerNodes, resolveRangeOwners } from '@shared/domain/inheritance'
import { rangeOwnerOf } from '../repositories/classification-ranges'
import { SCORE_TYPES, SCORE_TYPE_DOMAINS } from '@shared/domain/score-types'
import type { ScoreType } from '@shared/domain/score-types'
import { toClassificationLevel } from '@shared/domain/levels'
import type { ClassificationLevel } from '@shared/domain/levels'

export interface ResolvedRange extends RangeLike {
  readonly colorName: string
}

/**
 * Faixas de um par instrumento + tipo de escore, com a cor e a HERANÇA já
 * resolvidas (§4.6).
 *
 * Resolver o dono aqui, e não em cada chamador, é o que faz a herança valer em
 * toda a cadeia de uma vez: gravação de resultado, reprocessamento, panorama,
 * laudo e importação por IA entram todos por estas duas funções.
 */
export async function loadRanges(
  handle: BaremoDatabase,
  instrumentId: string,
  scoreType: ScoreType
): Promise<ResolvedRange[]> {
  const ownerId = await rangeOwnerOf(handle, instrumentId)

  return (
    await handle.db
      .select({
        id: classificationRanges.id,
        classificationName: classificationRanges.classificationName,
        minValue: classificationRanges.minValue,
        maxValue: classificationRanges.maxValue,
        version: classificationRanges.version,
        level: classificationRanges.level,
        inverted: classificationRanges.inverted,
        colorHex: colors.hex,
        colorName: colors.name
      })
      .from(classificationRanges)
      .innerJoin(colors, eq(colors.id, classificationRanges.colorId))
      .where(
        and(
          eq(classificationRanges.instrumentId, ownerId),
          eq(classificationRanges.scoreType, scoreType)
        )
      )
      .orderBy(classificationRanges.minValue)
  ).map((row) => ({ ...row, level: toClassificationLevel(row.level) }))
}

/**
 * Carrega as faixas de vários instrumentos de uma vez — usado no reprocessamento.
 *
 * O mapa sai chaveado pelo instrumento PEDIDO, e não pelo dono: quem chama
 * pergunta "quais faixas valem para este subteste?" e não precisa saber que a
 * resposta veio do pai.
 */
export async function loadRangesForInstruments(
  handle: BaremoDatabase,
  instrumentIds: readonly string[]
): Promise<Map<string, ResolvedRange[]>> {
  const byKey = new Map<string, ResolvedRange[]>()
  if (instrumentIds.length === 0) return byKey

  const owners = resolveRangeOwners(
    indexRangeOwnerNodes(
      await handle.db
        .select({
          id: instruments.id,
          parentId: instruments.parentId,
          inheritsRanges: instruments.inheritsRanges
        })
        .from(instruments)
    ),
    instrumentIds
  )

  const rows = await handle.db
    .select({
      instrumentId: classificationRanges.instrumentId,
      scoreType: classificationRanges.scoreType,
      id: classificationRanges.id,
      classificationName: classificationRanges.classificationName,
      minValue: classificationRanges.minValue,
      maxValue: classificationRanges.maxValue,
      version: classificationRanges.version,
      level: classificationRanges.level,
      inverted: classificationRanges.inverted,
      colorHex: colors.hex,
      colorName: colors.name
    })
    .from(classificationRanges)
    .innerJoin(colors, eq(colors.id, classificationRanges.colorId))
    .where(inArray(classificationRanges.instrumentId, [...new Set(owners.values())]))

  // Primeiro por dono; depois espalhado para cada instrumento que resolve nele —
  // vários subtestes costumam compartilhar o mesmo conjunto do pai.
  const byOwner = new Map<string, ResolvedRange[]>()
  for (const row of rows) {
    const key = rangeKey(row.instrumentId, row.scoreType as ScoreType)
    const bucket = byOwner.get(key)
    const value: ResolvedRange = {
      id: row.id,
      classificationName: row.classificationName,
      minValue: row.minValue,
      maxValue: row.maxValue,
      version: row.version,
      level: toClassificationLevel(row.level),
      inverted: row.inverted,
      colorHex: row.colorHex,
      colorName: row.colorName
    }
    if (bucket) bucket.push(value)
    else byOwner.set(key, [value])
  }

  for (const [instrumentId, ownerId] of owners) {
    for (const scoreType of SCORE_TYPES) {
      const owned = byOwner.get(rangeKey(ownerId, scoreType))
      if (owned !== undefined) byKey.set(rangeKey(instrumentId, scoreType), owned)
    }
  }

  return byKey
}

export function rangeKey(instrumentId: string, scoreType: ScoreType): string {
  return `${instrumentId}::${scoreType}`
}

/** O snapshot que vai para as colunas do resultado. */
export interface ClassificationSnapshot {
  readonly classificationName: string | null
  readonly colorHex: string | null
  readonly rangeId: string | null
  readonly rangeVersion: number | null
  /**
   * Nível da faixa no momento da gravação (§4.6). Congela junto com o nome e a
   * cor: dar nível a uma faixa depois não recolore avaliação já emitida.
   */
  readonly classificationLevel: ClassificationLevel | null
}

export const EMPTY_SNAPSHOT: ClassificationSnapshot = {
  classificationName: null,
  colorHex: null,
  rangeId: null,
  rangeVersion: null,
  classificationLevel: null
}

/**
 * Calcula o snapshot para um valor.
 *
 * Devolve o snapshot vazio quando não há valor, quando o tipo de escore não
 * classifica (escore bruto, §4.5) ou quando nenhuma faixa cobre o valor. Este
 * último caso não é erro: significa que o cadastro de faixas está incompleto, e
 * o resultado fica gravado sem classificação em vez de bloquear a digitação.
 */
export function classify(
  value: number | null,
  scoreType: ScoreType,
  ranges: readonly ResolvedRange[]
): ClassificationSnapshot {
  if (value === null) return EMPTY_SNAPSHOT
  if (!SCORE_TYPE_DOMAINS[scoreType].autoClassify) return EMPTY_SNAPSHOT

  const match = resolveRange(value, ranges, scoreType)
  if (match === null) return EMPTY_SNAPSHOT

  return {
    classificationName: match.classificationName,
    colorHex: match.colorHex,
    rangeId: match.id,
    rangeVersion: match.version,
    classificationLevel: match.level
  }
}

/** Atalho que carrega as faixas e classifica em uma chamada. */
export async function classifyWithLookup(
  handle: BaremoDatabase,
  instrumentId: string,
  scoreType: ScoreType,
  value: number | null
): Promise<ClassificationSnapshot> {
  if (value === null || !SCORE_TYPE_DOMAINS[scoreType].autoClassify) return EMPTY_SNAPSHOT
  return classify(value, scoreType, await loadRanges(handle, instrumentId, scoreType))
}
