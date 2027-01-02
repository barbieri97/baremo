import type { Enquadramento } from '~/utils/notebook'

/** Link de acesso. Vazio até o lançamento: a página mostra `aviso` no lugar do botão. */
export const ACAO = { rotulo: 'Acessar o Baremo', url: '', aviso: 'Lançamento em breve' }

/** Contato para clínicas (`mailto:` ou link do WhatsApp). Vazio: a página mostra a pendência. */
export const CONTATO_CLINICAS = { rotulo: 'Entrar em contato', url: '' }

export const TITULO = 'Veja tudo em um único lugar'
export const RESUMO =
  'O Baremo é um agregador dos resultados dos testes neuropsicológicos. Lance os escores já convertidos e veja a avaliação inteira por função cognitiva, com classificações, gráficos e relatório em PDF.'

export interface Funcionalidade {
  titulo: string
  texto: string
  tela: string
  alt: string
  /** Tamanho do recorte usado em telas estreitas. */
  recorte: [number, number]
  camera: Enquadramento
}

export const FUNCIONALIDADES: Funcionalidade[] = [
  {
    titulo: 'Classificação',
    texto: 'Você cadastra as faixas do manual. O app aplica nome, cor e nível a cada escore.',
    tela: '05-faixas',
    alt: 'Tela de instrumentos com a tabela de faixas de classificação: nome, mínimo, máximo, cor e nível.',
    recorte: [790, 510],
    camera: { u: 0.73, v: 0.52, largura: 0.62, guinada: 9, inclinacao: 0 }
  },
  {
    titulo: 'Panorama',
    texto: 'Funções ordenadas da mais rebaixada para a mais preservada.',
    tela: '03-panorama',
    alt: 'Panorama por função, com cartões coloridos por nível médio e um gráfico de radar.',
    recorte: [912, 570],
    camera: { u: 0.45, v: 0.62, largura: 0.66, guinada: -9, inclinacao: 0 }
  },
  {
    titulo: 'Comparação',
    texto: 'Avaliações do mesmo paciente lado a lado, com gráfico de evolução.',
    tela: '04-comparacao',
    alt: 'Gráfico de colunas comparando duas avaliações e gráfico de linhas com a evolução por subteste.',
    recorte: [1360, 800],
    // De frente: qualquer inclinação faria as linhas de evolução parecerem descer.
    camera: { u: 0.57, v: 0.45, largura: 0.86, guinada: 0, inclinacao: 0 }
  },
  {
    titulo: 'Documentos',
    texto:
      'Modelos editáveis baseados na Resolução CFP 06/2019, com tabela de resultados e histórico de versões.',
    tela: '06-documento',
    alt: 'Editor de laudo com a seção de análise e uma tabela de resultados inserida no texto.',
    recorte: [820, 560],
    camera: { u: 0.58, v: 0.6, largura: 0.6, guinada: -8, inclinacao: 0 }
  },
  {
    titulo: 'Cada conta com os seus dados',
    texto:
      'O que você cadastra fica separado das outras contas. O assistente de IA é opcional e vem desligado; quando ligado, envia dados a um provedor externo.',
    tela: '01-pacientes',
    alt: 'Lista de pacientes fictícios. No rodapé do menu, o aviso de que a IA está desligada.',
    recorte: [520, 240],
    camera: { u: 0.33, v: 0.66, largura: 0.76, guinada: 10, inclinacao: 0 }
  }
]

export const PASSOS = [
  'Cadastre instrumentos e faixas',
  'Lance os escores',
  'Revise os resultados',
  'Redija e exporte'
]

export const PERGUNTAS = [
  [
    'Preciso instalar alguma coisa?',
    'Não. O Baremo agora é um produto web: você entra na sua conta pelo navegador.'
  ],
  ['O Baremo corrige testes?', 'Não. Ele recebe escores já convertidos.'],
  ['As tabelas normativas vêm incluídas?', 'Não. Você cadastra as dos manuais que possui.'],
  [
    'Onde ficam os dados?',
    'No servidor do Baremo, separados por conta. Quem administra o servidor tem acesso técnico ao banco.'
  ],
  ['A IA é obrigatória?', 'Não. Todo o restante funciona sem ela.'],
  [
    'Posso assinar o laudo no app?',
    'Não. Exporte o PDF e assine no gov.br ou no Assinador ITI.'
  ],
  ['Funciona no celular?', 'Sim, pelo navegador. Para redigir documentos, prefira o computador.']
] as const
