<script setup lang="ts">
/** Teste novo numa página só: dados, subtestes e faixas, gravados juntos. */
import { computed, ref, watch } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import { rangeIssues, toDrafts } from '../util/ranges'
import type { RangeRow } from '../util/ranges'
import BaseButton from './BaseButton.vue'
import BaseField from './BaseField.vue'
import BaseInput from './BaseInput.vue'
import BaseSelect from './BaseSelect.vue'
import BaseTextarea from './BaseTextarea.vue'
import FunctionSelect from './FunctionSelect.vue'
import RangeTable from './RangeTable.vue'
import SectionHeader from './SectionHeader.vue'
import { SCORE_TYPES, SCORE_TYPE_DOMAINS } from '@shared/domain/score-types'
import type { ScoreType } from '@shared/domain/score-types'
import { SCORE_TYPE_LABELS } from '@shared/labels'

const emit = defineEmits<{ created: [id: string]; cancel: [] }>()
const appStore = useAppStore()
const catalog = useCatalogStore()

const form = ref({
  name: '',
  acronym: '',
  cognitiveFunctionId: null as string | null,
  minAgeYears: '' as number | '',
  maxAgeYears: '' as number | '',
  reference: '',
  subtests: ''
})
const scoreType = ref<ScoreType>('percentile')
const rows = ref<RangeRow[]>([])
const inverted = ref(false)
const saving = ref(false)
const scoreTypes = SCORE_TYPES.filter((type) => SCORE_TYPE_DOMAINS[type].autoClassify)

const subtests = computed(() =>
  form.value.subtests
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
)
const duplicated = computed(() => {
  const names = subtests.value.map((name) => name.toLocaleLowerCase('pt-BR'))
  return subtests.value.find((_, index) => names.indexOf(names[index]!) !== index) ?? null
})
const canSave = computed(
  () =>
    form.value.name.trim() !== '' &&
    duplicated.value === null &&
    rows.value.every((row) => row.classificationName.trim() !== '') &&
    rangeIssues(rows.value, scoreType.value).length === 0
)

// Limites de um escore não fazem sentido em outro.
watch(scoreType, () => (rows.value = []))

async function save(): Promise<void> {
  saving.value = true
  try {
    const created = await api('instruments:createFull', {
      input: {
        parentId: null,
        name: form.value.name.trim(),
        acronym: form.value.acronym.trim() || null,
        cognitiveFunctionId: form.value.cognitiveFunctionId,
        secondaryFunctionIds: [],
        minAgeYears: form.value.minAgeYears === '' ? null : Number(form.value.minAgeYears),
        maxAgeYears: form.value.maxAgeYears === '' ? null : Number(form.value.maxAgeYears),
        reference: form.value.reference.trim() || null,
        order: catalog.instruments.filter((node) => node.parentId === null).length
      },
      subtests: subtests.value,
      scoreType: rows.value.length > 0 ? scoreType.value : null,
      ranges: toDrafts(rows.value, inverted.value)
    })
    await catalog.load(true)
    appStore.notify('success', `${created.name} criado.`)
    emit('created', created.id)
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="space-y-6 p-5" @submit.prevent="save">
    <SectionHeader title="Novo teste" />

    <div class="grid gap-4 sm:grid-cols-4">
      <BaseField label="Nome" class="sm:col-span-3">
        <BaseInput v-model="form.name" required maxlength="200" />
      </BaseField>
      <BaseField label="Sigla">
        <BaseInput v-model="form.acronym" maxlength="200" />
      </BaseField>
      <BaseField label="Função avaliada" class="sm:col-span-2">
        <FunctionSelect v-model="form.cognitiveFunctionId" />
      </BaseField>
      <BaseField label="Idade mínima">
        <BaseInput v-model="form.minAgeYears" type="number" min="0" max="120" />
      </BaseField>
      <BaseField label="Idade máxima">
        <BaseInput v-model="form.maxAgeYears" type="number" min="0" max="120" />
      </BaseField>
      <BaseField
        label="Subtestes"
        class="sm:col-span-2"
        :hint="
          subtests.length === 0
            ? 'Um por linha. Deixe vazio se o teste não tem subtestes.'
            : `${subtests.length} subteste(s), com a mesma função do teste.`
        "
        :error="duplicated === null ? null : `“${duplicated}” está repetido.`"
      >
        <BaseTextarea v-model="form.subtests" rows="5" placeholder="Semelhanças&#10;Vocabulário" />
      </BaseField>
      <BaseField label="Referência" class="sm:col-span-2" hint="Manual, edição e normas usadas.">
        <BaseTextarea v-model="form.reference" rows="5" />
      </BaseField>
    </div>

    <section class="space-y-4 border-t border-line pt-5">
      <SectionHeader
        title="Faixas de classificação"
        description="Valem para o teste e para todos os subtestes. Você pode completar depois."
      />
      <BaseField label="Tipo de escore" class="max-w-72">
        <BaseSelect v-model="scoreType">
          <option v-for="type in scoreTypes" :key="type" :value="type">
            {{ SCORE_TYPE_LABELS[type] }}
          </option>
        </BaseSelect>
      </BaseField>
      <RangeTable
        v-model:rows="rows"
        v-model:inverted="inverted"
        :score-type="scoreType"
        :colors="catalog.colors"
      />
    </section>

    <div class="flex justify-end gap-2 border-t border-line pt-4">
      <BaseButton variant="ghost" @click="emit('cancel')">Cancelar</BaseButton>
      <BaseButton variant="primary" type="submit" :loading="saving" :disabled="!canSave">
        Criar teste
      </BaseButton>
    </div>
  </form>
</template>
