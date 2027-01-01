/**
 * Perfil profissional, paleta de cores e preferências soltas (spec §4.1, §5).
 */

import { inOrder } from './helpers'
import { transaction, first, run } from '../db/gateway'
import { randomUUID } from 'node:crypto'
import { asc, eq, sql } from 'drizzle-orm'
import type { BaremoDatabase } from '../db/gateway'
import {
  appSettings,
  classificationRanges,
  colors,
  professionalProfile,
  SINGLETON_ID
} from '../db/schema'
import type { Color, ProfessionalProfile } from '@shared/contracts/entities'
import { conflict, notFound } from '../rpc'
import { normalizeHex } from '@shared/domain/color'
import { normalizeLogo } from '../images/logo'

// ─── Perfil ──────────────────────────────────────────────────────────────────

export async function getProfile(handle: BaremoDatabase): Promise<ProfessionalProfile> {
  const row = await first(
    handle.db.select().from(professionalProfile).where(eq(professionalProfile.id, SINGLETON_ID))
  )

  // O seed cria a linha; se ela sumiu, um perfil vazio é melhor que uma tela morta.
  return {
    name: row?.name ?? '',
    crp: row?.crp ?? '',
    specialty: row?.specialty ?? '',
    phone: row?.phone ?? '',
    email: row?.email ?? '',
    address: row?.address ?? '',
    logoDataUrl: row?.logoDataUrl ?? null
  }
}

export async function saveProfile(
  handle: BaremoDatabase,
  input: ProfessionalProfile
): Promise<ProfessionalProfile> {
  // A logo é reduzida à caixa de impressão ANTES de virar linha no banco: o
  // renderer já reduz, mas quem grava é quem tem de garantir. Sem isto, um
  // perfil salvo por outro caminho carregaria megabytes de base64 para dentro
  // de cada PDF gerado.
  const values = { ...input, logoDataUrl: await normalizeLogo(input.logoDataUrl) }

  await run(
    handle.db
      .insert(professionalProfile)
      .values({ id: SINGLETON_ID, ...values })
      .onConflictDoUpdate({
        target: [professionalProfile.userId, professionalProfile.id],
        set: values
      })
  )

  return await getProfile(handle)
}

// ─── Cores ───────────────────────────────────────────────────────────────────

export async function listColors(handle: BaremoDatabase): Promise<Color[]> {
  return await handle.db.select().from(colors).orderBy(asc(colors.order), asc(colors.name))
}

export async function saveColor(
  handle: BaremoDatabase,
  input: { id: string | null; name: string; hex: string }
): Promise<Color> {
  const hex = normalizeHex(input.hex)
  if (hex === null) throw conflict('Cor inválida. Use o formato #RRGGBB.')

  if (input.id === null) {
    const maxOrder = await first(
      handle.db.select({ value: sql<number>`coalesce(max("order"), -1)` }).from(colors)
    )

    const id = randomUUID()
    await run(
      handle.db
        .insert(colors)
        .values({ id, name: input.name, hex, order: (maxOrder?.value ?? -1) + 1, isSeed: false })
    )

    return await requireColor(handle, id)
  }

  const updated = await run(
    handle.db.update(colors).set({ name: input.name, hex }).where(eq(colors.id, input.id))
  )

  if (updated.changes === 0) throw notFound('Cor não encontrada.')
  return await requireColor(handle, input.id)
}

/** Quantas faixas de classificação usam esta cor — alimenta o modal de impacto (§6.3). */
export async function countRangesUsingColor(
  handle: BaremoDatabase,
  colorId: string
): Promise<number> {
  const row = await first(
    handle.db
      .select({ total: sql<number>`count(*)::int` })
      .from(classificationRanges)
      .where(eq(classificationRanges.colorId, colorId))
  )
  return row?.total ?? 0
}

export async function deleteColor(handle: BaremoDatabase, id: string): Promise<void> {
  const inUse = await countRangesUsingColor(handle, id)
  if (inUse > 0) {
    throw conflict(
      `Esta cor está em uso por ${inUse} faixa(s) de classificação. Troque a cor dessas faixas antes de excluí-la.`
    )
  }

  const result = await run(handle.db.delete(colors).where(eq(colors.id, id)))
  if (result.changes === 0) throw notFound('Cor não encontrada.')
}

export async function reorderColors(
  handle: BaremoDatabase,
  orderedIds: readonly string[]
): Promise<void> {
  const apply = transaction(handle, () =>
    inOrder(orderedIds, async (id, index) => {
      await run(handle.db.update(colors).set({ order: index }).where(eq(colors.id, id)))
    })
  )
  await apply()
}

async function requireColor(handle: BaremoDatabase, id: string): Promise<Color> {
  const row = await first(handle.db.select().from(colors).where(eq(colors.id, id)))
  if (!row) throw notFound('Cor não encontrada.')
  return row
}

// ─── Preferências ────────────────────────────────────────────────────────────

export async function getSetting(handle: BaremoDatabase, key: string): Promise<string | null> {
  const row = await first(handle.db.select().from(appSettings).where(eq(appSettings.key, key)))
  return row?.value ?? null
}

export async function setSetting(
  handle: BaremoDatabase,
  key: string,
  value: string
): Promise<void> {
  await run(
    handle.db
      .insert(appSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: [appSettings.userId, appSettings.key], set: { value } })
  )
}
