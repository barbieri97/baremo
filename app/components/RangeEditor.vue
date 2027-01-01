<script setup lang="ts">
/**
 * Faixas de um instrumento gravado.
 *
 * Um subteste usa as faixas do teste até alguém personalizar: enquanto herda, a
 * tabela aparece travada e com a origem, porque editar aqui mudaria o pai e os
 * irmãos. Personalizar é um ato explícito, e reversível.
 */
import { computed, ref, watch } from 'vue'
import { api } from '../api'
import { useAppStore } from '../stores/app'
import { useCatalogStore } from '../stores/catalog'
import BaseButton from './BaseButton.vue'
import BaseAlert from './BaseAlert.vue'
import BaseField from './BaseField.vue'
import BaseSelect from './BaseSelect.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import RangeTable from './RangeTable.vue'
import { rangeIssues, toDrafts, toRow } from '../util/ranges'
import type { RangeRow } from '../util/ranges'
import { SCORE_TYPES, SCORE_TYPE_DOMAINS } from '@shared/domain/score-types'
import type { ScoreType } from '@shared/domain/score-types'
import { SCORE_TYPE_LABELS } from '@shared/labels'
import type { Instrument, RangeOrigin } from '@shared/contracts/entities'

const props = defineProps<{ instrument: Instrument }>()

const appStore = useAppStore()
const catalog = useCatalogStore()

/** Tipo mostrado quando o instrumento ainda não tem faixa nenhuma. */
const FALLBACK_SCORE_TYPE: ScoreType = 'percentile'

const scoreType = ref<ScoreType>(FALLBACK_SCORE_TYPE)
const rows = ref<RangeRow[]>([])
const loading = ref(false)
const saving = ref(false)
const configured = ref<ScoreType[]>([])
/** Vale para o conjunto inteiro, não para a linha — daí viver fora de `rows`. */
const inverted = ref(false)
/** Origem das faixas (§4.6): de quem elas vêm e se este instrumento pode herdar. */
const origin = ref<RangeOrigin>({ ownerId: '', ownerName: '', inherited: false, canInherit: false })
const changingSource = ref(false)

/** Escore bruto não recebe classificação automática (§4.5). */
const classifiableTypes = SCORE_TYPES.filter((type) => SCORE_TYPE_DOMAINS[type].autoClassify)

async function load(): Promise<void> {
  loading.value = true
  try {
    configured.value = await api('classifications:listConfigured', {
      instrumentId: props.instrument.id
    })

    const source = await api('classifications:list', {
      instrumentId: props.instrument.id,
      scoreType: scoreType.value
    })
    const existing = source.ranges
    origin.value = {
      ownerId: source.ownerId,
      ownerName: source.ownerName,
      inherited: source.inherited,
      canInherit: source.canInherit
    }

    rows.value = existing.map(toRow)
    inverted.value = existing[0]?.inverted ?? false
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    loading.value = false
  }
}

/**
 * Ao abrir um instrumento, a aba mostra o primeiro tipo de escore que TEM
 * faixas — e só cai no percentil quando não há nenhuma.
 *
 * Abrir sempre no percentil escondia faixas que existem: um instrumento cujo
 * catálogo configura escore padrão e z aparecia com "nenhuma faixa cadastrada",
 * e o único indício do contrário era o ✓ dentro do seletor fechado. Quem acabou
 * de importar um catálogo lê isso como "a importação não trouxe as faixas".
 */
async function openInstrument(): Promise<void> {
  loading.value = true
  try {
    configured.value = await api('classifications:listConfigured', {
      instrumentId: props.instrument.id
    })
  } catch (error) {
    appStore.notifyError(error)
    configured.value = []
  }

  const preferred = classifiableTypes.find((type) => configured.value.includes(type))
  // Trocar o tipo dispara o watch abaixo, que é quem carrega as faixas.
  if (preferred !== undefined && preferred !== scoreType.value) {
    scoreType.value = preferred
    return
  }

  await load()
}

watch(() => props.instrument.id, openInstrument, { immediate: true })
watch(scoreType, load)

async function save(): Promise<void> {
  saving.value = true
  try {
    await api('classifications:save', {
      instrumentId: props.instrument.id,
      scoreType: scoreType.value,
      ranges: toDrafts(rows.value, inverted.value)
    })
    await load()
    appStore.notify(
      'success',
      'Faixas salvas. Resultados já lançados mantêm a classificação com que foram gravados.'
    )
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    saving.value = false
  }
}

/**
 * Outros tipos de escore deste instrumento que TÊM faixas.
 *
 * Sem isso, "nenhuma faixa cadastrada" é ambíguo entre "este instrumento não
 * tem faixas" e "tem, mas em outro tipo de escore" — e é a segunda leitura que
 * o vazio costuma esconder.
 */
const configuredElsewhere = computed(() =>
  classifiableTypes
    .filter((type) => type !== scoreType.value && configured.value.includes(type))
    .map((type) => SCORE_TYPE_LABELS[type])
)

/** Enquanto herda, a tabela é leitura: o cadastro vive no ancestral. */
const locked = computed(() => origin.value.inherited)

const canSave = computed(
  () =>
    !locked.value &&
    rangeIssues(rows.value, scoreType.value).length === 0 &&
    rows.value.every((row) => row.classificationName.trim() !== '')
)

/**
 * Passa a ter faixas próprias, partindo de uma cópia das que vinha herdando.
 *
 * Copiar em vez de começar do zero é o que torna a personalização barata: quase
 * sempre o usuário quer o conjunto do pai com um limite diferente, e não uma
 * tabela nova.
 */
async function detach(): Promise<void> {
  changingSource.value = true
  try {
    await api('classifications:detach', { instrumentId: props.instrument.id })
    await load()
    appStore.notify(
      'success',
      'Faixas copiadas para este instrumento. As alterações daqui em diante não afetam os outros subtestes.'
    )
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    changingSource.value = false
  }
}

const reattachOpen = ref(false)

/** Descarta as faixas próprias e volta a acompanhar o ancestral. */
async function reattach(): Promise<void> {
  reattachOpen.value = false
  changingSource.value = true
  try {
    await api('classifications:reattach', { instrumentId: props.instrument.id })
    await openInstrument()
    appStore.notify('success', 'Este instrumento voltou a herdar as faixas do instrumento pai.')
  } catch (error) {
    appStore.notifyError(error)
  } finally {
    changingSource.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <BaseAlert v-if="origin.inherited" size="sm">
      Este subteste usa as faixas de <strong>{{ origin.ownerName }}</strong>. Mudanças feitas lá
      valem aqui também.
      <template #actions>
        <BaseButton size="sm" :loading="changingSource" @click="detach">Personalizar</BaseButton>
      </template>
    </BaseAlert>
    <div
      v-else-if="origin.canInherit"
      class="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-subtle"
    >
      <p>Este subteste tem faixas próprias.</p>
      <BaseButton
        variant="link-muted"
        size="sm"
        :disabled="changingSource"
        @click="reattachOpen = true"
      >
        Voltar a usar as do teste
      </BaseButton>
    </div>

    <BaseField id="range-score-type" label="Tipo de escore" class="max-w-72">
      <BaseSelect v-model="scoreType">
        <option v-for="type in classifiableTypes" :key="type" :value="type">
          {{ SCORE_TYPE_LABELS[type] }}{{ configured.includes(type) ? ' ✓' : '' }}
        </option>
      </BaseSelect>
    </BaseField>

    <p v-if="loading" class="text-sm text-fg-subtle">Carregando faixas…</p>
    <template v-else>
      <RangeTable
        v-model:rows="rows"
        v-model:inverted="inverted"
        :score-type="scoreType"
        :colors="catalog.colors"
        :disabled="locked"
      />
      <p
        v-if="rows.length === 0 && configuredElsewhere.length > 0"
        class="text-center text-sm text-fg-muted"
      >
        Há faixas em {{ configuredElsewhere.join(', ') }}. Troque o tipo de escore acima.
      </p>
      <div v-if="!locked" class="flex justify-end border-t border-line pt-4">
        <BaseButton variant="primary" :disabled="!canSave" :loading="saving" @click="save">
          Salvar faixas
        </BaseButton>
      </div>
    </template>

    <ConfirmDialog
      v-model:open="reattachOpen"
      title="Voltar a usar as faixas do teste"
      message="As faixas próprias deste subteste serão apagadas. Resultados já lançados não mudam."
      confirm-label="Apagar e voltar"
      @confirm="reattach"
    />
  </div>
</template>
