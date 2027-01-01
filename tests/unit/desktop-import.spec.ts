/** Importação do banco do app desktop, com o esquema real da versão 0.19. */

import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { finished } from 'node:stream/promises'
import { ZipArchive } from 'archiver'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startTestServer } from '../helpers/conta'
import type { TestServer } from '../helpers/conta'
import { asUser, withUser } from '../../server/db'
import { uploadsDir } from '../../server/paths'
import { listAssessmentsByPatient, listResults } from '../../server/repositories/assessments'
import { getProfile, listColors } from '../../server/repositories/config'
import { listPatients } from '../../server/repositories/patients'
import { listCognitiveFunctions, listInstruments } from '../../server/repositories/trees'
import { exists, resolveBlobPath } from '../../server/services/attachments/storage'
import { applyDesktopImport, stageDesktopImport } from '../../server/services/desktop/import'

const SCHEMA = readFileSync(new URL('../fixtures/desktop-schema-6.sql', import.meta.url), 'utf8')
const CONTENT = Buffer.from('conteúdo do anexo')
const SHA = createHash('sha256').update(CONTENT).digest('hex')

let server: TestServer
let ana: string
let bia: string

/** Banco do desktop com uma cor e uma função que a conta nova já tem, por outro id. */
async function desktopDatabase(version = 6): Promise<string> {
  const [color] = await withUser(ana, listColors)
  const fn = (await withUser(ana, listCognitiveFunctions)).find((node) => node.parentId === null)!
  const path = join(server.directory, `${randomUUID()}.db`)
  const db = new DatabaseSync(path)
  db.exec(SCHEMA)
  const add = (table: string, row: Record<string, string | number | null>): void => {
    const names = Object.keys(row)
    db.prepare(
      `INSERT INTO ${table} (${names.map((name) => `"${name}"`).join()}) VALUES (${names.map(() => '?').join()})`
    ).run(...Object.values(row))
  }
  add('professional_profile', { id: 'perfil', name: 'Ana do Desktop', crp: '00/00000' })
  add('colors', { id: 'cor-antiga', name: 'Cor', hex: color!.hex })
  add('cognitive_functions', { id: 'funcao-antiga', name: fn.name })
  // O filho vem antes do pai, como pode acontecer no arquivo.
  add('instruments', { id: 'pai', name: 'Bateria', cognitive_function_id: 'funcao-antiga' })
  add('instruments', { id: 'filho', name: 'Subteste', parent_id: 'pai' })
  add('classification_ranges', {
    id: 'faixa',
    instrument_id: 'pai',
    score_type: 'percentile',
    classification_name: 'Médio',
    min_value: 0,
    max_value: 100,
    color_id: 'cor-antiga',
    level: 3
  })
  add('patients', { id: 'paciente', full_name: 'Paciente Fictício' })
  add('assessments', { id: 'avaliacao', patient_id: 'paciente', date: '2026-03-01' })
  add('assessment_results', {
    id: 'resultado',
    assessment_id: 'avaliacao',
    instrument_id: 'filho',
    score_type: 'percentile',
    value: 42.5,
    classification_name: 'Médio'
  })
  add('attachments', {
    id: 'anexo',
    patient_id: 'paciente',
    original_name: 'laudo.txt',
    sha256: SHA,
    extension: 'txt'
  })
  db.exec(`PRAGMA user_version = ${version}`)
  db.close()
  return path
}

async function zipOf(database: string, blob: Buffer, extra: string[] = []): Promise<string> {
  const path = join(server.directory, `${randomUUID()}.zip`)
  const output = createWriteStream(path)
  const zip = new ZipArchive()
  zip.pipe(output)
  zip.file(database, { name: 'Baremo/baremo.db' })
  zip.append(blob, { name: `Baremo/arquivos/${SHA.slice(0, 2)}/${SHA}.txt` })
  for (const name of extra) zip.append('x', { name })
  await zip.finalize()
  await finished(output)
  return path
}

const importAs = (userId: string, path: string) =>
  asUser(userId, async () => {
    const preview = await stageDesktopImport(userId, { path })
    return { preview, result: await applyDesktopImport(userId, preview.token) }
  })

beforeAll(async () => {
  server = await startTestServer()
  ana = await server.account('ana')
  bia = await server.account('bia')
})
afterAll(() => server.close())

describe('importação do desktop', () => {
  it('traz paciente, resultado, catálogo e anexo, reaproveitando cor e função da conta', async () => {
    const colorsBefore = (await withUser(ana, listColors)).length
    const { preview, result } = await importAs(ana, await zipOf(await desktopDatabase(), CONTENT))
    expect(preview).toMatchObject({ patients: 1, results: 1, attachments: 1, missingFiles: 0 })
    expect(result).toEqual({ patients: 1, files: 1, missingFiles: 0 })

    await withUser(ana, async (handle) => {
      expect((await listColors(handle)).length).toBe(colorsBefore)
      const functions = await listCognitiveFunctions(handle)
      const parent = (await listInstruments(handle)).find((node) => node.id === 'pai')!
      expect(functions.some((node) => node.id === parent.cognitiveFunctionId)).toBe(true)
      expect(parent.cognitiveFunctionId).not.toBe('funcao-antiga')
      const [assessment] = await listAssessmentsByPatient(handle, 'paciente')
      const [row] = await listResults(handle, assessment!.id)
      expect(row).toMatchObject({ value: 42.5, classificationName: 'Médio' })
      expect((await getProfile(handle)).name).toBe('Ana do Desktop')
    })
    expect(await asUser(ana, () => exists(resolveBlobPath(SHA, 'txt')))).toBe(true)
    expect(readdirSync(uploadsDir())).toEqual([])
  })

  it('enviar de novo não duplica, e outra conta importa o mesmo arquivo sem conflito', async () => {
    const database = await desktopDatabase()
    const again = await importAs(ana, await zipOf(database, CONTENT))
    expect(again.preview.alreadyImported).toBe(1)
    expect(again.result.patients).toBe(0)

    const other = await importAs(bia, await zipOf(database, CONTENT))
    expect(other.result.patients).toBe(1)
    expect(
      await withUser(bia, (handle) => listPatients(handle, { query: '', includeArchived: true }))
    ).toHaveLength(1)
  })

  it('só o banco: importa e avisa dos anexos que faltam', async () => {
    const carla = await server.account('carla')
    const { preview, result } = await importAs(carla, await desktopDatabase())
    expect(preview.missingFiles).toBe(1)
    expect(result).toEqual({ patients: 1, files: 0, missingFiles: 1 })
  })

  it('arquivo de anexo trocado não conta como importado', async () => {
    const davi = await server.account('davi')
    const path = await zipOf(await desktopDatabase(), Buffer.from('outro conteúdo'))
    expect((await importAs(davi, path)).result).toMatchObject({ files: 0, missingFiles: 1 })
  })

  it('recusa versão antiga, arquivo qualquer e confirmação de outra conta', async () => {
    await expect(importAs(ana, await desktopDatabase(5))).rejects.toThrow('versão antiga')
    const other = join(server.directory, 'qualquer.db')
    writeFileSync(other, 'não é um banco')
    await expect(importAs(ana, other)).rejects.toThrow('não é um banco do Baremo')

    const escaping = await zipOf(await desktopDatabase(), CONTENT, ['Baremo/../../fora.txt'])
    await expect(importAs(ana, escaping)).rejects.toThrow('nomes inválidos')

    const path = await desktopDatabase()
    const preview = await asUser(ana, () => stageDesktopImport(ana, { path }))
    await expect(asUser(bia, () => applyDesktopImport(bia, preview.token))).rejects.toThrow(
      'expirou'
    )
  })
})
