/**
 * Utilitários compartilhados pelos repositórios.
 */

import { first } from '../db/gateway'
import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { BaremoDatabase } from '../db/gateway'

/** `SELECT count(*)` com filtro — o padrão por trás dos modais de impacto (§6.3). */
export async function countWhere(
  handle: BaremoDatabase,
  table: PgTable,
  condition?: SQL
): Promise<number> {
  const query = handle.db.select({ total: sql<number>`count(*)::int` }).from(table)
  const row = condition ? await first(query.where(condition)) : await first(query)
  return row?.total ?? 0
}

/**
 * Neutraliza os curingas do LIKE.
 *
 * Sem isso, buscar por um nome que contenha `_` casaria com qualquer caractere
 * naquela posição — e o usuário veria resultados que não pediu.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

export function nowIso(): string {
  return new Date().toISOString()
}

/** Comparação tolerante a espaço e caixa, usada nas confirmações por digitação. */
export function normalizeForComparison(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR')
}

export interface ImpactCount {
  entity: string
  count: number
}

/**
 * Contagem de vínculos do modal de confirmação (§6.3).
 *
 * Deliberadamente mutável: o valor atravessa a API, e o schema Zod do contrato
 * descreve arrays comuns. Marcar `readonly` aqui só criaria um cast em cada
 * handler.
 */
export interface Impact {
  label: string
  counts: ImpactCount[]
}

/** `map` assíncrono, um item por vez: a transação tem uma conexão só. */
export async function inOrder<T, R>(
  items: readonly T[],
  operation: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = []
  for (const [index, item] of items.entries()) results.push(await operation(item, index))
  return results
}
