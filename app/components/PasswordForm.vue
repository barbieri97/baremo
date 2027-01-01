<script setup lang="ts">
/** Troca de senha, usada na troca obrigatória e nas configurações. */
import { computed, ref } from 'vue'
import { errorMessage, postJson } from '../api'
import BaseAlert from './BaseAlert.vue'
import BaseButton from './BaseButton.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import { PASSWORD_MIN } from '@shared/contracts/account'
import type { Account } from '@shared/contracts/account'

defineProps<{ currentLabel: string }>()
const emit = defineEmits<{ changed: [account: Account] }>()

const form = ref({ current: '', next: '', repeat: '' })
const busy = ref(false)
const problem = ref<string | null>(null)
const mismatch = computed(() => form.value.repeat !== '' && form.value.repeat !== form.value.next)

async function submit(): Promise<void> {
  if (mismatch.value) return
  busy.value = true
  problem.value = null
  try {
    const account = await postJson<Account>('/api/auth/password', {
      currentPassword: form.value.current,
      newPassword: form.value.next
    })
    form.value = { current: '', next: '', repeat: '' }
    emit('changed', account)
  } catch (error) {
    problem.value = errorMessage(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="submit">
    <BaseField :label="currentLabel">
      <BaseInput v-model="form.current" type="password" autocomplete="current-password" required />
    </BaseField>
    <BaseField label="Nova senha" :hint="`Pelo menos ${PASSWORD_MIN} caracteres.`">
      <BaseInput
        v-model="form.next"
        type="password"
        autocomplete="new-password"
        required
        :minlength="PASSWORD_MIN"
      />
    </BaseField>
    <BaseField label="Repita a nova senha" :error="mismatch ? 'As senhas não são iguais.' : null">
      <BaseInput v-model="form.repeat" type="password" autocomplete="new-password" required />
    </BaseField>
    <BaseAlert v-if="problem !== null" tone="danger" size="sm" role="alert">
      {{ problem }}
    </BaseAlert>
    <BaseButton type="submit" variant="primary" class="w-full" :loading="busy">
      Salvar nova senha
    </BaseButton>
  </form>
</template>
