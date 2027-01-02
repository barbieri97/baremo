<script setup lang="ts">
import interUrl from '@fontsource/inter/files/inter-latin-400-normal.woff2?url'
import serifUrl from '@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2?url'
import { ACAO, CONTATO_CLINICAS, PASSOS, PERGUNTAS, RESUMO, TITULO } from '~/data/conteudo'

const { siteUrl } = useRuntimeConfig().public
const titulo = 'Baremo: resultados dos testes neuropsicológicos em um único lugar'

useSeoMeta({
  title: titulo,
  description: RESUMO,
  ogTitle: titulo,
  ogDescription: RESUMO,
  ogType: 'website',
  ogLocale: 'pt_BR',
  ogSiteName: 'Baremo',
  ogUrl: `${siteUrl}/`,
  ogImage: `${siteUrl}/og.png`,
  ogImageWidth: 1200,
  ogImageHeight: 630,
  ogImageAlt: 'Notebook com a tela de resultados do Baremo',
  twitterCard: 'summary_large_image'
})

const dados = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      name: 'Baremo',
      description: RESUMO,
      url: `${siteUrl}/`,
      image: `${siteUrl}/og.png`,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Navegador',
      inLanguage: 'pt-BR'
    },
    {
      '@type': 'FAQPage',
      mainEntity: PERGUNTAS.map(([pergunta, resposta]) => ({
        '@type': 'Question',
        name: pergunta,
        acceptedAnswer: { '@type': 'Answer', text: resposta }
      }))
    }
  ]
}

const fonte = (href: string) =>
  ({ rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href }) as const

useHead({
  link: [{ rel: 'canonical', href: `${siteUrl}/` }],
  script: [{ type: 'application/ld+json', innerHTML: JSON.stringify(dados) }]
})
// Só no HTML gerado: no navegador a URL vira absoluta e as fontes seriam baixadas de novo.
if (import.meta.server) useHead({ link: [fonte(interUrl), fonte(serifUrl)] })
</script>

<template>
  <div>
    <a class="pular" href="#conteudo">Pular para o conteúdo</a>

    <header class="topo">
      <a class="marca" href="#conteudo">
        <img src="/icone.png" width="32" height="32" alt="" >
        Baremo
      </a>
      <nav aria-label="Seções da página">
        <a href="#funcionalidades">Funcionalidades</a>
        <a href="#como-funciona">Como funciona</a>
        <a href="#preco">Preço</a>
        <a href="#clinicas">Para clínicas</a>
        <a href="#duvidas">Dúvidas</a>
      </nav>
    </header>

    <main id="conteudo" tabindex="-1">
      <section class="abertura">
        <div class="abertura-texto">
          <h1>{{ TITULO }}</h1>
          <p>{{ RESUMO }}</p>
          <a v-if="ACAO.url" class="botao" :href="ACAO.url">{{ ACAO.rotulo }}</a>
          <strong v-else class="aviso">{{ ACAO.aviso }}</strong>
          <p class="nota">Agora é um produto web: funciona no navegador, sem instalar nada.</p>
        </div>
        <CenaAbertura />
      </section>

      <section class="problema">
        <div class="largura">
          <h2>Os resultados chegam separados por teste. O laudo precisa deles por função.</h2>
          <p>
            Reunir escores de vários instrumentos, classificar cada um e montar tabelas e gráficos é
            trabalho manual e sujeito a erro de transcrição.
          </p>
        </div>
      </section>

      <section id="funcionalidades" class="largura">
        <h2>Funcionalidades</h2>
        <p class="nota">Telas reais do aplicativo, com pacientes, instrumentos e faixas fictícios.</p>
        <CenaFuncionalidades />
      </section>

      <section id="como-funciona" class="largura passos">
        <h2>Como funciona</h2>
        <ol>
          <li v-for="passo in PASSOS" :key="passo">{{ passo }}</li>
        </ol>
      </section>

      <section id="preco" class="largura duas">
        <h2>Preço</h2>
        <p>[PENDENTE: preço e planos]</p>
      </section>

      <section id="clinicas" class="clinicas">
        <div class="largura">
          <h2>Quer o Baremo na sua clínica?</h2>
          <div>
            <p>Entre em contato para conversarmos sobre o uso do Baremo pela sua equipe.</p>
            <a v-if="CONTATO_CLINICAS.url" class="botao" :href="CONTATO_CLINICAS.url">
              {{ CONTATO_CLINICAS.rotulo }}
            </a>
            <p v-else>[PENDENTE: contato para clínicas]</p>
          </div>
        </div>
      </section>

      <section id="duvidas" class="largura duas">
        <h2>Perguntas frequentes</h2>
        <div>
          <details v-for="[pergunta, resposta] in PERGUNTAS" :key="pergunta">
            <summary>{{ pergunta }}</summary>
            <p>{{ resposta }}</p>
          </details>
        </div>
      </section>

      <section class="final">
        <div class="largura">
          <h2>Organize a próxima avaliação em um único lugar.</h2>
          <a v-if="ACAO.url" class="botao" :href="ACAO.url">{{ ACAO.rotulo }}</a>
          <strong v-else class="aviso">{{ ACAO.aviso }}</strong>
        </div>
      </section>
    </main>

    <footer class="largura rodape">
      <p>Baremo</p>
      <p>[PENDENTE: contato, termos de uso e política de privacidade]</p>
    </footer>
  </div>
</template>
