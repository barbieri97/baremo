/**
 * Ciclo do assistente com um modelo de mentira:
 *  - início e fim da mesma ferramenta carregam o mesmo `callId`, gravado no banco;
 *  - escrita recusada fica como `rejected` e não grava nada;
 *  - skills, catálogo, base de referências, refazer, interromper e erros.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { openTestDatabase } from '../helpers/db'
import type { TestDatabase } from '../helpers/db'
import { FakeEmbedder } from '../fixtures/fake-embedder'
import {
  aiMessages,
  aiSessions,
  aiSkills,
  aiToolCalls,
  cognitiveFunctions,
  instruments,
  patients
} from '../../server/db/schema'
import { first } from '../../server/db/gateway'
import type { ModelReply, ModelRequest } from '../../server/ai/gateway'
import { isCatalogTool } from '../../server/ai/tools'
import {
  AgentOrchestrator,
  DEFAULT_SESSION_TITLE,
  parseSkillCommand
} from '../../server/ai/orchestrator'
import type { OrchestratorDependencies } from '../../server/ai/orchestrator'
import { setEnv } from '../../server/env'
import { saveAiKey, updateAiConfig } from '../../server/repositories/ai-config'
import { listSkills, saveSkill, setSkillEnabled } from '../../server/repositories/ai-skills'
import { listKnowledgeDocuments } from '../../server/repositories/knowledge'
import { applyCatalogWrite, previewCatalogWrite } from '../../server/services/ai-catalog-write'
import { applySkillCreation, previewSkillCreation } from '../../server/services/ai-skill-write'
import { KnowledgeIndexer } from '../../server/services/knowledge/ingest'
import type { AiStreamEvent } from '../../shared/contracts/entities-ai'

type Writes = OrchestratorDependencies['writes']

const OWNER = 'dona-da-conta'
const noWrites: Writes = {
  prepare: async () => ({ description: '', blockDiff: null }),
  apply: async () => ''
}

let handle: TestDatabase
let directory: string
let sessionId: string
/** Roteiro do modelo e o que ele recebeu em cada chamada. */
const script: (Partial<ModelReply> | Error)[] = []
const requests: ModelRequest[] = []

const callTool = (name: string, args: Record<string, unknown>): Partial<ModelReply> => {
  const id = randomUUID()
  return {
    stop: 'tool_calls',
    toolCalls: [{ id, name, args }],
    messages: [
      {
        role: 'assistant',
        content: [{ type: 'tool-call', toolCallId: id, toolName: name, input: args }]
      }
    ]
  }
}
const say = (text: string): Partial<ModelReply> => ({ text })

interface Setup {
  events?: AiStreamEvent[]
  approve?: boolean
  writes?: Writes
  embedder?: FakeEmbedder
}

function assistant({ events = [], approve = false, writes = noWrites, embedder }: Setup = {}): {
  ask: (text: string, extra?: { regenerate?: boolean }) => Promise<void>
  orchestrator: AgentOrchestrator
} {
  const orchestrator = new AgentOrchestrator({
    db: (operation) => operation(handle),
    writes,
    embedder: embedder ?? new FakeEmbedder(),
    describeModel: async () => null,
    generate: async (request) => {
      requests.push({ ...request, messages: structuredClone(request.messages) })
      const next = script.shift()
      if (next === undefined) throw new Error('O roteiro do modelo acabou.')
      if (next instanceof Error) throw next
      if (next.text) request.onText(next.text)
      return {
        text: '',
        toolCalls: [],
        stop: 'end',
        inputTokens: 3,
        outputTokens: 2,
        messages: [],
        ...next
      }
    }
  })
  return {
    orchestrator,
    ask: (text, extra = {}) =>
      orchestrator.send(OWNER, { sessionId, text, requestId: randomUUID(), ...extra }, (event) => {
        events.push(event)
        // A pessoa responde assim que o diálogo aparece.
        if (event.kind === 'confirmation_required') {
          queueMicrotask(() => orchestrator.confirm(OWNER, event.confirmationId, approve, null))
        }
      })
  }
}

const lastMessage = (request: ModelRequest): string => JSON.stringify(request.messages.at(-1))
const toolCallRow = () => first(handle.db.select().from(aiToolCalls))

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'baremo-assistente-'))
  setEnv({
    databaseUrl: '',
    dataDir: directory,
    secret: 'segredo-de-teste-com-mais-de-32-caracteres',
    gatewayBaseUrl: undefined,
    gatewayModelsUrl: '',
    transcriptionMode: 'simulada'
  })
  handle = await openTestDatabase()
  await updateAiConfig(handle, { enabled: true, model: 'falso/modelo' })
  await saveAiKey(handle, 'chave-de-teste')

  const patientId = randomUUID()
  await handle.db.insert(patients).values({
    id: patientId,
    fullName: 'Ana Alves',
    birthDate: '1990-01-01',
    sex: 'unspecified',
    handedness: 'right'
  })
  sessionId = randomUUID()
  await handle.db
    .insert(aiSessions)
    .values({ id: sessionId, patientId, title: DEFAULT_SESSION_TITLE, model: '' })
})

beforeEach(async () => {
  script.length = 0
  requests.length = 0
  await handle.db.delete(aiSkills)
  await handle.db.delete(aiToolCalls)
  await handle.db.delete(aiMessages)
})

afterAll(async () => {
  await handle.close()
  setEnv(null)
  rmSync(directory, { recursive: true, force: true })
})

describe('ferramentas', () => {
  it('pareia início e fim por callId e prende a chamada à pergunta do turno', async () => {
    const events: AiStreamEvent[] = []
    script.push(callTool('listar_avaliacoes', {}), say('Nenhuma avaliação.'))
    await assistant({ events }).ask('Quais avaliações?')

    const start = events.find((event) => event.kind === 'tool_start')
    const callId = start?.kind === 'tool_start' ? start.callId : ''
    expect(callId).not.toBe('')
    expect(events.find((event) => event.kind === 'tool_end')).toMatchObject({
      callId,
      ok: true,
      rejected: false
    })
    expect(events.at(-1)).toMatchObject({ kind: 'done', inputTokens: 6, outputTokens: 4 })

    const question = await first(
      handle.db.select().from(aiMessages).where(eq(aiMessages.role, 'user'))
    )
    expect(await toolCallRow()).toMatchObject({
      id: callId,
      messageId: question?.id,
      toolName: 'listar_avaliacoes',
      status: 'executed'
    })
  })

  it('devolve o resultado envelopado, depois do turno do modelo', async () => {
    script.push(callTool('listar_avaliacoes', {}), say('Nenhuma.'))
    await assistant().ask('Quais avaliações?')

    const [model, result] = requests[1]!.messages.slice(-2)
    expect(model?.role).toBe('assistant')
    expect(result?.role).toBe('tool')
    expect(JSON.stringify(result)).toContain('<dados_do_prontuario tool=\\"listar_avaliacoes\\">')
  })

  it('escrita recusada fica como rejected e não grava', async () => {
    const events: AiStreamEvent[] = []
    const apply = vi.fn(async () => 'gravado')
    script.push(
      callTool('registrar_resultados', { avaliacaoId: randomUUID(), resultados: [] }),
      say('Entendido.')
    )
    await assistant({
      events,
      writes: {
        prepare: async () => ({ description: 'Registrar.', blockDiff: null, resultPreview: [] }),
        apply
      }
    }).ask('Importe o PDF.')

    expect(events.find((event) => event.kind === 'tool_end')).toMatchObject({ rejected: true })
    expect(apply).not.toHaveBeenCalled()
    expect((await toolCallRow())?.status).toBe('rejected')
  })

  it('outra conta não confirma nem interrompe o pedido de quem perguntou', async () => {
    const apply = vi.fn(async () => 'gravado')
    script.push(callTool('registrar_resultados', { resultados: [] }), say('Ok.'))
    const { orchestrator } = assistant({
      writes: { prepare: noWrites.prepare, apply }
    })
    const answers: boolean[] = []
    await orchestrator.send(OWNER, { sessionId, text: 'x', requestId: 'alvo' }, (event) => {
      if (event.kind !== 'confirmation_required') return
      queueMicrotask(() => {
        orchestrator.cancel('outra', 'alvo')
        answers.push(orchestrator.confirm('outra', event.confirmationId, true, null))
        answers.push(orchestrator.confirm(OWNER, event.confirmationId, false, null))
      })
    })
    expect(answers).toEqual([false, true])
    expect(apply).not.toHaveBeenCalled()
  })
})

describe('conversa', () => {
  it('a primeira pergunta vira título, e a resposta fica gravada', async () => {
    await handle.db.update(aiSessions).set({ title: DEFAULT_SESSION_TITLE })
    script.push(say('Tudo certo.'))
    await assistant().ask('Resuma a avaliação de março')

    expect((await first(handle.db.select().from(aiSessions)))?.title).toBe(
      'Resuma a avaliação de março'
    )
    const stored = await handle.db.select().from(aiMessages)
    expect(stored.map((row) => row.text)).toContain('Tudo certo.')
  })

  it('refazer troca a resposta sem repetir a pergunta', async () => {
    script.push(say('Primeira.'), say('Segunda.'))
    const { ask } = assistant()
    await ask('Pergunta')
    await ask('', { regenerate: true })

    const stored = await handle.db.select().from(aiMessages).orderBy(aiMessages.createdAt)
    expect(stored.map((row) => row.text)).toEqual(['Pergunta', 'Segunda.'])
    expect(requests[1]!.messages).toHaveLength(1)
  })

  it('sem chave cadastrada, avisa e não chama o modelo', async () => {
    await saveAiKey(handle, null)
    const events: AiStreamEvent[] = []
    await assistant({ events }).ask('Oi')
    await saveAiKey(handle, 'chave-de-teste')

    expect(events).toMatchObject([{ kind: 'error', code: 'invalid_key' }])
    expect(requests).toHaveLength(0)
  })

  it('filtro de segurança e falhas viram avisos com código', async () => {
    for (const [step, code] of [
      [{ stop: 'safety' } as const, 'safety_blocked'],
      [{ stop: 'truncated' } as const, 'truncated'],
      [new TypeError('fetch failed'), 'offline'],
      [Object.assign(new Error('x'), { name: 'AbortError' }), 'cancelled'],
      [new Error('estranho'), 'unknown']
    ] as const) {
      const events: AiStreamEvent[] = []
      script.push(step)
      await assistant({ events }).ask('Oi')
      expect(events.find((event) => event.kind === 'error')).toMatchObject({ code })
    }
  })
})

const skillWrites: Writes = {
  prepare: async (_patientId, _toolName, args) => {
    const preview = await previewSkillCreation(handle, args)
    return { description: preview.description, blockDiff: null, skillPreview: preview.skill }
  },
  apply: (_patientId, _toolName, args) => applySkillCreation(handle, args)
}
const devolutiva = {
  name: 'devolutiva',
  description: 'Redigir devolutiva.',
  content: 'Use o formato X.'
}

describe('skills', () => {
  it('lista só as ativas na instrução, sem o conteúdo', async () => {
    await saveSkill(handle, { ...devolutiva, content: 'SEGREDO' }, 'user')
    const off = await saveSkill(handle, { ...devolutiva, name: 'desligada' }, 'user')
    await setSkillEnabled(handle, off.id, false)
    script.push(say('Ok.'))
    await assistant().ask('Oi')

    expect(requests[0]!.system).toContain('- devolutiva: Redigir devolutiva.')
    expect(requests[0]!.system).not.toContain('desligada')
    expect(requests[0]!.system).not.toContain('SEGREDO')
  })

  it('omite a seção quando não há nenhuma ativa', async () => {
    script.push(say('Ok.'))
    await assistant().ask('Oi')
    expect(requests[0]!.system).not.toContain('## Skills')
  })

  it('ler_skill devolve o conteúdo no envelope próprio', async () => {
    await saveSkill(handle, devolutiva, 'user')
    script.push(callTool('ler_skill', { nome: 'devolutiva' }), say('Feito.'))
    await assistant().ask('Devolutiva')

    const sent = lastMessage(requests[1]!)
    expect(sent).toContain('<skill nome=\\"devolutiva\\">')
    expect(sent).toContain('Use o formato X.')
    expect(sent).not.toContain('dados_do_prontuario')
  })

  it('a desativada não é lida', async () => {
    const skill = await saveSkill(handle, { ...devolutiva, content: 'SEGREDO' }, 'user')
    await setSkillEnabled(handle, skill.id, false)
    const events: AiStreamEvent[] = []
    script.push(callTool('ler_skill', { nome: 'devolutiva' }), say('Ok.'))
    await assistant({ events }).ask('x')

    expect(events.find((event) => event.kind === 'tool_end')).toMatchObject({ ok: false })
    expect(lastMessage(requests[1]!)).not.toContain('SEGREDO')
  })

  it('/nome injeta o conteúdo no turno e grava a mensagem como foi digitada', async () => {
    await saveSkill(handle, devolutiva, 'user')
    script.push(say('Ok.'))
    await assistant().ask('/devolutiva para a escola')

    expect(requests[0]!.messages.at(-1)).toEqual({
      role: 'user',
      content: '<skill nome="devolutiva">\nUse o formato X.\n</skill>\n\n/devolutiva para a escola'
    })
    const stored = await first(
      handle.db.select().from(aiMessages).where(eq(aiMessages.role, 'user'))
    )
    expect(stored?.text).toBe('/devolutiva para a escola')
  })

  it('reconhece só o formato de comando no início da mensagem', () => {
    expect(parseSkillCommand('/devolutiva-escolar texto')).toBe('devolutiva-escolar')
    expect(parseSkillCommand('texto /devolutiva')).toBeNull()
    expect(parseSkillCommand('/Devolutiva')).toBeNull()
    expect(parseSkillCommand('/devolutiva/x')).toBeNull()
  })

  it('criar_skill só grava depois de aprovada', async () => {
    const args = { nome: 'resumo', descricao: 'Resumir anamnese.', conteudo: 'Roteiro.' }
    script.push(callTool('criar_skill', args), say('Entendido.'))
    await assistant({ writes: skillWrites }).ask('Salve')
    expect(await listSkills(handle)).toHaveLength(0)

    script.push(callTool('criar_skill', args), say('Criada.'))
    await assistant({ writes: skillWrites, approve: true }).ask('Salve')
    expect(await listSkills(handle)).toMatchObject([{ name: 'resumo', origin: 'agent' }])
  })

  it('proposta inválida volta ao modelo como erro, sem abrir diálogo', async () => {
    const events: AiStreamEvent[] = []
    script.push(
      callTool('criar_skill', { nome: 'Nome Inválido', descricao: '', conteudo: 'x' }),
      say('Ok.')
    )
    await assistant({ events, writes: skillWrites, approve: true }).ask('Salve')

    expect(events.some((event) => event.kind === 'confirmation_required')).toBe(false)
    expect(events.find((event) => event.kind === 'tool_end')).toMatchObject({ ok: false })
  })
})

describe('catálogo', () => {
  const functionId = randomUUID()
  const catalogWrites: Writes = {
    prepare: async (_patientId, toolName, args) => {
      if (!isCatalogTool(toolName)) throw new Error(`ferramenta inesperada: ${toolName}`)
      const preview = await previewCatalogWrite(handle, toolName, args)
      return { ...preview, blockDiff: null }
    },
    apply: async (_patientId, toolName, args) => {
      if (!isCatalogTool(toolName)) throw new Error(`ferramenta inesperada: ${toolName}`)
      return await applyCatalogWrite(handle, toolName, args)
    }
  }

  beforeEach(async () => {
    await handle.db.delete(instruments)
    await handle.db.delete(cognitiveFunctions)
    await handle.db
      .insert(cognitiveFunctions)
      .values({ id: functionId, parentId: null, name: 'Memória', description: null, order: 0 })
  })

  it('criar_instrumento não grava nada sem confirmação', async () => {
    const events: AiStreamEvent[] = []
    script.push(
      callTool('criar_instrumento', { nome: 'RAVLT', funcaoCognitivaId: functionId }),
      say('Entendido.')
    )
    await assistant({ events, writes: catalogWrites }).ask('Cadastre o RAVLT')

    expect(events.find((event) => event.kind === 'confirmation_required')).toMatchObject({
      catalogPreview: { action: 'create', entity: 'instrument', label: 'RAVLT' }
    })
    expect(await handle.db.select().from(instruments)).toHaveLength(0)
  })

  it('exclusão aprovada exclui', async () => {
    script.push(
      callTool('excluir_funcao_cognitiva', { funcaoId: functionId, justificativa: 'Duplicada.' }),
      say('Excluída.')
    )
    await assistant({ writes: catalogWrites, approve: true }).ask('Exclua a função Memória')
    expect(await handle.db.select().from(cognitiveFunctions)).toHaveLength(0)
  })

  it('id inventado volta ao modelo como erro', async () => {
    const events: AiStreamEvent[] = []
    script.push(
      callTool('excluir_instrumento', { instrumentoId: 'ravlt', justificativa: 'x' }),
      say('Ok.')
    )
    await assistant({ events, writes: catalogWrites, approve: true }).ask('Exclua o RAVLT')
    expect(events.some((event) => event.kind === 'confirmation_required')).toBe(false)
  })
})

describe('base de referências', () => {
  const indexerWith = (embedder: FakeEmbedder): KnowledgeIndexer =>
    new KnowledgeIndexer(
      (operation) => operation(handle),
      embedder,
      () => join(directory, 'refs')
    )

  async function withDocument(): Promise<FakeEmbedder> {
    const embedder = new FakeEmbedder()
    const path = join(directory, 'Manual_WISC.txt')
    writeFileSync(
      path,
      'O subteste Dígitos é interrompido após dois erros consecutivos no mesmo item.'
    )
    const indexer = indexerWith(embedder)
    await indexer.importFiles([{ path, name: 'Manual_WISC.txt' }])
    await indexer.idle()
    return embedder
  }

  const toolNames = (): string[] => requests[0]!.tools.map((tool) => tool.name)

  afterEach(async () => {
    for (const document of await listKnowledgeDocuments(handle)) {
      await indexerWith(new FakeEmbedder()).remove(document.id)
    }
  })

  it('sem documento pronto, não oferece a busca', async () => {
    script.push(say('Ok.'))
    await assistant().ask('Oi')
    expect(toolNames()).not.toContain('buscar_referencias')
    expect(requests[0]!.system).not.toContain('## Base de referências')
  })

  it('com documento pronto, manda dar preferência à base', async () => {
    const embedder = await withDocument()
    script.push(say('Ok.'))
    await assistant({ embedder }).ask('Oi')
    expect(toolNames()).toContain('buscar_referencias')
    expect(requests[0]!.system).toContain('1 documento(s)')
    expect(requests[0]!.system).toContain('[Título, p. X]')
  })

  it('a busca vetoriza a pergunta e devolve os trechos no envelope próprio', async () => {
    const embedder = await withDocument()
    script.push(
      callTool('buscar_referencias', { consulta: 'quando interromper o subteste Dígitos' }),
      say('Após dois erros consecutivos.')
    )
    await assistant({ embedder }).ask('Quando interrompo Dígitos?')

    const sent = lastMessage(requests[1]!)
    expect(sent).toContain('<referencias_tecnicas>')
    expect(sent).toContain('dois erros consecutivos')
    expect(embedder.calls.at(-1)).toMatchObject({ kind: 'query' })
  })

  it('busca vazia orienta o modelo a dizer que a base não confirmou', async () => {
    const embedder = await withDocument()
    script.push(callTool('buscar_referencias', { consulta: 'zzz' }), say('Não confirmou.'))
    await assistant({ embedder }).ask('Pergunta sem resposta')
    expect(lastMessage(requests[1]!)).toContain('Nenhum trecho relevante')
  })
})
