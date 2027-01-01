/**
 * BLOQUEANTE: uma conta nunca alcança dados de outra, nem o admin.
 *
 * Chama TODAS as operações do contrato como outra conta e como admin, com ids
 * válidos da vítima. `inputs` é tipado por `ChannelName`: criar uma operação sem
 * incluí-la aqui não compila nem passa.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { openConnection } from '../helpers/db'
import { asUser, setConnection, systemDb, withUser } from '../../server/db'
import { rows, run } from '../../server/db/gateway'
import type { Connection } from '../../server/db/gateway'
import { USER_TABLES } from '../../server/db/migrations'
import * as tables from '../../server/db/schema'
import { setEnv } from '../../server/env'
import { registerAllHandlers } from '../../server/handlers'
import { assertOwnership, attachmentFile, attachUpload } from '../../server/handlers/attachments'
import { register } from '../../server/services/accounts'
import { generateReport } from '../../server/services/report-pdf'
import { exportMedicalRecord } from '../../server/services/export/medical-record'
import { assertAllChannelsRegistered, invoke } from '../../server/rpc'
import type { Caller } from '../../server/rpc'
import { CHANNEL_NAMES } from '../../shared/contracts'
import type { ChannelInput, ChannelName } from '../../shared/contracts'

vi.mock('../../server/ai/models', async (original) => ({
  ...(await original<object>()),
  listModels: async () => [],
  findModel: async () => null
}))

/** Marca presente em todo texto da vítima. */
const SECRET = 'SIGILO-DA-VITIMA'
const MISSING = randomUUID()

let connection: Connection
let directory: string
let victim: Caller
let stranger: Caller
let admin: Caller
let inputs: { [C in ChannelName]: ChannelInput<C> }
let ids: Record<
  | 'patient'
  | 'assessment'
  | 'result'
  | 'document'
  | 'version'
  | 'template'
  | 'attachment'
  | 'function'
  | 'instrument'
  | 'color'
  | 'session'
  | 'message'
  | 'skill'
  | 'knowledge'
  | 'transcription',
  string
>

const callerOf = (row: typeof tables.users.$inferSelect): Caller => ({
  id: row.id,
  name: row.name,
  role: row.role as Caller['role'],
  mustChangePassword: false
})

/** Tudo o que a vítima tem, para provar que nada mudou. */
async function snapshot(): Promise<string> {
  return await withUser(victim.id, async (handle) => {
    const dump: unknown[] = []
    for (const table of USER_TABLES) {
      const found = await rows<{ row: string }>(
        handle,
        sql`select t::text as row from ${sql.identifier(table)} t`
      )
      dump.push([table, found.map((item) => item.row).sort()])
    }
    return JSON.stringify(dump)
  })
}

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  directory = mkdtempSync(join(tmpdir(), 'baremo-contas-'))
  setEnv({
    databaseUrl: '',
    dataDir: directory,
    secret: 'segredo-de-teste-com-mais-de-32-caracteres',
    gatewayBaseUrl: 'http://127.0.0.1:9/v4/ai',
    gatewayModelsUrl: 'http://127.0.0.1:9/v1/models',
    transcriptionMode: 'simulada'
  })
  connection = await openConnection()
  setConnection(connection)
  registerAllHandlers()
  assertAllChannelsRegistered()

  const account = (name: string) =>
    register({ name, email: `${name}@teste.local`, password: 'senha-de-teste' })
  admin = callerOf(await account('admin'))
  victim = callerOf(await account('vitima'))
  stranger = callerOf(await account('estranha'))

  const id = (): string => randomUUID()
  ids = {
    patient: id(),
    assessment: id(),
    result: id(),
    document: id(),
    version: id(),
    template: id(),
    attachment: id(),
    function: id(),
    instrument: id(),
    color: id(),
    session: id(),
    message: id(),
    skill: id(),
    knowledge: id(),
    transcription: id()
  }
  const now = new Date().toISOString()
  const doc = JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: SECRET }] }]
  })

  await withUser(victim.id, async (handle) => {
    const { db } = handle
    await run(
      db.insert(tables.colors).values({ id: ids.color, name: SECRET, hex: '#123456', order: 90 })
    )
    await run(
      db.insert(tables.patients).values({
        id: ids.patient,
        fullName: SECRET,
        birthDate: '1990-01-01',
        sex: 'unspecified',
        handedness: 'right'
      })
    )
    await run(
      db.insert(tables.cognitiveFunctions).values({ id: ids.function, name: SECRET, order: 90 })
    )
    await run(db.insert(tables.instruments).values({ id: ids.instrument, name: SECRET, order: 90 }))
    await run(
      db.insert(tables.classificationRanges).values({
        id: id(),
        instrumentId: ids.instrument,
        scoreType: 'percentile',
        classificationName: SECRET,
        minValue: 0,
        maxValue: 100,
        colorId: ids.color,
        version: 1
      })
    )
    await run(
      db.insert(tables.assessments).values({
        id: ids.assessment,
        patientId: ids.patient,
        date: '2026-01-01',
        notes: SECRET
      })
    )
    await run(
      db.insert(tables.assessmentResults).values({
        id: ids.result,
        assessmentId: ids.assessment,
        instrumentId: ids.instrument,
        scoreType: 'percentile',
        value: 30,
        status: 'applied'
      })
    )
    await run(
      db.insert(tables.documents).values({
        id: ids.document,
        patientId: ids.patient,
        assessmentId: ids.assessment,
        type: 'other',
        title: SECRET,
        contentJson: doc,
        status: 'draft',
        origin: 'human'
      })
    )
    await run(
      db.insert(tables.documentVersions).values({
        id: ids.version,
        documentId: ids.document,
        reason: 'autosave',
        contentJson: doc
      })
    )
    await run(
      db.insert(tables.documentTemplates).values({
        id: ids.template,
        type: 'other',
        name: SECRET,
        contentJson: doc
      })
    )
    await run(
      db.insert(tables.attachments).values({
        id: ids.attachment,
        patientId: ids.patient,
        originalName: SECRET,
        sha256: 'a'.repeat(64),
        extension: 'txt',
        detectedMime: 'text/plain',
        sizeBytes: 10
      })
    )
    await run(
      db.insert(tables.aiSessions).values({
        id: ids.session,
        patientId: ids.patient,
        title: SECRET,
        model: ''
      })
    )
    await run(
      db.insert(tables.aiMessages).values({
        id: ids.message,
        sessionId: ids.session,
        role: 'model',
        text: SECRET
      })
    )
    await run(
      db.insert(tables.aiToolCalls).values({
        id: id(),
        sessionId: ids.session,
        toolName: 'listar_avaliacoes',
        argumentsJson: '{}',
        status: 'executed',
        createdAt: now
      })
    )
    await run(
      db.insert(tables.aiSkills).values({
        id: ids.skill,
        name: 'sigilo',
        description: SECRET,
        content: SECRET,
        origin: 'user'
      })
    )
    await run(
      db.insert(tables.knowledgeDocuments).values({
        id: ids.knowledge,
        title: SECRET,
        originalName: SECRET,
        sha256: 'b'.repeat(64),
        extension: 'txt',
        mime: 'text/plain',
        sizeBytes: 10
      })
    )
    await run(
      db.insert(tables.transcriptions).values({
        id: ids.transcription,
        patientId: ids.patient,
        title: SECRET,
        originalName: SECRET,
        status: 'ready',
        segmentsJson: JSON.stringify([{ speaker: '1', start: 0, end: 1, text: SECRET }])
      })
    )
  })

  const patient = {
    fullName: 'Invasor',
    birthDate: '1990-01-01',
    sex: 'unspecified',
    education: null,
    handedness: 'right',
    guardian: null,
    contact: null,
    notes: null
  } as const
  const instrument = {
    parentId: null,
    name: 'Invasor',
    acronym: null,
    cognitiveFunctionId: ids.function,
    minAgeYears: null,
    maxAgeYears: null,
    reference: null,
    order: 0
  }
  const cognitive = { parentId: ids.function, name: 'Invasora', description: null, order: 0 }
  const result = {
    assessmentId: ids.assessment,
    instrumentId: ids.instrument,
    scoreType: 'percentile',
    value: 1,
    status: 'applied',
    notes: null,
    override: null
  } as const
  const assessment = {
    patientId: ids.patient,
    date: '2026-02-02',
    referralReason: null,
    complaint: null,
    notes: null
  }
  const draft = {
    fileName: 'x',
    source: 'arquivo',
    notes: [],
    catalog: {
      schema: 'baremo/catalog@1',
      exportedAt: now,
      appVersion: '1',
      colors: [],
      instruments: [],
      ranges: []
    }
  } as const

  inputs = {
    'config:getAppState': undefined,
    'config:getProfile': undefined,
    'config:saveProfile': {
      name: 'x',
      crp: '',
      specialty: '',
      phone: '',
      email: '',
      address: '',
      logoDataUrl: null
    } as never,
    'config:listColors': undefined,
    'config:saveColor': { id: ids.color, name: 'x', hex: '#000000' },
    'config:deleteColor': { id: ids.color },
    'config:reorderColors': { orderedIds: [ids.color] },
    'patients:list': { query: '', includeArchived: true },
    'patients:get': { id: ids.patient },
    'patients:create': { input: patient },
    'patients:update': { id: ids.patient, input: patient },
    'patients:setArchived': { id: ids.patient, archived: true },
    'patients:impact': { id: ids.patient },
    'patients:delete': { id: ids.patient, confirmationName: SECRET },
    'cognitiveFunctions:list': undefined,
    'cognitiveFunctions:create': { input: cognitive },
    'cognitiveFunctions:update': { id: ids.function, input: { ...cognitive, parentId: null } },
    'cognitiveFunctions:move': { id: ids.function, parentId: null, order: 0 },
    'cognitiveFunctions:impact': { id: ids.function },
    'cognitiveFunctions:delete': { id: ids.function },
    'instruments:list': undefined,
    'instruments:create': { input: instrument },
    'instruments:update': { id: ids.instrument, input: instrument },
    'instruments:move': { id: ids.instrument, parentId: null, order: 0 },
    'instruments:impact': { id: ids.instrument },
    'instruments:delete': { id: ids.instrument },
    'instruments:duplicate': { id: ids.instrument },
    'instruments:createFull': {
      input: { ...instrument, parentId: ids.instrument },
      subtests: [],
      scoreType: null,
      ranges: []
    },
    'classifications:list': { instrumentId: ids.instrument, scoreType: 'percentile' },
    'classifications:listConfigured': { instrumentId: ids.instrument },
    'classifications:listForInstruments': { instrumentIds: [ids.instrument] },
    'classifications:detach': { instrumentId: ids.instrument },
    'classifications:reattach': { instrumentId: ids.instrument },
    'classifications:validate': { scoreType: 'percentile', ranges: [] },
    'classifications:save': { instrumentId: ids.instrument, scoreType: 'percentile', ranges: [] },
    'catalog:reviewDraft': { draft: draft as never },
    'catalog:applyDraft': { draft: draft as never },
    'templates:list': undefined,
    'templates:open': { id: MISSING },
    'admin:listUsers': undefined,
    'admin:setStatus': { id: victim.id, status: 'active' },
    'admin:setRole': { id: victim.id, role: 'user' },
    'admin:resetPassword': { id: victim.id },
    'admin:deleteUser': { id: victim.id, confirmationEmail: 'errado@teste.local' },
    'admin:getSettings': undefined,
    'admin:saveSettings': { registrationOpen: true },
    'admin:listLog': undefined,
    'admin:publishTemplate': {
      id: null,
      name: 'Modelo',
      description: '',
      instrumentIds: [ids.instrument]
    },
    'admin:deleteTemplate': { id: MISSING },
    'transcriptions:list': { patientId: ids.patient },
    'transcriptions:get': { id: ids.transcription },
    'transcriptions:update': {
      id: ids.transcription,
      title: 'x',
      segments: [],
      speakers: {}
    },
    'transcriptions:retry': { id: ids.transcription },
    'transcriptions:delete': { id: ids.transcription },
    'transcriptions:createDocument': { id: ids.transcription },
    'desktop:apply': { token: MISSING },
    'assessments:listByPatient': { patientId: ids.patient },
    'assessments:get': { id: ids.assessment },
    'assessments:create': { input: assessment },
    'assessments:update': { id: ids.assessment, input: assessment },
    'assessments:setArchived': { id: ids.assessment, archived: true },
    'assessments:impact': { id: ids.assessment },
    'assessments:delete': { id: ids.assessment },
    'results:listByAssessment': { assessmentId: ids.assessment },
    'results:save': { id: ids.result, input: result },
    'results:saveMany': { assessmentId: ids.assessment, items: [{ id: null, input: result }] },
    'results:delete': { id: ids.result },
    'results:overview': { assessmentId: ids.assessment },
    'results:reprocess': { assessmentId: ids.assessment },
    'results:reprocessPreview': { assessmentId: ids.assessment },
    'attachments:list': { patientId: ids.patient },
    'attachments:update': { id: ids.attachment, description: 'x', tags: [], assessmentId: null },
    'attachments:setArchived': { id: ids.attachment, archived: true },
    'attachments:delete': { id: ids.attachment },
    'attachments:quota': undefined,
    'documents:list': { patientId: ids.patient },
    'documents:get': { id: ids.document },
    'documents:create': {
      patientId: ids.patient,
      assessmentId: null,
      type: 'other',
      title: 'x',
      templateId: ids.template
    },
    'documents:saveContent': {
      id: ids.document,
      contentJson: { type: 'doc', content: [] } as never
    },
    'documents:updateMeta': { id: ids.document, title: 'x', type: 'other', assessmentId: null },
    'documents:setStatus': { id: ids.document, status: 'finalized' },
    'documents:markReviewed': { id: ids.document },
    'documents:listVersions': { documentId: ids.document },
    'documents:getVersion': { versionId: ids.version },
    'documents:restoreVersion': { documentId: ids.document, versionId: ids.version },
    'documents:delete': { id: ids.document },
    'documents:listTemplates': undefined,
    'documents:saveTemplate': {
      id: ids.template,
      type: 'other',
      name: 'x',
      contentJson: { type: 'doc', content: [] } as never
    },
    'documents:deleteTemplate': { id: ids.template },
    'documents:resultsBlock': { assessmentId: ids.assessment },
    'documents:profileChart': { assessmentId: ids.assessment },
    'maintenance:scanFiles': undefined,
    'maintenance:cleanupFiles': { deleteOrphanBlobs: true, removeBrokenReferences: true },
    'maintenance:listAudit': {},
    'ai:getConfig': undefined,
    'ai:setEnabled': { enabled: true },
    'ai:listModels': { kind: 'chat' },
    'ai:setModel': { model: 'a/b' },
    'ai:setTranscriptionModel': { model: 'elevenlabs/scribe-v3' },
    'ai:setPseudonymize': { enabled: false, confirmed: true },
    'ai:setBudget': { monthlyTokenBudget: 1 },
    'ai:saveKey': { key: 'chave' },
    'ai:testKey': { key: 'chave' },
    'ai:clearKey': undefined,
    'ai:getConsent': { patientId: ids.patient },
    'ai:grantConsent': { scope: 'patient', patientId: ids.patient },
    'ai:listSessions': { patientId: ids.patient },
    'ai:createSession': { patientId: ids.patient, title: '' },
    'ai:renameSession': { sessionId: ids.session, title: 'x' },
    'ai:setSessionModel': { sessionId: ids.session, model: 'a/b' },
    'ai:messageToDocument': { messageId: ids.message, assessmentId: null },
    'ai:deleteSession': { sessionId: ids.session },
    'ai:listMessages': { sessionId: ids.session },
    'ai:listToolCalls': { sessionId: ids.session },
    'ai:cancel': { requestId: 'x' },
    'ai:confirmToolCall': { confirmationId: 'x', approved: true },
    'ai:listAudit': {},
    'ai:listSkills': undefined,
    'ai:saveSkill': { id: ids.skill, name: 'x', description: 'x', content: 'x' },
    'ai:deleteSkill': { id: ids.skill },
    'ai:setSkillEnabled': { id: ids.skill, enabled: false },
    'knowledge:overview': undefined,
    'knowledge:rename': { id: ids.knowledge, title: 'x' },
    'knowledge:reindex': { id: ids.knowledge },
    'knowledge:delete': { id: ids.knowledge }
  }
})

afterAll(async () => {
  setConnection(null)
  await connection.close()
  setEnv(null)
  rmSync(directory, { recursive: true, force: true })
  vi.restoreAllMocks()
})

it('toda operação do contrato está coberta', () => {
  expect(Object.keys(inputs).sort()).toEqual([...CHANNEL_NAMES].sort())
})

describe.each(['estranha', 'admin'] as const)('como %s, com ids da vítima', (who) => {
  it('nenhuma operação lê nem muda dado da vítima', async () => {
    const caller = who === 'admin' ? admin : stranger
    const before = await snapshot()
    expect(before).toContain(SECRET)

    for (const channel of CHANNEL_NAMES) {
      // Operação que abre uma segunda conexão dentro da própria transação trava aqui.
      const outcome = await Promise.race([
        invoke(channel, inputs[channel], caller),
        new Promise<never>((_, reject) => setTimeout(reject, 5000, new Error(`travou: ${channel}`)))
      ])
      const answer = JSON.stringify(outcome)
      expect.soft(answer, channel).not.toContain(SECRET)
      if (!outcome.ok) {
        // Entrada inválida não prova nada: o teste precisa chegar à operação.
        expect.soft(outcome.error, channel).not.toMatchObject({
          message: 'Dados inválidos para esta operação.'
        })
        expect.soft(outcome.error.code, `${channel}: ${answer}`).not.toBe('internal')
      }
      if (channel.startsWith('admin:') && who !== 'admin') {
        expect.soft(outcome, channel).toMatchObject({ ok: false, error: { code: 'forbidden' } })
      }
    }
    expect(await snapshot()).toBe(before)
  })

  it('as rotas de arquivo, relatório e prontuário também recusam', async () => {
    const caller = who === 'admin' ? admin : stranger
    const upload = join(directory, 'envio.txt')
    writeFileSync(upload, 'texto')
    const target = { patientId: ids.patient, assessmentId: null }

    await asUser(caller.id, async () => {
      await expect(attachmentFile(ids.attachment)).rejects.toThrow()
      await expect(attachUpload({ path: upload, name: 'envio.txt' }, target)).rejects.toThrow()
      await expect(withUser(caller.id, () => assertOwnership(target))).rejects.toThrow()
      await expect(exportMedicalRecord(ids.patient, join(directory, 'x.zip'))).rejects.toThrow()
      for (const kind of ['results', 'comparative', 'document'] as const) {
        await expect(
          generateReport({
            kind,
            assessmentId: ids.assessment,
            comparisonAssessmentId: ids.assessment,
            comparisonAssessmentIds: [],
            documentId: ids.document
          })
        ).rejects.toThrow()
      }
    })
  })
})

describe('garantia no banco', () => {
  it('fora de withUser, nenhuma tabela de conta devolve linha', async () => {
    for (const table of USER_TABLES) {
      const attempt = rows<{ n: number }>(
        { db: systemDb() },
        sql`select count(*)::int as n from ${sql.identifier(table)}`
      )
      const found = await attempt.catch(() => [{ n: 0 }])
      expect(found[0]?.n, table).toBe(0)
    }
  })

  it('gravar com o user_id de outra conta é recusado', async () => {
    await expect(
      withUser(stranger.id, (handle) =>
        handle.db.execute(
          sql`insert into colors (user_id, id, name, hex, "order") values (${victim.id}, ${randomUUID()}, 'x', '#000000', 1)`
        )
      )
    ).rejects.toThrow()
  })

  it('quem precisa trocar a senha não executa operação nenhuma', async () => {
    const outcome = await invoke(
      'patients:list',
      { query: '' },
      { ...victim, mustChangePassword: true }
    )
    expect(outcome).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  })
})
