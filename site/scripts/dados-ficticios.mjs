/* global process */
/**
 * Monta um banco temporário com um caso inteiramente fictício para as capturas.
 *
 * Os instrumentos também são inventados: citar testes comerciais com faixas
 * falsas numa página de vendas sugeriria vínculo com as editoras.
 *
 *   npx vite-node --config vitest.config.ts site/scripts/dados-ficticios.mjs <pasta>
 */
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { openDatabase } from '../../src/main/db/gateway'
import { runMigrations } from '../../src/main/db/migrate'
import { seedIfEmpty } from '../../src/main/db/seed'
import { seedTemplatesIfEmpty } from '../../src/main/db/seed-templates'
import { cognitiveFunctions, colors, documentTemplates, documents } from '../../src/main/db/schema'
import { createPatient } from '../../src/main/repositories/patients'
import { createInstrument } from '../../src/main/repositories/trees'
import { saveRanges } from '../../src/main/repositories/classification-ranges'
import { createAssessment, saveResult } from '../../src/main/repositories/assessments'
import { createDocument } from '../../src/main/repositories/documents'
import { saveProfile } from '../../src/main/repositories/config'

const dir = process.argv[2]
if (!dir) throw new Error('informe a pasta de dados temporária')
mkdirSync(dir, { recursive: true })
const h = openDatabase(join(dir, 'baremo.db'))
runMigrations(h)
seedIfEmpty(h)
seedTemplatesIfEmpty(h)

const cores = h.db.select().from(colors).all()
const funcoes = h.db.select().from(cognitiveFunctions).all()
const achar = (lista, nome) => {
  const x = lista.find((i) => i.name === nome)
  if (!x) throw new Error(`não encontrado: ${nome}`)
  return x.id
}

saveProfile(h, {
  name: 'Profissional Exemplo', crp: '00/00000', specialty: 'Neuropsicologia',
  phone: '', email: '', address: '', logoDataUrl: null
})

const pessoa = (fullName, birthDate, sex, education) =>
  createPatient(h, {
    fullName, birthDate, sex, education, handedness: 'right', guardian: null, contact: null,
    notes: 'Registro fictício, criado para demonstração.'
  }).id
const patientId = pessoa('Paciente Exemplo A', '1987-04-22', 'female', 'Ensino superior completo')
const outros = [
  pessoa('Paciente Exemplo B', '2014-09-03', 'male', 'Ensino fundamental em curso'),
  pessoa('Paciente Exemplo C', '1959-01-30', 'female', 'Ensino médio completo'),
  pessoa('Paciente Exemplo D', '2001-11-12', 'male', 'Ensino superior em curso')
]
for (const id of outros) {
  createAssessment(h, { patientId: id, date: '2026-10-05', referralReason: 'Caso de demonstração.', complaint: null, notes: null })
}

const first = createAssessment(h, {
  patientId, date: '2026-02-18',
  referralReason: 'Investigação de queixa de memória com seis meses de evolução.',
  complaint: 'Refere esquecer compromissos recentes.', notes: 'Avaliação em duas sessões.'
}).id
const second = createAssessment(h, {
  patientId, date: '2026-08-12',
  referralReason: 'Reavaliação após seis meses de acompanhamento.', complaint: null, notes: null
}).id

const FAIXAS = [
  ['Muito rebaixado', 'Vermelho'], ['Rebaixado', 'Laranja'], ['Média', 'Amarelo claro'],
  ['Média superior', 'Verde claro'], ['Superior', 'Verde escuro']
]
const TESTES = [
  ['Bateria Exemplo de Atenção', 'BEA', [
    ['Atenção sustentada', 'Atenção sustentada', 32, 48], ['Atenção alternada', 'Atenção alternada', 14, 31],
    ['Atenção dividida', 'Atenção dividida', 11, 27]]],
  ['Lista de Palavras Exemplo', 'LPE', [
    ['Evocação imediata', 'Memória episódica verbal', 22, 41], ['Evocação tardia', 'Memória episódica verbal', 14, 33],
    ['Reconhecimento', 'Memória episódica verbal', 45, 52]]],
  ['Figuras Exemplo', 'FIG', [
    ['Cópia', 'Construção visuoespacial', 72, 76], ['Evocação', 'Memória episódica visual', 38, 44]]],
  ['Escala Verbal Exemplo', 'EVE', [
    ['Vocabulário', 'Compreensão verbal', 84, 86], ['Nomeação', 'Nomeação', 66, 68],
    ['Dígitos', 'Memória de trabalho', 18, 34]]],
  ['Tarefas Executivas Exemplo', 'TEX', [
    ['Flexibilidade', 'Flexibilidade cognitiva', 28, 42], ['Inibição', 'Controle inibitório', 47, 55],
    ['Velocidade', 'Velocidade de processamento', 24, 46]]]
]
const instrumento = (parentId, name, acronym, fn, order) =>
  createInstrument(h, {
    parentId, name, acronym, cognitiveFunctionId: fn ? achar(funcoes, fn) : null,
    minAgeYears: null, maxAgeYears: null, reference: null, order
  }).id
TESTES.forEach(([nome, sigla, subs], i) => {
  const raiz = instrumento(null, nome, sigla, null, i)
  subs.forEach(([sub, fn, a, b], j) => {
    const id = instrumento(raiz, sub, null, fn, j)
    saveRanges(h, id, 'percentile', FAIXAS.map(([classificationName, cor], n) => ({
      classificationName, minValue: n * 20, maxValue: (n + 1) * 20, colorId: achar(cores, cor),
      level: n + 1, inverted: false
    })))
    for (const [assessmentId, value] of [[first, a], [second, b]]) {
      saveResult(h, null, { assessmentId, instrumentId: id, scoreType: 'percentile', value, status: 'applied', notes: null, override: null })
    }
  })
})

const modelo = h.db.select().from(documentTemplates).all().find((t) => t.type === 'psychological_report')
const documentId = createDocument(h, {
  patientId, assessmentId: first, type: 'psychological_report', title: 'Laudo de demonstração', templateId: modelo.id
}).id
const doc = h.db.select().from(documents).where(eq(documents.id, documentId)).get()
const conteudo = JSON.parse(doc.contentJson)
for (const bloco of conteudo.content) if (bloco.type === 'resultsBlock') bloco.attrs.assessmentId = first
h.db.update(documents).set({ contentJson: JSON.stringify(conteudo) }).where(eq(documents.id, documentId)).run()

h.close()
writeFileSync(join(dir, 'ids.json'), JSON.stringify({ patientId, first, second, documentId }))
