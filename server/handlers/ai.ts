/** Operações de `ai:*`. A chave nunca volta ao navegador: só `keyHint`. */

import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { getDatabase, inDatabase } from '../db'
import type { BaremoDatabase } from '../db'
import { first, run } from '../db/gateway'
import { conflict, HandlerError, notFound, registerHandler } from '../rpc'
import { aiMessages, aiSessions, aiToolCalls, consents } from '../db/schema'
import {
  getAiConfig,
  resolveAiCredential,
  saveAiKey,
  updateAiConfig
} from '../repositories/ai-config'
import { getAssessment } from '../repositories/assessments'
import { getPatient } from '../repositories/patients'
import { testKey } from '../ai/gateway'
import { DIARIZATION_MODELS, findModel, listModels } from '../ai/models'
import { AgentOrchestrator, contentToTiptap, DEFAULT_SESSION_TITLE } from '../ai/orchestrator'
import type { WritePreview } from '../ai/orchestrator'
import { applyAcceptedChanges, countChanges, diffBlocks } from '@shared/domain/block-diff'
import { listAiAudit, recordAiEvent } from '../ai/audit'
import { createAiDraft, getDocument, saveContent } from '../repositories/documents'
import { nowIso } from '../repositories/helpers'
import { applyResultImport, previewResultImport } from '../services/ai-result-import'
import { applySkillCreation, previewSkillCreation } from '../services/ai-skill-write'
import { applyCatalogWrite, previewCatalogWrite } from '../services/ai-catalog-write'
import { isCatalogTool } from '../ai/tools'
import {
  deleteSkill,
  listSkills,
  saveSkill,
  setSkillEnabled,
  SkillNameTakenError,
  SkillNotFoundError
} from '../repositories/ai-skills'
import { embedder } from './knowledge'
import type { AiSession, AiToolCall } from '@shared/contracts/entities-ai'
import type { DocumentType } from '@shared/labels'
import { DOCUMENT_TYPES } from '@shared/labels'

/**
 * Versão do texto de consentimento. Sobe quando o texto muda: aceite dado sob
 * outra redação não vale para a nova.
 */
export const CONSENT_TEXT_VERSION = '2027-01-gateway-1'

/** Único do processo: confirmar e cancelar chegam em pedidos separados do chat. */
export const orchestrator = new AgentOrchestrator({
  db: inDatabase,
  writes: {
    prepare: (...args) => inDatabase((handle) => prepareWriteTool(handle, ...args)),
    apply: (...args) => inDatabase((handle) => applyWriteTool(handle, ...args))
  },
  embedder
})

export function registerAiHandlers(): void {
  registerHandler('ai:getConfig', () => getAiConfig(getDatabase()))

  registerHandler('ai:setEnabled', async ({ enabled }) => {
    const handle = getDatabase()
    await updateAiConfig(handle, { enabled })
    await recordAiEvent(handle, enabled ? 'IA ativada.' : 'IA desativada.', {
      pseudonymized: (await getAiConfig(handle)).pseudonymize
    })
    return await getAiConfig(handle)
  })

  registerHandler(
    'ai:listModels',
    async ({ kind }) => {
      try {
        return await listModels(kind)
      } catch (error) {
        console.error('[ai] lista de modelos:', error)
        throw new HandlerError('io', 'Não foi possível carregar a lista de modelos. Tente de novo.')
      }
    },
    { transaction: false }
  )

  registerHandler('ai:setModel', async ({ model }) => {
    await updateAiConfig(getDatabase(), { model })
    return await getAiConfig(getDatabase())
  })

  registerHandler('ai:setTranscriptionModel', async ({ model }) => {
    if (!(DIARIZATION_MODELS as readonly string[]).includes(model)) {
      throw conflict('Este modelo não separa falantes. Escolha um da lista.')
    }
    await updateAiConfig(getDatabase(), { transcriptionModel: model })
    return await getAiConfig(getDatabase())
  })

  /**
   * Desligar a pseudonimização exige confirmação explícita e fica registrado em
   * `ai_audit` (§10.3). Ligar de volta não exige nada — voltar ao padrão seguro
   * nunca deve ter atrito.
   */
  registerHandler('ai:setPseudonymize', async ({ enabled, confirmed }) => {
    const handle = getDatabase()

    if (!enabled && !confirmed) {
      throw conflict(
        'Desligar a pseudonimização faz com que nome completo, data de nascimento e contatos do paciente sejam enviados ao provedor de IA. Confirme explicitamente para prosseguir.'
      )
    }

    await updateAiConfig(handle, { pseudonymize: enabled })
    await recordAiEvent(
      handle,
      enabled
        ? 'Pseudonimização reativada.'
        : 'Pseudonimização DESLIGADA por confirmação explícita do usuário.',
      { pseudonymized: enabled }
    )

    return await getAiConfig(getDatabase())
  })

  registerHandler('ai:setBudget', async ({ monthlyTokenBudget }) => {
    await updateAiConfig(getDatabase(), { monthlyTokenBudget })
    return await getAiConfig(getDatabase())
  })

  registerHandler('ai:saveKey', async ({ key }) => {
    const handle = getDatabase()
    await saveAiKey(handle, key)
    // Quem acabou de cadastrar a chave quer usar a IA.
    await updateAiConfig(handle, { enabled: true })
    return await getAiConfig(handle)
  })

  registerHandler('ai:testKey', ({ key }) => testKey(key), { transaction: false })

  registerHandler('ai:clearKey', async () => {
    await saveAiKey(getDatabase(), null)
    return await getAiConfig(getDatabase())
  })

  // ─── Consentimento ───────────────────────────────────────────────────────

  registerHandler('ai:getConsent', async ({ patientId }) => {
    const granted = async (scope: string, patient: string | null): Promise<boolean> => {
      const row = await first(
        getDatabase()
          .db.select()
          .from(consents)
          .where(
            and(
              eq(consents.scope, scope),
              patient === null ? isNull(consents.patientId) : eq(consents.patientId, patient)
            )
          )
      )
      return row?.consentTextVersion === CONSENT_TEXT_VERSION
    }
    return {
      moduleGranted: await granted('module', null),
      patientGranted: patientId !== null && (await granted('patient', patientId)),
      textVersion: CONSENT_TEXT_VERSION
    }
  })

  registerHandler('ai:grantConsent', async ({ scope, patientId }) => {
    if (scope === 'patient' && patientId === null) {
      throw conflict('Consentimento por paciente exige o paciente.')
    }
    const values = { grantedAt: nowIso(), consentTextVersion: CONSENT_TEXT_VERSION }
    await run(
      getDatabase()
        .db.insert(consents)
        .values({
          id: randomUUID(),
          scope,
          patientId: scope === 'module' ? null : patientId,
          ...values
        })
        .onConflictDoUpdate({
          target: [consents.userId, consents.scope, consents.patientId],
          set: values
        })
    )
    return { ok: true as const }
  })

  // ─── Conversas ───────────────────────────────────────────────────────────

  registerHandler('ai:listSessions', async ({ patientId }) =>
    (
      await getDatabase()
        .db.select()
        .from(aiSessions)
        .where(eq(aiSessions.patientId, patientId))
        .orderBy(desc(aiSessions.updatedAt))
    ).map(toSession)
  )

  /**
   * O `patientId` é fixado na criação e nunca muda (§10.1, princípio 3): não
   * existe canal para trocá-lo, e o orquestrador o lê do banco, não do renderer.
   */
  registerHandler('ai:createSession', async ({ patientId, title }) => {
    const handle = getDatabase()
    await getPatient(handle, patientId)

    const config = await getAiConfig(handle)
    const id = randomUUID()
    const timestamp = nowIso()

    await run(
      handle.db.insert(aiSessions).values({
        id,
        patientId,
        title: title || DEFAULT_SESSION_TITLE,
        model: config.model,
        createdAt: timestamp,
        updatedAt: timestamp
      })
    )

    const session = await first(handle.db.select().from(aiSessions).where(eq(aiSessions.id, id)))
    if (!session) throw notFound('Sessão não encontrada após criação.')
    return toSession(session)
  })

  registerHandler('ai:deleteSession', async ({ sessionId }) => {
    const result = await run(
      getDatabase().db.delete(aiSessions).where(eq(aiSessions.id, sessionId))
    )
    if (result.changes === 0) throw notFound('Sessão não encontrada.')
    return { ok: true as const }
  })

  registerHandler('ai:listMessages', async ({ sessionId }) =>
    (
      await getDatabase()
        .db.select()
        .from(aiMessages)
        .where(eq(aiMessages.sessionId, sessionId))
        .orderBy(asc(aiMessages.createdAt))
    ).map((row) => ({ ...row, role: row.role as 'user' | 'model' | 'tool' | 'system' }))
  )

  registerHandler('ai:listToolCalls', async ({ sessionId }) =>
    (
      await getDatabase()
        .db.select()
        .from(aiToolCalls)
        .where(eq(aiToolCalls.sessionId, sessionId))
        .orderBy(asc(aiToolCalls.createdAt))
    ).map((row) => ({ ...row, status: row.status as AiToolCall['status'] }))
  )

  registerHandler('ai:renameSession', ({ sessionId, title }) => updateSession(sessionId, { title }))

  registerHandler('ai:setSessionModel', async ({ sessionId, model }) => {
    return await updateSession(sessionId, { model })
  })

  registerHandler('ai:messageToDocument', async ({ messageId, assessmentId }) => {
    const handle = getDatabase()
    const row = await first(
      handle.db
        .select({ message: aiMessages, session: aiSessions })
        .from(aiMessages)
        .innerJoin(aiSessions, eq(aiSessions.id, aiMessages.sessionId))
        .where(eq(aiMessages.id, messageId))
    )
    if (!row || row.message.role !== 'model') throw notFound('Resposta não encontrada.')
    if (
      assessmentId !== null &&
      (await getAssessment(handle, assessmentId)).patientId !== row.session.patientId
    ) {
      throw notFound('Avaliação não encontrada.')
    }
    return await createAiDraft(handle, {
      patientId: row.session.patientId,
      assessmentId,
      type: 'other',
      title: row.session.title || 'Rascunho do assistente',
      content: contentToTiptap(row.message.text)
    })
  })

  registerHandler('ai:cancel', ({ requestId }, caller) => {
    orchestrator.cancel(caller.id, requestId)
    return { ok: true as const }
  })

  registerHandler('ai:confirmToolCall', ({ confirmationId, approved, acceptedBlocks }, caller) => {
    if (!orchestrator.confirm(caller.id, confirmationId, approved, acceptedBlocks)) {
      throw notFound('Esta confirmação não está mais pendente.')
    }
    return { ok: true as const }
  })

  registerHandler('ai:listAudit', async ({ limit }) => await listAiAudit(getDatabase(), limit))

  // ─── Skills ──────────────────────────────────────────────────────────────

  registerHandler('ai:listSkills', async () => await listSkills(getDatabase()))

  registerHandler('ai:saveSkill', (input) =>
    withSkillErrors(async () => await saveSkill(getDatabase(), input, 'user'))
  )

  registerHandler('ai:deleteSkill', ({ id }) =>
    withSkillErrors(async () => {
      await deleteSkill(getDatabase(), id)
      return { ok: true as const }
    })
  )

  registerHandler('ai:setSkillEnabled', ({ id, enabled }) =>
    withSkillErrors(async () => await setSkillEnabled(getDatabase(), id, enabled))
  )
}

async function updateSession(
  id: string,
  values: Partial<Pick<AiSession, 'title' | 'model'>>
): Promise<AiSession> {
  const handle = getDatabase()
  await run(handle.db.update(aiSessions).set(values).where(eq(aiSessions.id, id)))
  const row = await first(handle.db.select().from(aiSessions).where(eq(aiSessions.id, id)))
  if (!row) throw notFound('Conversa não encontrada.')
  return toSession(row)
}

/** Traduz os erros do repositório de skills para os códigos da fronteira. */
async function withSkillErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof SkillNameTakenError) throw conflict(error.message)
    if (error instanceof SkillNotFoundError) throw notFound(error.message)
    throw error
  }
}

function toSession({ userId: _owner, ...row }: typeof aiSessions.$inferSelect): AiSession {
  return row
}

/** Chave e modelo para uma tarefa fora do chat, ou o aviso do que falta. */
export async function requireAi(): Promise<{
  apiKey: string
  model: NonNullable<Awaited<ReturnType<typeof findModel>>>
}> {
  const { config, apiKey } = await inDatabase(async (handle) => ({
    config: await getAiConfig(handle),
    apiKey: await resolveAiCredential(handle)
  }))
  if (apiKey === null) throw conflict('Cadastre sua chave da Vercel AI Gateway nas configurações.')
  if (config.model === '') throw conflict('Escolha um modelo de IA nas configurações.')
  const model = await findModel(config.model)
  if (model === null) throw conflict('O modelo escolhido não está mais disponível. Escolha outro.')
  return { apiKey, model }
}

/**
 * Monta o que o diálogo de confirmação mostra (§10.6).
 *
 * Para a edição de um documento existente, produz o diff POR BLOCO: o
 * profissional aceita ou rejeita parágrafo a parágrafo, porque essa é a unidade
 * que ele revisa e assina. Um "aceitar tudo ou nada" empurraria para aceitar o
 * que não foi lido.
 *
 * Vive aqui, e não no orquestrador, porque montar o diff exige LER o documento —
 * e `server/ai/**` está proibido de importar os repositórios gerais (§10.5).
 */
async function prepareWriteTool(
  handle: BaremoDatabase,
  patientId: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<WritePreview> {
  if (toolName === 'criar_rascunho_documento') {
    const title = typeof args['titulo'] === 'string' ? args['titulo'] : 'Sem título'
    const content = typeof args['conteudo'] === 'string' ? args['conteudo'] : ''
    const words = content.trim().length === 0 ? 0 : content.trim().split(/\s+/).length

    return {
      description: `Criar o rascunho "${title}" com ${words} palavra(s). Ele nascerá marcado como assistido por IA e precisará de revisão antes de ser finalizado.`,
      blockDiff: null
    }
  }

  if (toolName === 'sugerir_edicao_documento') {
    const documentId = typeof args['documentoId'] === 'string' ? args['documentoId'] : ''

    try {
      const document = await getDocument(handle, documentId)

      // Revalidação de propriedade também aqui: o ID veio do modelo, e mostrar
      // o conteúdo de outro prontuário no diálogo já seria um vazamento.
      if (document.patientId !== patientId) {
        return {
          description: 'O documento indicado não pertence ao paciente desta sessão.',
          blockDiff: null
        }
      }

      const changes = diffBlocks(document.contentJson, contentToTiptap(args['conteudo']))
      const reason = typeof args['justificativa'] === 'string' ? args['justificativa'] : ''

      return {
        description: `Propor nova versão de "${document.title}" — ${countChanges(changes)} bloco(s) alterado(s). Justificativa: ${reason}`,
        blockDiff: changes.map((change) => ({
          index: change.index,
          kind: change.kind,
          before: change.before,
          after: change.after
        }))
      }
    } catch {
      return { description: 'Documento não encontrado.', blockDiff: null }
    }
  }

  if (toolName === 'registrar_resultados') {
    // Lança quando a proposta é inviável (avaliação de outro paciente, datas ou
    // listas malformadas): o erro volta ao modelo e nenhum diálogo abre.
    const preview = await previewResultImport(handle, patientId, args)
    return { description: preview.description, blockDiff: null, resultPreview: preview.rows }
  }

  if (toolName === 'criar_skill') {
    // Argumentos fora dos limites ou nome já usado lançam: o erro volta ao
    // modelo e nenhum diálogo abre. A skill não usa o paciente da sessão.
    const preview = await previewSkillCreation(handle, args)
    return { description: preview.description, blockDiff: null, skillPreview: preview.skill }
  }

  if (isCatalogTool(toolName)) {
    // Catálogo é global: proposta inviável (ID inventado, ciclo, exclusão
    // barrada por resultados) lança aqui e volta ao modelo sem abrir diálogo.
    const preview = await previewCatalogWrite(handle, toolName, args)
    return {
      description: preview.description,
      blockDiff: null,
      catalogPreview: preview.catalogPreview
    }
  }

  return { description: 'Gravação solicitada pelo assistente.', blockDiff: null }
}

/**
 * Aplica a tool de escrita DEPOIS da confirmação humana (§10.6).
 *
 * O `patientId` chega do contexto de sessão do orquestrador, não dos argumentos
 * do modelo — mesmo aqui, do lado da escrita, o paciente nunca é algo que o
 * modelo escolhe.
 */
async function applyWriteTool(
  handle: BaremoDatabase,
  patientId: string,
  toolName: string,
  args: Record<string, unknown>,
  acceptedBlocks: readonly number[] | null
): Promise<string> {
  if (toolName === 'criar_rascunho_documento') {
    const type = typeof args['tipo'] === 'string' ? args['tipo'] : 'other'
    const title = typeof args['titulo'] === 'string' ? args['titulo'] : 'Rascunho'
    const assessmentId = typeof args['avaliacaoId'] === 'string' ? args['avaliacaoId'] : null

    // O id veio do modelo: só vale se for uma avaliação deste paciente.
    if (
      assessmentId !== null &&
      (await getAssessment(handle, assessmentId)).patientId !== patientId
    ) {
      throw new Error('A avaliação indicada não pertence ao paciente desta sessão.')
    }

    const document = await createAiDraft(handle, {
      patientId,
      assessmentId,
      type: (DOCUMENT_TYPES as readonly string[]).includes(type) ? (type as DocumentType) : 'other',
      title,
      content: contentToTiptap(args['conteudo'])
    })

    return `Rascunho "${document.title}" criado. Ele precisa de revisão antes de ser finalizado.`
  }

  if (toolName === 'sugerir_edicao_documento') {
    const documentId = typeof args['documentoId'] === 'string' ? args['documentoId'] : ''
    const document = await getDocument(handle, documentId)

    // Revalidação de propriedade também na escrita: o ID veio do modelo.
    if (document.patientId !== patientId) {
      throw new Error('O documento indicado não pertence ao paciente desta sessão.')
    }

    const proposed = contentToTiptap(args['conteudo'])

    // Sem seleção de blocos, aplica a proposta inteira; com seleção, monta o
    // documento a partir do que foi aceito — o rejeitado volta ao estado atual.
    const changes = diffBlocks(document.contentJson, proposed)
    const content =
      acceptedBlocks === null ? proposed : applyAcceptedChanges(changes, acceptedBlocks)

    await saveContent(handle, documentId, content)

    const applied = acceptedBlocks === null ? countChanges(changes) : acceptedBlocks.length
    return `Documento "${document.title}" atualizado: ${applied} bloco(s) aplicado(s). A versão anterior foi preservada no histórico.`
  }

  if (toolName === 'registrar_resultados') {
    // `acceptedBlocks` aqui são os índices das linhas aceitas na tabela.
    return await applyResultImport(handle, patientId, args, acceptedBlocks)
  }

  if (toolName === 'criar_skill') {
    // Skill é global: o `patientId` não entra, e a origem fica marcada (§10.7).
    return await applySkillCreation(handle, args)
  }

  if (isCatalogTool(toolName)) {
    // Catálogo é global: o `patientId` não entra; a auditoria marca a origem.
    return await applyCatalogWrite(handle, toolName, args)
  }

  throw new Error(`Ferramenta de escrita desconhecida: ${toolName}.`)
}
