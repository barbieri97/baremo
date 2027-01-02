/**
 * Cria, pela API do app, um caso inteiramente fictício para as capturas.
 *
 * Os instrumentos também são inventados: citar testes comerciais com faixas
 * falsas numa página de vendas sugeriria vínculo com as editoras.
 */
const FAIXAS = [
  ['Muito rebaixado', 'Vermelho'], ['Rebaixado', 'Laranja'], ['Média', 'Amarelo claro'],
  ['Média superior', 'Verde claro'], ['Superior', 'Verde escuro']
]
/** Teste, sigla e subtestes: nome, função, percentil na 1ª e na 2ª avaliação. */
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
const PACIENTES = [
  ['Paciente Exemplo A', '1987-04-22', 'female', 'Ensino superior completo'],
  ['Paciente Exemplo B', '2014-09-03', 'male', 'Ensino fundamental em curso'],
  ['Paciente Exemplo C', '1959-01-30', 'female', 'Ensino médio completo'],
  ['Paciente Exemplo D', '2001-11-12', 'male', 'Ensino superior em curso']
]

/** `api(canal, entrada)` fala com uma conta vazia, já conectada. */
export async function criarDados(api) {
  const cores = await api('config:listColors')
  const funcoes = await api('cognitiveFunctions:list')
  const achar = (lista, nome) => {
    const item = lista.find((i) => i.name === nome)
    if (!item) throw new Error(`não encontrado: ${nome}`)
    return item.id
  }

  await api('config:saveProfile', {
    name: 'Profissional Exemplo', crp: '00/00000', specialty: 'Neuropsicologia',
    phone: '', email: '', address: '', logoDataUrl: null
  })

  const pacientes = []
  for (const [fullName, birthDate, sex, education] of PACIENTES) {
    pacientes.push(await api('patients:create', {
      input: {
        fullName, birthDate, sex, education, handedness: 'right', guardian: null, contact: null,
        notes: 'Registro fictício, criado para demonstração.'
      }
    }))
  }
  const avaliar = async (patientId, date, referralReason, complaint = null, notes = null) =>
    (await api('assessments:create', { input: { patientId, date, referralReason, complaint, notes } })).id
  for (const { id } of pacientes.slice(1)) await avaliar(id, '2026-10-05', 'Caso de demonstração.')
  const patientId = pacientes[0].id
  const primeira = await avaliar(
    patientId, '2026-02-18', 'Investigação de queixa de memória com seis meses de evolução.',
    'Refere esquecer compromissos recentes.', 'Avaliação em duas sessões.'
  )
  const segunda = await avaliar(patientId, '2026-08-12', 'Reavaliação após seis meses de acompanhamento.')

  const instrumento = async (parentId, name, acronym, funcao, order) =>
    (await api('instruments:create', {
      input: {
        parentId, name, acronym, cognitiveFunctionId: funcao ? achar(funcoes, funcao) : null,
        minAgeYears: null, maxAgeYears: null, reference: null, order
      }
    })).id
  const ranges = FAIXAS.map(([classificationName, cor], n) => ({
    classificationName, minValue: n * 20, maxValue: (n + 1) * 20, colorId: achar(cores, cor), level: n + 1, inverted: false
  }))
  const itens = { [primeira]: [], [segunda]: [] }
  for (const [i, [nome, sigla, subtestes]] of TESTES.entries()) {
    const raiz = await instrumento(null, nome, sigla, null, i)
    // Só o teste tem faixas; os subtestes herdam.
    await api('classifications:save', { instrumentId: raiz, scoreType: 'percentile', ranges })
    for (const [j, [subteste, funcao, a, b]] of subtestes.entries()) {
      const instrumentId = await instrumento(raiz, subteste, null, funcao, j)
      for (const [assessmentId, value] of [[primeira, a], [segunda, b]]) {
        itens[assessmentId].push({
          id: null,
          input: { assessmentId, instrumentId, scoreType: 'percentile', value, status: 'applied', notes: null, override: null }
        })
      }
    }
  }
  for (const [assessmentId, items] of Object.entries(itens)) await api('results:saveMany', { assessmentId, items })

  const modelo = (await api('documents:listTemplates')).find((t) => t.type === 'psychological_report')
  const documento = await api('documents:create', {
    patientId, assessmentId: primeira, type: 'psychological_report', title: 'Laudo de demonstração', templateId: modelo.id
  })
  // O modelo traz a tabela sem avaliação escolhida.
  const contentJson = documento.contentJson
  for (const bloco of contentJson.content) if (bloco.type === 'resultsBlock') bloco.attrs.assessmentId = primeira
  await api('documents:saveContent', { id: documento.id, contentJson })
  return { primeira, documento: documento.id }
}
