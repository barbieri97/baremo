import { computed } from 'vue'
import type { WritableComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/** Aba aberta guardada no endereço: sobrevive a recarregar e ao botão Voltar. */
export function useQueryTab<T extends string>(
  values: () => readonly T[],
  fallback: T
): WritableComputedRef<T> {
  const route = useRoute()
  const router = useRouter()
  return computed({
    get: () => values().find((value) => value === route.query['aba']) ?? fallback,
    set: (value) =>
      void router.replace({
        query: { ...route.query, aba: value === fallback ? undefined : value }
      })
  })
}
