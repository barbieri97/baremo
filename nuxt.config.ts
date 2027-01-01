import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'

const shared = fileURLToPath(new URL('./shared', import.meta.url))

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  // Tudo exige login: não há página pública para renderizar no servidor.
  ssr: false,
  css: ['~/assets/main.css'],
  devtools: { enabled: false },
  alias: { '@shared': shared },
  // As rotas ficam em app/router.options.ts.
  pages: true,
  // As telas importam os componentes explicitamente.
  components: false,
  devServer: { port: 3030 },
  app: {
    head: {
      title: 'Baremo',
      htmlAttrs: { lang: 'pt-BR' },
      link: [{ rel: 'icon', type: 'image/png', href: '/icone.png' }],
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'robots', content: 'noindex, nofollow' }
      ]
    }
  },
  nitro: {
    alias: { '@shared': shared },
    esbuild: { options: { target: 'es2022' } }
  },
  vite: { plugins: [tailwindcss()] },
  typescript: {
    strict: true,
    tsConfig: {
      compilerOptions: { noUncheckedIndexedAccess: true, noImplicitOverride: true }
    }
  }
})
