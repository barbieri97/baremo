<script setup lang="ts">
/** Dados do profissional que saem nos relatórios. */
import { onMounted, ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import type { ProfessionalProfile } from '@shared/contracts/entities'

const appStore = useAppStore()
const profile = ref<ProfessionalProfile | null>(null)
const savingProfile = ref(false)

onMounted(async () => {
  try {
    profile.value = await api('config:getProfile')
  } catch (error) {
    appStore.notifyError(error)
  }
})

async function saveProfile(): Promise<void> {
  if (profile.value === null) return
  savingProfile.value = true
  try {
    profile.value = await api('config:saveProfile', profile.value)
    appStore.notify('success', 'Perfil salvo.')
    void appStore.refresh()
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    savingProfile.value = false
  }
}

/** Caixa da logo no cabeçalho impresso: 40 × 22 mm a 300 dpi. O servidor confere de novo. */
const LOGO_MAX_WIDTH = 480
const LOGO_MAX_HEIGHT = 260

/** Logo do cabeçalho de relatório, reduzida e embutida como data URI. */
async function onLogoSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || profile.value === null) return

  if (file.size > 8_000_000) {
    appStore.notify('warning', 'A imagem deve ter no máximo 8 MB.')
    return
  }

  try {
    profile.value.logoDataUrl = await downscaleToPng(file)
  } catch {
    appStore.notify('warning', 'Não foi possível ler esta imagem. Tente um arquivo PNG ou JPEG.')
  } finally {
    // Sem isto, escolher o MESMO arquivo depois de remover a logo não dispara
    // `change` de novo, e o campo parece ter travado.
    input.value = ''
  }
}

/**
 * Reduz proporcionalmente e devolve PNG.
 *
 * PNG, e não JPEG, para preservar transparência — uma logo com fundo branco
 * sólido sobre o cabeçalho denuncia o recorte.
 */
async function downscaleToPng(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)

  try {
    const scale = Math.min(1, LOGO_MAX_WIDTH / bitmap.width, LOGO_MAX_HEIGHT / bitmap.height)
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height

    const context = canvas.getContext('2d')
    if (context === null) throw new Error('canvas indisponível')
    context.drawImage(bitmap, 0, 0, width, height)

    return canvas.toDataURL('image/png')
  } finally {
    bitmap.close()
  }
}
</script>

<template>
  <BaseCard v-if="profile !== null" as="section" padding="lg" class="max-w-3xl">
    <form class="grid gap-4 sm:grid-cols-2" @submit.prevent="saveProfile">
      <BaseField id="profile-name" label="Nome">
        <BaseInput v-model="profile.name" />
      </BaseField>
      <BaseField id="profile-crp" label="CRP">
        <BaseInput v-model="profile.crp" />
      </BaseField>
      <BaseField id="profile-specialty" label="Especialidade">
        <BaseInput v-model="profile.specialty" />
      </BaseField>
      <BaseField id="profile-phone" label="Telefone">
        <BaseInput v-model="profile.phone" />
      </BaseField>
      <BaseField id="profile-email" label="E-mail">
        <BaseInput v-model="profile.email" />
      </BaseField>
      <BaseField id="profile-address" label="Endereço de atendimento">
        <BaseInput v-model="profile.address" />
      </BaseField>

      <BaseField
        id="profile-logo"
        label="Logotipo (cabeçalho dos relatórios)"
        class="sm:col-span-2"
      >
        <div class="flex items-center gap-4">
          <img
            v-if="profile.logoDataUrl"
            :src="profile.logoDataUrl"
            alt="Logotipo"
            class="h-16 w-auto rounded-chip border border-line object-contain"
          />
          <input
            id="profile-logo"
            type="file"
            class="text-sm text-fg-muted"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            @change="onLogoSelected"
          />
          <BaseButton v-if="profile.logoDataUrl" size="sm" @click="profile.logoDataUrl = null">
            Remover
          </BaseButton>
        </div>
      </BaseField>

      <div class="sm:col-span-2 flex justify-end">
        <BaseButton variant="primary" :loading="savingProfile" @click="saveProfile">
          Salvar perfil
        </BaseButton>
      </div>
    </form>
  </BaseCard>
</template>
