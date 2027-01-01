<script setup lang="ts">
/** IA da conta: chave própria da Vercel AI Gateway, modelos, limite e privacidade. */
import { computed, onMounted, ref } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import BaseAlert from './BaseAlert.vue'
import BaseButton from './BaseButton.vue'
import BaseCard from './BaseCard.vue'
import BaseCheckbox from './BaseCheckbox.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import BaseProgress from './BaseProgress.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import KnowledgeBasePanel from './KnowledgeBasePanel.vue'
import ModelPicker from './ModelPicker.vue'
import SectionHeader from './SectionHeader.vue'
import SkillsPanel from './SkillsPanel.vue'
import type { AiConfig } from '@shared/contracts/entities-ai'

const NAME_TOKEN = '{{paciente.nome}}'

const appStore = useAppStore()
const config = ref<AiConfig | null>(null)
const key = ref('')
const savingKey = ref(false)
const keyProblem = ref<string | null>(null)
const pseudonymizeOpen = ref(false)

/** Toda gravação devolve o estado novo; o menu mostra se a IA está ligada. */
async function apply(operation: () => Promise<AiConfig>): Promise<void> {
  try {
    config.value = await operation()
    await appStore.refresh()
  } catch (error) {
    appStore.notifyError(error)
  }
}

onMounted(() => apply(() => api('ai:getConfig')))

async function saveKey(): Promise<void> {
  savingKey.value = true
  keyProblem.value = null
  try {
    const result = await api('ai:testKey', { key: key.value })
    if (!result.ok) {
      keyProblem.value = result.message
      return
    }
    config.value = await api('ai:saveKey', { key: key.value })
    key.value = ''
    await appStore.refresh()
    appStore.notify('success', 'Chave conferida e salva.')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    savingKey.value = false
  }
}

const budgetPercent = computed(() =>
  config.value === null || config.value.monthlyTokenBudget === 0
    ? 0
    : Math.min(100, (config.value.tokensUsedThisMonth / config.value.monthlyTokenBudget) * 100)
)
</script>

<template>
  <section v-if="config !== null" class="max-w-3xl space-y-4">
    <BaseCard padding="lg">
      <SectionHeader
        title="Sua chave da Vercel AI Gateway"
        size="sm"
        description="A IA usa a sua chave, e o consumo é cobrado na sua conta da Vercel."
        class="mb-3"
      />
      <p v-if="config.hasKey" class="mb-3 flex flex-wrap items-center gap-3 text-sm text-fg-muted">
        <span>
          Chave cadastrada, terminada em <span class="font-mono">…{{ config.keyHint }}</span>
        </span>
        <BaseButton variant="link-danger" size="sm" @click="apply(() => api('ai:clearKey'))">
          Remover
        </BaseButton>
      </p>
      <form class="flex flex-wrap items-start gap-3" @submit.prevent="saveKey">
        <BaseField
          :label="config.hasKey ? 'Trocar a chave' : 'Chave'"
          class="min-w-60 flex-1"
          :error="keyProblem"
          hint="Fica cifrada no servidor e não volta a ser mostrada."
        >
          <BaseInput v-model="key" type="password" class="font-mono" autocomplete="off" />
        </BaseField>
        <BaseButton
          type="submit"
          variant="primary"
          class="mt-5"
          :disabled="key.trim() === ''"
          :loading="savingKey"
        >
          Conferir e salvar
        </BaseButton>
      </form>
      <p class="mt-3 text-xs text-fg-subtle">
        Ainda não tem?
        <a
          class="text-accent hover:underline"
          href="https://vercel.com/docs/ai-gateway"
          target="_blank"
          rel="noopener noreferrer"
          >Veja como criar uma chave</a
        >.
      </p>
    </BaseCard>

    <BaseCard padding="lg">
      <BaseCheckbox
        :model-value="config.enabled"
        label="Ativar o assistente"
        description="Conversas enviam dados do prontuário ao provedor do modelo escolhido, pela Vercel. Cada paciente pede uma autorização própria. O resto do Baremo funciona sem IA."
        @update:model-value="apply(() => api('ai:setEnabled', { enabled: $event === true }))"
      />
    </BaseCard>

    <BaseCard padding="lg">
      <SectionHeader title="Modelos e limite" size="sm" class="mb-3" />
      <div class="grid gap-4 sm:grid-cols-2">
        <BaseField label="Assistente e importação" hint="Dá para trocar em cada conversa.">
          <ModelPicker
            kind="chat"
            :model-value="config.model"
            @update:model-value="apply(() => api('ai:setModel', { model: $event }))"
          />
        </BaseField>
        <BaseField
          label="Transcrição de áudio"
          :hint="
            config.transcriptionMode === 'simulada'
              ? 'Modo de teste ligado neste servidor: o texto é fictício.'
              : 'Só modelos que separam quem está falando.'
          "
        >
          <ModelPicker
            kind="transcription"
            :model-value="config.transcriptionModel"
            :disabled="config.transcriptionMode === 'simulada'"
            @update:model-value="apply(() => api('ai:setTranscriptionModel', { model: $event }))"
          />
        </BaseField>
        <BaseField label="Limite mensal de tokens" hint="Protege contra gasto inesperado.">
          <BaseInput
            :model-value="config.monthlyTokenBudget"
            type="number"
            min="0"
            step="100000"
            class="tabular"
            @change="
              apply(() =>
                api('ai:setBudget', {
                  monthlyTokenBudget: Number(($event.target as HTMLInputElement).value)
                })
              )
            "
          />
        </BaseField>
        <div>
          <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">
            Uso neste mês
          </p>
          <BaseProgress
            :value="budgetPercent"
            :tone="budgetPercent >= 100 ? 'danger' : 'accent'"
            label="Uso do limite mensal"
          />
          <p class="tabular mt-1 text-xs text-fg-subtle">
            {{ config.tokensUsedThisMonth.toLocaleString('pt-BR') }} de
            {{ config.monthlyTokenBudget.toLocaleString('pt-BR') }}
          </p>
          <p v-if="budgetPercent >= 100" class="mt-1 text-xs text-danger">
            Limite atingido. Aumente-o para continuar.
          </p>
        </div>
      </div>
    </BaseCard>

    <BaseCard padding="lg">
      <BaseCheckbox
        :model-value="config.pseudonymize"
        label="Trocar dados pessoais antes de enviar (recomendado)"
        @update:model-value="
          $event === true
            ? apply(() => api('ai:setPseudonymize', { enabled: true, confirmed: true }))
            : (pseudonymizeOpen = true)
        "
      >
        <template #description>
          O nome vira iniciais, o nascimento vira idade, e responsável, escola, endereço e contatos
          saem. Nos documentos, o assistente escreve
          <span class="font-mono">{{ NAME_TOKEN }}</span> e o Baremo coloca o nome depois. Vale para
          o cadastro; texto de arquivos, documentos e transcrições pode conter nomes.
        </template>
      </BaseCheckbox>
    </BaseCard>

    <SkillsPanel />
    <KnowledgeBasePanel />

    <ConfirmDialog
      v-model:open="pseudonymizeOpen"
      title="Enviar dados pessoais à IA"
      message="O nome completo, a data de nascimento e os contatos do paciente passam a ser enviados ao provedor de IA. Esta escolha fica registrada."
      confirm-label="Enviar mesmo assim"
      @confirm="
        () => {
          pseudonymizeOpen = false
          void apply(() => api('ai:setPseudonymize', { enabled: false, confirmed: true }))
        }
      "
    />
    <BaseAlert v-if="!config.pseudonymize" tone="warn" size="sm">
      Os dados pessoais dos pacientes estão sendo enviados à IA.
    </BaseAlert>
  </section>
</template>
