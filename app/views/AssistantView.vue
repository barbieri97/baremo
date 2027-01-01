<script setup lang="ts">
/** Assistente em tela cheia, sobre um paciente só. */
import { onMounted, ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import AssistantChat from '../components/AssistantChat.vue'
import PageHeader from '../components/PageHeader.vue'

const props = defineProps<{ patientId: string }>()
const appStore = useAppStore()
const patientName = ref('Prontuário')

onMounted(async () => {
  try {
    patientName.value = (await api('patients:get', { id: props.patientId })).fullName
  } catch (error) {
    appStore.notifyError(error)
  }
})
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader
      title="Assistente"
      :back="{ label: patientName, to: `/pacientes/${patientId}` }"
      size="md"
      class="border-b border-line bg-surface px-4 py-3 md:px-6"
    />
    <AssistantChat :patient-id="patientId" />
  </div>
</template>
