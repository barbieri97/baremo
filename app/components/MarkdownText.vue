<script setup lang="ts">
/** Resposta do assistente, formatada. O HTML passa pelo DOMPurify antes de entrar na página. */
import { computed } from 'vue'
import { marked } from 'marked'
import DOMPurify from 'isomorphic-dompurify'

const props = defineProps<{ text: string }>()

// Sem imagem: um endereço no texto faria o navegador buscar algo fora do Baremo.
// Links ficam de fora pelo mesmo motivo que no PDF: o texto é do modelo.
const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'code',
  'pre',
  'blockquote',
  'hr',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td'
]

const html = computed(() =>
  DOMPurify.sanitize(marked.parse(props.text, { async: false, gfm: true, breaks: true }), {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['start', 'align']
  })
)
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- sanitizado acima -->
  <div class="markdown text-sm text-fg" v-html="html" />
</template>
