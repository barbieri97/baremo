<script setup lang="ts">
/** Primeiro acesso com senha provisória: nada abre antes da troca. */
import { useAppStore } from '../stores/app'
import AuthCard from '../components/AuthCard.vue'
import BaseButton from '../components/BaseButton.vue'
import PasswordForm from '../components/PasswordForm.vue'

const appStore = useAppStore()
const resetAt = appStore.account?.passwordResetAt
const when = resetAt
  ? new Date(resetAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
  : null
</script>

<template>
  <AuthCard
    title="Crie uma nova senha"
    :subtitle="
      when
        ? `Quem administra o Baremo redefiniu sua senha em ${when}. Troque a provisória para continuar.`
        : 'Troque a senha provisória para continuar.'
    "
  >
    <PasswordForm current-label="Senha provisória" @changed="appStore.enter" />
    <div class="mt-4 text-center">
      <BaseButton variant="link-muted" size="sm" @click="appStore.signOut">Sair</BaseButton>
    </div>
  </AuthCard>
</template>
