// Domínio ainda não definido: informe NUXT_PUBLIC_SITE_URL no build de publicação.
const siteUrl = (process.env.NUXT_PUBLIC_SITE_URL ?? 'https://dominio-pendente.example').replace(/\/$/, '')

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@tresjs/nuxt', '@nuxt/eslint'],
  css: ['~/assets/site.css'],
  devtools: { enabled: false },
  runtimeConfig: { public: { siteUrl } },
  app: {
    head: {
      htmlAttrs: { lang: 'pt-BR' },
      link: [{ rel: 'icon', type: 'image/png', href: '/icone.png' }],
      meta: [{ name: 'theme-color', content: '#f8fafc' }]
    }
  },
  nitro: {
    preset: 'static',
    prerender: { routes: ['/', '/sitemap.xml', '/robots.txt'] }
  },
  hooks: {
    // Sem isto o HTML pediria o Three.js em prefetch até para quem nunca verá o 3D.
    'build:manifest'(manifesto) {
      for (const item of Object.values(manifesto)) item.dynamicImports = []
    }
  },
  typescript: { strict: true }
})
