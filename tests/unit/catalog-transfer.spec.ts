/**
 * Transferência do catálogo entre instalações — exportar e importar.
 *
 * O cenário que estes testes encenam é o real: DOIS bancos independentes, cada
 * um semeado por conta própria. É o detalhe que dá sentido à suíte — a paleta e
 * a árvore de funções cognitivas nascem com UUIDs diferentes em cada instalação,
 * então um catálogo que viajasse por id se ligaria a cores e funções erradas, ou
 * a nenhuma. Um teste com um banco só não veria nada disso.
 *
 * O que está sendo protegido, em uma frase cada:
 *
 *  - reimportar o mesmo arquivo não duplica nem incrementa versão de faixa;
 *  - importar nunca exclui o que já existia no destino;
 *  - a classificação já gravada em um resultado não muda (ADR-004);
 *  - arquivo inválido, circular ou inconsistente é recusado INTEIRO;
 *  - a prévia mostrada ao usuário é o que a aplicação de fato faz.
 */

import { first, run } from '../../server/db/gateway'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import type { BaremoDatabase } from '../../server/db/gateway'
import { seedIfEmpty } from '../../server/db/seed'
import { colors, instruments } from '../../server/db/schema'
import {
  createCognitiveFunction,
  createInstrument,
  listCognitiveFunctions,
  listInstruments,
  updateInstrument
} from '../../server/repositories/trees'
import {
  describeRangeOrigin,
  listRanges,
  listResolvedRanges,
  saveRanges
} from '../../server/repositories/classification-ranges'
import { createPatient } from '../../server/repositories/patients'
import { createAssessment, listResults, saveResult } from '../../server/repositories/assessments'
import { buildCatalogFile } from '../../server/services/catalog/export'
import {
  applyCatalogImport,
  parseCatalogFile,
  planCatalogImport
} from '../../server/services/catalog/import'
import type { CatalogFile } from '../../shared/contracts/catalog'
import { CATALOG_FILE_SCHEMA } from '../../shared/contracts/catalog'
import { ancestorPath } from '../../shared/domain/tree'

let directory: string
/** A instalação onde o catálogo é montado. */
let origin: TestDatabase
/** A instalação que recebe o catálogo — semeada por conta própria. */
let target: TestDatabase

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-catalog-'))
  origin = await freshDatabase('origem.db')
  target = await freshDatabase('destino.db')
})

afterEach(async () => {
  await origin.close()
  await target.close()
  rmSync(directory, { recursive: true, force: true })
})

async function freshDatabase(name: string): Promise<TestDatabase> {
  const handle = await openTestDatabase(name)
  await seedIfEmpty(handle)
  return handle
}

// ─── Apoio ───────────────────────────────────────────────────────────────────

async function colorIdByName(handle: BaremoDatabase, name: string): Promise<string> {
  const row = await first(handle.db.select().from(colors).where(eq(colors.name, name)))
  if (!row) throw new Error(`Cor "${name}" não existe na paleta semeada.`)
  return row.id
}

async function functionIdByName(handle: BaremoDatabase, name: string): Promise<string> {
  const row = (await listCognitiveFunctions(handle)).find((node) => node.name === name)
  if (!row) throw new Error(`Função cognitiva "${name}" não existe na árvore semeada.`)
  return row.id
}

/** Instrumento com faixas de percentil completas, do jeito que a UI grava. */
async function seedInstrumentWithRanges(
  handle: BaremoDatabase,
  options: {
    name: string
    parentId?: string | null
    cognitiveFunctionName?: string | null
  }
): Promise<string> {
  const instrument = await createInstrument(handle, {
    parentId: options.parentId ?? null,
    name: options.name,
    acronym: null,
    cognitiveFunctionId:
      options.cognitiveFunctionName == null
        ? null
        : await functionIdByName(handle, options.cognitiveFunctionName),
    minAgeYears: null,
    maxAgeYears: null,
    reference: null,
    order: 0
  })

  await saveRanges(handle, instrument.id, 'percentile', [
    {
      classificationName: 'Inferior',
      minValue: 0,
      maxValue: 25,
      colorId: await colorIdByName(handle, 'Vermelho'),
      level: null,
      inverted: false
    },
    {
      classificationName: 'Média',
      minValue: 25,
      maxValue: 75,
      colorId: await colorIdByName(handle, 'Amarelo claro'),
      level: null,
      inverted: false
    },
    {
      classificationName: 'Superior',
      minValue: 75,
      maxValue: 100,
      colorId: await colorIdByName(handle, 'Verde escuro'),
      level: null,
      inverted: false
    }
  ])

  return instrument.id
}

/** Exporta da origem e devolve o arquivo já pela via de leitura real (JSON). */
async function exportFile(handle: BaremoDatabase = origin): Promise<CatalogFile> {
  return parseCatalogFile(JSON.stringify(await buildCatalogFile(handle, '0.2.3')))
}

async function functionNameOf(
  handle: BaremoDatabase,
  instrumentId: string
): Promise<string | null> {
  const instrument = (await listInstruments(handle)).find((node) => node.id === instrumentId)
  if (!instrument || instrument.cognitiveFunctionId === null) return null
  const path = ancestorPath(await listCognitiveFunctions(handle), instrument.cognitiveFunctionId)
  return path.at(-1)?.name ?? null
}

// ─── Ida e volta ─────────────────────────────────────────────────────────────

describe('exportar e importar', () => {
  it('reconstrói instrumentos, faixas e vínculos em outra instalação', async () => {
    const id = await seedInstrumentWithRanges(origin, {
      name: 'Teste de Trilhas',
      cognitiveFunctionName: 'Atenção alternada'
    })

    const report = await applyCatalogImport(target, await exportFile())

    expect(report.instruments).toEqual({ created: 1, updated: 0, unchanged: 0 })
    expect(report.rangeSets).toEqual({ created: 1, updated: 0, unchanged: 0 })
    expect(report.warnings).toEqual([])

    // O id viaja: é o que permite que a próxima importação reconheça este mesmo
    // instrumento em vez de criar um segundo.
    const imported = (await listInstruments(target)).find((node) => node.id === id)
    expect(imported?.name).toBe('Teste de Trilhas')

    const ranges = await listRanges(target, id, 'percentile')
    expect(ranges.map((range) => range.classificationName)).toEqual([
      'Inferior',
      'Média',
      'Superior'
    ])
    expect(ranges.map((range) => [range.minValue, range.maxValue])).toEqual([
      [0, 25],
      [25, 75],
      [75, 100]
    ])
  })

  it('religa a função cognitiva pelo NOME, e não pelo id da origem', async () => {
    const id = await seedInstrumentWithRanges(origin, {
      name: 'Stroop',
      cognitiveFunctionName: 'Controle inibitório'
    })

    // A premissa do teste: as duas instalações semearam a mesma árvore com ids
    // diferentes. Se fossem iguais, o teste passaria por acidente.
    expect(functionIdByName(origin, 'Controle inibitório')).not.toBe(
      await functionIdByName(target, 'Controle inibitório')
    )

    await applyCatalogImport(target, await exportFile())

    expect(await functionNameOf(target, id)).toBe('Controle inibitório')
    const imported = (await listInstruments(target)).find((node) => node.id === id)
    expect(imported?.cognitiveFunctionId).toBe(
      await functionIdByName(target, 'Controle inibitório')
    )
  })

  it('preserva a hierarquia mesmo com o filho listado antes do pai no arquivo', async () => {
    const parentId = (
      await createInstrument(origin, {
        parentId: null,
        name: 'WISC-V',
        acronym: 'WISC-V',
        cognitiveFunctionId: null,
        minAgeYears: 6,
        maxAgeYears: 16,
        reference: null,
        order: 0
      })
    ).id
    const childId = await seedInstrumentWithRanges(origin, { name: 'Semelhanças', parentId })

    const file = await exportFile()
    // Filho ANTES do pai, explicitamente. A FK `instruments.parent_id` é real:
    // sem reordenar por profundidade, a inserção do filho estoura.
    file.instruments.sort((a, b) => (a.id === childId ? -1 : b.id === childId ? 1 : 0))
    expect(file.instruments[0]!.id).toBe(childId)

    await applyCatalogImport(target, file)

    const imported = (await listInstruments(target)).find((node) => node.id === childId)
    expect(imported?.parentId).toBe(parentId)
  })

  it('não leva nenhum dado de paciente no arquivo', async () => {
    const patient = await createPatient(origin, {
      fullName: 'Paciente de Teste',
      birthDate: '1990-05-04',
      sex: 'unspecified',
      education: 'Ensino médio',
      handedness: 'right',
      guardian: null,
      contact: 'contato@exemplo.com',
      notes: 'Anotação sigilosa.'
    })
    const instrumentId = await seedInstrumentWithRanges(origin, { name: 'Teste' })
    const assessment = await createAssessment(origin, {
      patientId: patient.id,
      date: '2026-01-10',
      referralReason: null,
      complaint: null,
      notes: null
    })
    await saveResult(origin, null, {
      assessmentId: assessment.id,
      instrumentId,
      scoreType: 'percentile',
      value: 80,
      status: 'applied',
      notes: null,
      override: null
    })

    const serialized = JSON.stringify(await buildCatalogFile(origin, '0.2.3'))

    expect(Object.keys(await buildCatalogFile(origin, '0.2.3'))).toEqual([
      'schema',
      'exportedAt',
      'appVersion',
      'colors',
      'cognitiveFunctions',
      'instruments',
      'ranges'
    ])
    expect(serialized).not.toContain('Paciente de Teste')
    expect(serialized).not.toContain('contato@exemplo.com')
    expect(serialized).not.toContain('Anotação sigilosa')
    expect(serialized).not.toContain(patient.id)
  })
})

// ─── Reimportação ────────────────────────────────────────────────────────────

describe('reimportação do mesmo catálogo', () => {
  it('não duplica nada e não incrementa a versão das faixas', async () => {
    const id = await seedInstrumentWithRanges(origin, { name: 'Teste de Trilhas' })
    const file = await exportFile()

    await applyCatalogImport(target, file)
    const versionAfterFirst = (await listRanges(target, id, 'percentile'))[0]!.version

    const second = await applyCatalogImport(target, file)

    // Nada mudou na origem: nem "atualizado" nem "criado" — inalterado.
    expect(second.instruments).toEqual({ created: 0, updated: 0, unchanged: 1 })
    expect(second.rangeSets).toEqual({ created: 0, updated: 0, unchanged: 1 })
    expect(await listInstruments(target)).toHaveLength(1)

    // A versão é o que liga um resultado ao conjunto com que foi classificado
    // (§4.8). Subir sem mudança nenhuma esvaziaria esse rastro.
    expect((await listRanges(target, id, 'percentile'))[0]!.version).toBe(versionAfterFirst)
  })

  it('leva nível e inversão para um destino que já tinha o conjunto sem eles', async () => {
    // O caso real: o catálogo foi exportado, os níveis foram preenchidos no
    // arquivo e ele volta para a MESMA instalação. Tudo o que define a faixa —
    // nome, limites, cor — continua idêntico ao que está gravado; só nível e
    // inversão mudaram. Se a comparação de "já é igual" ignorar esses dois
    // campos, o conjunto é dado como inalterado e a edição do usuário some sem
    // erro nenhum — que é o pior desfecho possível para uma importação.
    const id = await seedInstrumentWithRanges(origin, { name: 'Escala de Sintomas' })
    await applyCatalogImport(target, await exportFile())

    const file = await exportFile()
    const set = file.ranges.find((entry) => entry.instrumentId === id)!
    const graded = {
      ...file,
      ranges: file.ranges.map((entry) =>
        entry === set
          ? {
              ...entry,
              entries: entry.entries.map((range, index) => ({
                ...range,
                level: ([3, 2, 1] as const)[index]!,
                inverted: true
              }))
            }
          : entry
      )
    }

    const report = await applyCatalogImport(target, graded)
    expect(report.rangeSets).toEqual({ created: 0, updated: 1, unchanged: 0 })

    const ranges = await listRanges(target, id, 'percentile')
    expect(ranges.map((range) => range.level)).toEqual([3, 2, 1])
    expect(ranges.every((range) => range.inverted)).toBe(true)
  })

  it('dá o conjunto por inalterado quando nível e inversão também são iguais', async () => {
    // A contrapartida do teste acima: incluir os dois campos na comparação não
    // pode fazer toda reimportação parecer uma mudança. A versão da faixa é o
    // rastro do snapshot (§4.8) e não pode subir à toa.
    const id = await seedInstrumentWithRanges(origin, { name: 'Escala de Sintomas' })
    await saveRanges(
      origin,
      id,
      'percentile',
      (await listRanges(origin, id, 'percentile')).map((range, index) => ({
        classificationName: range.classificationName,
        minValue: range.minValue,
        maxValue: range.maxValue,
        colorId: range.colorId,
        level: ([1, 3, 5] as const)[index]!,
        inverted: false
      }))
    )

    const file = await exportFile()
    await applyCatalogImport(target, file)
    const versionAfterFirst = (await listRanges(target, id, 'percentile'))[0]!.version

    const second = await applyCatalogImport(target, file)
    expect(second.rangeSets).toEqual({ created: 0, updated: 0, unchanged: 1 })
    expect((await listRanges(target, id, 'percentile'))[0]!.version).toBe(versionAfterFirst)
  })

  it('atualiza só o que mudou na origem, e deixa o resto quieto', async () => {
    const id = await seedInstrumentWithRanges(origin, { name: 'Teste de Trilhas' })
    await seedInstrumentWithRanges(origin, { name: 'Teste que não vai mudar' })
    await applyCatalogImport(target, await exportFile())
    const versionBefore = (await listRanges(target, id, 'percentile'))[0]!.version

    await run(
      origin.db
        .update(instruments)
        .set({ name: 'Teste de Trilhas (TMT)', acronym: 'TMT' })
        .where(eq(instruments.id, id))
    )
    await saveRanges(origin, id, 'percentile', [
      {
        classificationName: 'Abaixo da média',
        minValue: 0,
        maxValue: 50,
        colorId: await colorIdByName(origin, 'Vermelho'),
        level: null,
        inverted: false
      },
      {
        classificationName: 'Acima da média',
        minValue: 50,
        maxValue: 100,
        colorId: await colorIdByName(origin, 'Verde escuro'),
        level: null,
        inverted: false
      }
    ])

    const report = await applyCatalogImport(target, await exportFile())

    // O segundo instrumento e as faixas dele não foram tocados nem contados.
    expect(report.instruments).toEqual({ created: 0, updated: 1, unchanged: 1 })
    expect(report.rangeSets).toEqual({ created: 0, updated: 1, unchanged: 1 })

    const imported = (await listInstruments(target)).find((node) => node.id === id)
    expect(imported?.name).toBe('Teste de Trilhas (TMT)')
    expect(imported?.acronym).toBe('TMT')

    const ranges = await listRanges(target, id, 'percentile')
    expect(ranges).toHaveLength(2)
    expect(ranges[0]!.version).toBeGreaterThan(versionBefore)
  })

  it('não exclui o que já existia no destino e não está no arquivo', async () => {
    await seedInstrumentWithRanges(origin, { name: 'Teste da origem' })
    const localId = await seedInstrumentWithRanges(target, { name: 'Teste só do destino' })

    await applyCatalogImport(target, await exportFile())

    const survivor = (await listInstruments(target)).find((node) => node.id === localId)
    expect(survivor?.name).toBe('Teste só do destino')
    expect(await listRanges(target, localId, 'percentile')).toHaveLength(3)
  })
})

// ─── ADR-004 ─────────────────────────────────────────────────────────────────

describe('snapshot de classificação (ADR-004)', () => {
  it('não reclassifica resultado já lançado quando a importação troca as faixas', async () => {
    const id = await seedInstrumentWithRanges(origin, { name: 'Teste de Trilhas' })
    await applyCatalogImport(target, await exportFile())

    const patient = await createPatient(target, {
      fullName: 'Paciente',
      birthDate: '1990-01-01',
      sex: 'unspecified',
      education: null,
      handedness: 'right',
      guardian: null,
      contact: null,
      notes: null
    })
    const assessment = await createAssessment(target, {
      patientId: patient.id,
      date: '2026-01-10',
      referralReason: null,
      complaint: null,
      notes: null
    })
    await saveResult(target, null, {
      assessmentId: assessment.id,
      instrumentId: id,
      scoreType: 'percentile',
      value: 80,
      status: 'applied',
      notes: null,
      override: null
    })

    expect((await listResults(target, assessment.id))[0]!.classificationName).toBe('Superior')

    // A origem renomeia a faixa em que o valor 80 cai e reexporta.
    await saveRanges(origin, id, 'percentile', [
      {
        classificationName: 'Inferior',
        minValue: 0,
        maxValue: 25,
        colorId: await colorIdByName(origin, 'Vermelho'),
        level: null,
        inverted: false
      },
      {
        classificationName: 'Média',
        minValue: 25,
        maxValue: 75,
        colorId: await colorIdByName(origin, 'Amarelo claro'),
        level: null,
        inverted: false
      },
      {
        classificationName: 'Muito acima da média',
        minValue: 75,
        maxValue: 100,
        colorId: await colorIdByName(origin, 'Verde escuro'),
        level: null,
        inverted: false
      }
    ])

    await applyCatalogImport(target, await exportFile())

    // O laudo já emitido continua dizendo o que dizia. Reclassificar exige a
    // ação explícita de reprocessar.
    expect((await listResults(target, assessment.id))[0]!.classificationName).toBe('Superior')
    expect((await listRanges(target, id, 'percentile')).map((r) => r.classificationName)).toContain(
      'Muito acima da média'
    )
  })
})

// ─── Cores ───────────────────────────────────────────────────────────────────

describe('paleta', () => {
  it('reaproveita a cor do destino quando o hex já existe, sem criar duplicata', async () => {
    await seedInstrumentWithRanges(origin, { name: 'Teste' })
    const paletteBefore = (await target.db.select().from(colors)).length

    const report = await applyCatalogImport(target, await exportFile())

    expect(report.colors).toEqual({ created: 0, matched: 3 })
    expect(await target.db.select().from(colors)).toHaveLength(paletteBefore)
  })

  it('cria no destino a cor personalizada que só existe na origem', async () => {
    const customId = randomUUID()
    await run(
      origin.db.insert(colors).values({
        id: customId,
        name: 'Roxo do consultório',
        hex: '#6B46C1',
        order: 99,
        isSeed: false
      })
    )

    const instrumentId = (
      await createInstrument(origin, {
        parentId: null,
        name: 'Teste',
        acronym: null,
        cognitiveFunctionId: null,
        minAgeYears: null,
        maxAgeYears: null,
        reference: null,
        order: 0
      })
    ).id
    await saveRanges(origin, instrumentId, 'percentile', [
      {
        classificationName: 'Tudo',
        minValue: 0,
        maxValue: 100,
        colorId: customId,
        level: null,
        inverted: false
      }
    ])

    const report = await applyCatalogImport(target, await exportFile())

    expect(report.colors).toEqual({ created: 1, matched: 0 })
    const created = await first(target.db.select().from(colors).where(eq(colors.id, customId)))
    expect(created?.hex).toBe('#6B46C1')
    expect(created?.isSeed).toBe(false)

    // Segunda importação: a cor já está lá e é reconhecida pelo hex.
    expect((await applyCatalogImport(target, await exportFile())).colors).toEqual({
      created: 0,
      matched: 1
    })
  })
})

// ─── Avisos ──────────────────────────────────────────────────────────────────

describe('avisos', () => {
  it('importa sem vínculo e avisa quando a função cognitiva não existe no destino', async () => {
    const customFunction = await createCognitiveFunction(origin, {
      parentId: null,
      name: 'Função que só existe na origem',
      description: null,
      order: 50
    })
    const id = (
      await createInstrument(origin, {
        parentId: null,
        name: 'Teste',
        acronym: null,
        cognitiveFunctionId: customFunction.id,
        minAgeYears: null,
        maxAgeYears: null,
        reference: null,
        order: 0
      })
    ).id

    // Arquivo do desktop: não declara as funções, então nada é criado por conta própria.
    const { cognitiveFunctions: _declared, ...legacy } = await exportFile()
    const report = await applyCatalogImport(target, legacy)

    expect(report.instruments.created).toBe(1)
    expect(report.functions.created).toBe(0)
    expect(report.warnings).toHaveLength(1)
    expect(report.warnings[0]!.code).toBe('unknown_cognitive_function')
    expect(report.warnings[0]!.message).toContain('Função que só existe na origem')

    const imported = (await listInstruments(target)).find((node) => node.id === id)
    expect(imported?.cognitiveFunctionId).toBeNull()
  })

  it('avisa quando o destino já tem um instrumento de mesmo nome no mesmo nível', async () => {
    await seedInstrumentWithRanges(origin, { name: 'Stroop' })
    await seedInstrumentWithRanges(target, { name: 'Stroop' })

    const report = await applyCatalogImport(target, await exportFile())

    expect(report.warnings.map((warning) => warning.code)).toEqual(['duplicate_name'])
    // Os dois convivem: mesclar por nome sobrescreveria as faixas de quem já
    // tinha o instrumento cadastrado com outra normatização.
    expect((await listInstruments(target)).filter((node) => node.name === 'Stroop')).toHaveLength(2)
  })
})

// ─── Recusa ──────────────────────────────────────────────────────────────────

describe('arquivo inválido', () => {
  it('recusa o que não é JSON', async () => {
    expect(() => parseCatalogFile('isto não é json')).toThrowError(/não é um JSON válido/)
  })

  it('recusa arquivo de outro formato ou de versão incompatível', async () => {
    expect(() =>
      parseCatalogFile(JSON.stringify({ schema: 'baremo/catalog@2', instruments: [] }))
    ).toThrowError(/não é um catálogo do Baremo válido/)

    // O JSON de prontuário é o vizinho mais provável de ser escolhido por engano.
    expect(() =>
      parseCatalogFile(JSON.stringify({ schema: 'baremo/medical-record@1', patient: {} }))
    ).toThrowError(/não é um catálogo do Baremo válido/)
  })

  it('recusa hierarquia circular', async () => {
    const a = randomUUID()
    const b = randomUUID()
    const file = baseFile({
      instruments: [
        instrumentEntry({ id: a, parentId: b, name: 'A' }),
        instrumentEntry({ id: b, parentId: a, name: 'B' })
      ]
    })

    await expect((async () => await applyCatalogImport(target, file))()).rejects.toThrowError(
      /circular/
    )
    expect(await listInstruments(target)).toHaveLength(0)
  })

  it('recusa conjunto de faixas com sobreposição, sem gravar nada', async () => {
    const id = randomUUID()
    const colorId = await colorIdByName(target, 'Vermelho')
    const file = baseFile({
      colors: [{ id: colorId, name: 'Vermelho', hex: '#C53030' }],
      instruments: [instrumentEntry({ id, parentId: null, name: 'Instrumento novo' })],
      ranges: [
        {
          instrumentId: id,
          scoreType: 'percentile',
          entries: [
            { classificationName: 'Baixo', minValue: 0, maxValue: 60, colorId },
            { classificationName: 'Alto', minValue: 40, maxValue: 100, colorId }
          ]
        }
      ]
    })

    await expect((async () => await applyCatalogImport(target, file))()).rejects.toThrowError(
      /inconsistente/
    )
    // Tudo ou nada: o instrumento da mesma importação não pode ter ficado.
    expect(await listInstruments(target)).toHaveLength(0)
  })

  it('recusa faixa que aponta para cor ausente do próprio arquivo', async () => {
    const id = randomUUID()
    const file = baseFile({
      colors: [],
      instruments: [instrumentEntry({ id, parentId: null, name: 'Instrumento' })],
      ranges: [
        {
          instrumentId: id,
          scoreType: 'percentile',
          entries: [
            { classificationName: 'Tudo', minValue: 0, maxValue: 100, colorId: randomUUID() }
          ]
        }
      ]
    })

    await expect((async () => await applyCatalogImport(target, file))()).rejects.toThrowError(
      /cor que não está/
    )
    expect(await listInstruments(target)).toHaveLength(0)
  })

  /**
   * As outras recusas acontecem antes de qualquer escrita, então passariam mesmo
   * sem transação. Esta não: o id repetido só estoura na SEGUNDA inserção, com a
   * primeira já gravada. É o teste que de fato exercita o rollback.
   */
  it('desfaz o que já havia gravado quando a falha acontece no meio da aplicação', async () => {
    const repeated = randomUUID()
    const file = baseFile({
      instruments: [
        instrumentEntry({ id: repeated, parentId: null, name: 'Primeiro' }),
        instrumentEntry({ id: randomUUID(), parentId: null, name: 'Do meio' }),
        instrumentEntry({ id: repeated, parentId: null, name: 'Id repetido' })
      ]
    })

    await expect((async () => await applyCatalogImport(target, file))()).rejects.toThrowError()
    expect(await listInstruments(target)).toHaveLength(0)
  })

  it('recusa faixas de instrumento que não está no arquivo', async () => {
    const file = baseFile({
      colors: [{ id: await colorIdByName(target, 'Vermelho'), name: 'Vermelho', hex: '#C53030' }],
      instruments: [],
      ranges: [
        {
          instrumentId: randomUUID(),
          scoreType: 'percentile',
          entries: [
            {
              classificationName: 'Tudo',
              minValue: 0,
              maxValue: 100,
              colorId: await colorIdByName(target, 'Vermelho'),
              level: null,
              inverted: false
            }
          ]
        }
      ]
    })

    await expect((async () => await applyCatalogImport(target, file))()).rejects.toThrowError(
      /instrumento que não está/
    )
  })
})

// ─── Prévia ──────────────────────────────────────────────────────────────────

describe('prévia', () => {
  it('anuncia exatamente o que a aplicação faz', async () => {
    await seedInstrumentWithRanges(origin, {
      name: 'Teste com função ausente',
      cognitiveFunctionName: null
    })
    await seedInstrumentWithRanges(origin, {
      name: 'Teste com função',
      cognitiveFunctionName: 'Planejamento'
    })
    const file = await exportFile()

    const plan = await planCatalogImport(target, file)
    const applied = await applyCatalogImport(target, file)

    expect(plan).toEqual(applied)
    expect(plan.instruments).toEqual({ created: 2, updated: 0, unchanged: 0 })
    expect(plan.rangeSets).toEqual({ created: 2, updated: 0, unchanged: 0 })
  })

  it('não escreve nada ao calcular a prévia', async () => {
    await seedInstrumentWithRanges(origin, { name: 'Teste' })

    await planCatalogImport(target, await exportFile())

    expect(await listInstruments(target)).toHaveLength(0)
  })
})

// ─── Fábricas de arquivo cru ─────────────────────────────────────────────────

function baseFile(overrides: Partial<CatalogFile>): CatalogFile {
  return {
    schema: CATALOG_FILE_SCHEMA,
    exportedAt: new Date().toISOString(),
    appVersion: '0.2.3',
    colors: [],
    instruments: [],
    ranges: [],
    ...overrides
  }
}

function instrumentEntry(options: {
  id: string
  parentId: string | null
  name: string
}): CatalogFile['instruments'][number] {
  return {
    id: options.id,
    parentId: options.parentId,
    name: options.name,
    acronym: null,
    cognitiveFunctionPath: null,
    minAgeYears: null,
    maxAgeYears: null,
    reference: null,
    order: 0
  }
}

// ─── Herança (§4.6) ──────────────────────────────────────────────────────────

/**
 * O catálogo carrega a FORMA da herança, não as faixas resolvidas.
 *
 * Exportar o conjunto que cada subteste enxerga produziria um arquivo em que
 * todo mundo é dono — a importação reconstruiria a redundância que a herança
 * existe para remover.
 */
describe('herança de faixas', () => {
  it('o subteste que herda viaja sem conjunto e continua herdando no destino', async () => {
    const rootId = await seedInstrumentWithRanges(origin, { name: 'Teste' })
    const childId = (
      await createInstrument(origin, {
        parentId: rootId,
        name: 'Subteste',
        acronym: null,
        cognitiveFunctionId: null,
        minAgeYears: null,
        maxAgeYears: null,
        reference: null,
        order: 0
      })
    ).id

    const file = await exportFile()
    expect(file.ranges.map((set) => set.instrumentId)).toEqual([rootId])
    expect(file.instruments.find((node) => node.id === childId)!.inheritsRanges).toBe(true)

    await applyCatalogImport(target, file)

    expect(await listRanges(target, childId, 'percentile')).toHaveLength(0)
    expect((await listResolvedRanges(target, childId, 'percentile')).ranges).toHaveLength(3)
    expect((await describeRangeOrigin(target, childId)).ownerId).toBe(rootId)
  })

  it('o subteste personalizado viaja com o conjunto dele e continua próprio', async () => {
    const rootId = await seedInstrumentWithRanges(origin, { name: 'Teste' })
    const childId = await seedInstrumentWithRanges(origin, { name: 'Subteste', parentId: rootId })
    await saveRanges(origin, childId, 'percentile', [
      {
        classificationName: 'Tudo junto',
        minValue: 0,
        maxValue: 100,
        colorId: await colorIdByName(origin, 'Verde escuro'),
        level: 3,
        inverted: false
      }
    ])

    await applyCatalogImport(target, await exportFile())

    expect((await describeRangeOrigin(target, childId)).inherited).toBe(false)
    expect(await listRanges(target, childId, 'percentile')).toHaveLength(1)
  })

  /**
   * Compatibilidade: arquivos gravados antes desta versão não têm o campo, e
   * neles cada subteste repetia as faixas do pai. Assumir "herda" apagaria as
   * personalizações; deduzir pela presença do conjunto preserva o arquivo como
   * ele foi gravado.
   */
  it('um arquivo sem o campo deduz a herança pela presença do conjunto', async () => {
    const rootId = await seedInstrumentWithRanges(origin, { name: 'Teste' })
    const ownerId = await seedInstrumentWithRanges(origin, { name: 'Com faixas', parentId: rootId })
    const heirId = (
      await createInstrument(origin, {
        parentId: rootId,
        name: 'Sem faixas',
        acronym: null,
        cognitiveFunctionId: null,
        minAgeYears: null,
        maxAgeYears: null,
        reference: null,
        order: 1
      })
    ).id

    const legacy = parseCatalogFile(
      JSON.stringify({
        ...(await buildCatalogFile(origin, '0.4.0')),
        instruments: (await buildCatalogFile(origin, '0.4.0')).instruments.map((node) => {
          const { inheritsRanges: _dropped, ...rest } = node
          return rest
        })
      })
    )
    expect(legacy.instruments.every((node) => node.inheritsRanges === undefined)).toBe(true)

    await applyCatalogImport(target, legacy)

    expect((await describeRangeOrigin(target, ownerId)).inherited).toBe(false)
    expect((await describeRangeOrigin(target, heirId)).inherited).toBe(true)
    expect((await describeRangeOrigin(target, heirId)).ownerId).toBe(rootId)
  })
})

describe('funções secundárias', () => {
  async function seedFdt(): Promise<string> {
    const id = await seedInstrumentWithRanges(origin, {
      name: 'FDT',
      cognitiveFunctionName: 'Controle inibitório'
    })
    const current = (await listInstruments(origin)).find((node) => node.id === id)!
    await updateInstrument(origin, id, {
      ...current,
      secondaryFunctionIds: [
        await functionIdByName(origin, 'Planejamento'),
        await functionIdByName(origin, 'Atenção alternada')
      ]
    })
    return id
  }

  async function secondaryNamesOf(handle: BaremoDatabase, instrumentId: string): Promise<string[]> {
    const instrument = (await listInstruments(handle)).find((node) => node.id === instrumentId)!
    const functions = await listCognitiveFunctions(handle)
    return instrument.secondaryFunctionIds.map(
      (id) => functions.find((node) => node.id === id)!.name
    )
  }

  it('viajam por nome, na ordem, e a reimportação não acusa mudança', async () => {
    const id = await seedFdt()
    const file = await exportFile()
    expect(file.instruments[0]?.secondaryFunctionPaths).toHaveLength(2)

    await applyCatalogImport(target, file)
    expect(await secondaryNamesOf(target, id)).toEqual(['Planejamento', 'Atenção alternada'])

    expect((await planCatalogImport(target, file)).instruments.unchanged).toBe(1)
  })

  it('arquivo antigo, sem o campo, continua válido e não mexe nas secundárias gravadas', async () => {
    const id = await seedFdt()
    await applyCatalogImport(target, await exportFile())

    const legacy = parseCatalogFile(
      JSON.stringify({
        ...(await buildCatalogFile(origin, '0.18.1')),
        instruments: (await buildCatalogFile(origin, '0.18.1')).instruments.map((node) => {
          const { secondaryFunctionPaths: _dropped, ...rest } = node
          return rest
        })
      })
    )
    expect(legacy.instruments[0]?.secondaryFunctionPaths).toBeUndefined()

    await applyCatalogImport(target, legacy)
    expect(await secondaryNamesOf(target, id)).toEqual(['Planejamento', 'Atenção alternada'])
  })

  it('caminho que não existe no destino vira aviso e é pulado', async () => {
    const id = await seedFdt()
    const file = await exportFile()
    const tampered: CatalogFile = {
      ...file,
      instruments: file.instruments.map((node) => ({
        ...node,
        secondaryFunctionPaths: [['Função que não existe'], ...(node.secondaryFunctionPaths ?? [])]
      }))
    }

    const plan = await applyCatalogImport(target, tampered)
    expect(plan.warnings.some((warning) => warning.code === 'unknown_cognitive_function')).toBe(
      true
    )
    expect(await secondaryNamesOf(target, id)).toEqual(['Planejamento', 'Atenção alternada'])
  })
})
