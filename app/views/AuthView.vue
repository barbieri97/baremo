<script setup lang="ts">
/** Entrar ou criar conta. Num servidor novo, a primeira conta administra o sistema. */
import { computed, ref } from 'vue'
import { errorMessage, postJson } from '../api'
import { useAppStore } from '../stores/app'
import AuthCard from '../components/AuthCard.vue'
import BaseAlert from '../components/BaseAlert.vue'
import BaseButton from '../components/BaseButton.vue'
import BaseField from '../components/BaseField.vue'
import BaseInput from '../components/BaseInput.vue'
import { PASSWORD_MIN } from '@shared/contracts/account'
import type { Account } from '@shared/contracts/account'

const appStore = useAppStore()
const first = appStore.registration.firstAccount

const creating = ref(first)
const form = ref({ name: '', email: '', password: '' })
const busy = ref(false)
const problem = ref<string | null>(null)
const forgot = ref(false)

const title = computed(() =>
  first ? 'Configure o Baremo' : creating.value ? 'Criar conta' : 'Entrar'
)
const subtitle = computed(() =>
  first
    ? 'Esta é a primeira conta. Ela administra o sistema e também atende pacientes.'
    : creating.value
      ? 'Seus pacientes e seu catálogo ficam só na sua conta.'
      : 'Acesse seus pacientes e avaliações.'
)

function toggle(): void {
  creating.value = !creating.value
  problem.value = null
  forgot.value = false
}

async function submit(): Promise<void> {
  busy.value = true
  problem.value = null
  try {
    const path = creating.value ? '/api/auth/register' : '/api/auth/login'
    await appStore.enter(await postJson<Account>(path, form.value))
  } catch (error) {
    problem.value = errorMessage(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AuthCard :title="title" :subtitle="subtitle">
    <form class="space-y-4" @submit.prevent="submit">
      <BaseField v-if="creating" label="Nome">
        <BaseInput v-model="form.name" autocomplete="name" required minlength="2" autofocus />
      </BaseField>
      <BaseField label="E-mail">
        <BaseInput
          v-model="form.email"
          type="email"
          autocomplete="username"
          required
          :autofocus="!creating"
        />
      </BaseField>
      <BaseField label="Senha" :hint="creating ? `Pelo menos ${PASSWORD_MIN} caracteres.` : null">
        <BaseInput
          v-model="form.password"
          type="password"
          :autocomplete="creating ? 'new-password' : 'current-password'"
          required
          :minlength="creating ? PASSWORD_MIN : undefined"
        />
      </BaseField>

      <BaseAlert v-if="problem !== null" tone="danger" size="sm" role="alert">
        {{ problem }}
      </BaseAlert>

      <BaseButton type="submit" variant="primary" class="w-full" :loading="busy">
        {{ creating ? 'Criar conta' : 'Entrar' }}
      </BaseButton>
    </form>

    <div v-if="!first" class="mt-4 space-y-2 border-t border-line pt-4 text-center">
      <BaseButton v-if="creating || appStore.registration.open" variant="link" @click="toggle">
        {{ creating ? 'Já tenho conta' : 'Criar uma conta' }}
      </BaseButton>
      <p v-else class="text-xs text-fg-subtle">Novos cadastros estão fechados no momento.</p>
      <template v-if="!creating">
        <div>
          <BaseButton variant="link-muted" size="sm" @click="forgot = !forgot">
            Esqueci minha senha
          </BaseButton>
        </div>
        <p v-if="forgot" class="text-xs text-fg-muted">
          Peça uma senha provisória a quem administra o Baremo. Você cria uma nova ao entrar.
        </p>
      </template>
    </div>
  </AuthCard>
</template>
