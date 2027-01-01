/**
 * Dados semeados na criação da conta.
 *
 * Semeamos a paleta da §5 e uma árvore inicial de funções cognitivas — ambas
 * inteiramente editáveis. NÃO semeamos instrumentos nem faixas normativas: as
 * tabelas de normas são material protegido dos manuais dos testes, e cada
 * profissional trabalha com a edição e a normatização que possui.
 *
 * Quem precisa levar o próprio catálogo de uma instalação para outra usa
 * exportar/importar catálogo (`services/catalog/`), que é transferência
 * escolhida caso a caso — e não distribuição embutida no instalador.
 */

import { run, first } from './gateway'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { BaremoDatabase } from './gateway'
import { countWhere } from '../repositories/helpers'
import { aiConfig, cognitiveFunctions, colors, professionalProfile, SINGLETON_ID } from './schema'

interface SeedColor {
  readonly name: string
  readonly hex: string
}

/** §5 — a sugestão de uso é orientação, não vínculo: o usuário associa livremente. */
const SEED_COLORS: readonly SeedColor[] = [
  { name: 'Azul escuro', hex: '#1A365D' },
  { name: 'Azul claro', hex: '#2B6CB0' },
  { name: 'Verde escuro', hex: '#2F855A' },
  { name: 'Verde claro', hex: '#48BB78' },
  { name: 'Amarelo claro', hex: '#ECC94B' },
  { name: 'Laranja', hex: '#DD6B20' },
  { name: 'Vermelho', hex: '#C53030' }
]

interface SeedFunction {
  readonly name: string
  readonly children?: readonly SeedFunction[]
}

const SEED_FUNCTIONS: readonly SeedFunction[] = [
  {
    name: 'Atenção',
    children: [
      { name: 'Atenção sustentada' },
      { name: 'Atenção seletiva' },
      { name: 'Atenção alternada' },
      { name: 'Atenção dividida' }
    ]
  },
  {
    name: 'Memória',
    children: [
      { name: 'Memória de trabalho' },
      { name: 'Memória episódica verbal' },
      { name: 'Memória episódica visual' },
      { name: 'Memória semântica' },
      { name: 'Memória prospectiva' }
    ]
  },
  {
    name: 'Funções executivas',
    children: [
      { name: 'Flexibilidade cognitiva' },
      { name: 'Controle inibitório' },
      { name: 'Planejamento' },
      { name: 'Fluência' },
      { name: 'Tomada de decisão' }
    ]
  },
  {
    name: 'Linguagem',
    children: [
      { name: 'Nomeação' },
      { name: 'Compreensão verbal' },
      { name: 'Repetição' },
      { name: 'Leitura e escrita' }
    ]
  },
  {
    name: 'Habilidades visuoespaciais',
    children: [{ name: 'Percepção visual' }, { name: 'Construção visuoespacial' }]
  },
  { name: 'Velocidade de processamento' },
  { name: 'Praxias' },
  { name: 'Cognição social' },
  { name: 'Inteligência geral' }
]

/**
 * Idempotente: só preenche o que estiver vazio. Um usuário
 * que apagou todas as cores de propósito não as vê voltar — a checagem é por
 * tabela vazia, não por linha faltando.
 */
export async function seedIfEmpty(handle: BaremoDatabase): Promise<void> {
  const { db } = handle

  await run(db.insert(professionalProfile).values({ id: SINGLETON_ID }).onConflictDoNothing())
  await run(db.insert(aiConfig).values({ id: SINGLETON_ID }).onConflictDoNothing())

  if ((await countWhere(handle, colors)) === 0) {
    await run(
      db.insert(colors).values(
        SEED_COLORS.map((color, index) => ({
          id: randomUUID(),
          name: color.name,
          hex: color.hex,
          order: index,
          isSeed: true
        }))
      )
    )
  }

  if ((await countWhere(handle, cognitiveFunctions)) === 0) {
    const rows: (typeof cognitiveFunctions.$inferInsert)[] = []

    const walk = (nodes: readonly SeedFunction[], parentId: string | null): void => {
      nodes.forEach((node, index) => {
        const id = randomUUID()
        rows.push({ id, parentId, name: node.name, description: null, order: index })
        if (node.children) walk(node.children, id)
      })
    }

    walk(SEED_FUNCTIONS, null)
    await run(db.insert(cognitiveFunctions).values(rows))
  }
}

/** Restaura a paleta da §5 sem apagar cores personalizadas do usuário. */
export async function restoreSeedColors(handle: BaremoDatabase): Promise<number> {
  const { db } = handle
  let restored = 0

  const existing = await db.select({ hex: colors.hex }).from(colors)
  const present = new Set(existing.map((row) => row.hex.toUpperCase()))
  const maxOrder = await first(
    db.select({ value: sql<number>`coalesce(max("order"), -1)` }).from(colors)
  )

  let nextOrder = (maxOrder?.value ?? -1) + 1

  for (const color of SEED_COLORS) {
    if (present.has(color.hex.toUpperCase())) continue
    await run(
      db.insert(colors).values({
        id: randomUUID(),
        name: color.name,
        hex: color.hex,
        order: nextOrder++,
        isSeed: true
      })
    )
    restored++
  }

  return restored
}
