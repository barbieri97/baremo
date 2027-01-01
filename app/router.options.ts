/** Rotas do app, declaradas à mão em vez de deduzidas da pasta `pages`. */

import type { RouterConfig } from '@nuxt/schema'

export default {
  routes: () => [
    { path: '/', redirect: '/pacientes' },
    { path: '/pacientes', component: () => import('./views/PatientsView.vue') },
    { path: '/pacientes/:id', component: () => import('./views/PatientView.vue'), props: true },
    {
      path: '/pacientes/:patientId/assistente',
      component: () => import('./views/AssistantView.vue'),
      props: true
    },
    { path: '/avaliacoes/:id', component: () => import('./views/AssessmentView.vue'), props: true },
    {
      path: '/avaliacoes/:id/resultados',
      component: () => import('./views/ResultsView.vue'),
      props: true
    },
    { path: '/documentos/:id', component: () => import('./views/DocumentView.vue'), props: true },
    { path: '/catalogo', component: () => import('./views/CatalogView.vue') },
    { path: '/dados', component: () => import('./views/MaintenanceView.vue') },
    { path: '/configuracoes', component: () => import('./views/SettingsView.vue') },
    { path: '/admin', component: () => import('./views/AdminView.vue') },
    { path: '/:resto(.*)*', redirect: '/pacientes' }
  ]
} satisfies RouterConfig
