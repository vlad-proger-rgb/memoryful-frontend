import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import { aiUsageApi } from '@/api'
import type { AiUsage } from '@/types/ai'

export const useAiUsageStore = defineStore('aiUsage', () => {
  const usage = ref<AiUsage | null>(null)
  const failed = ref(false)
  const isLoading = ref(false)
  let inFlight: Promise<void> | null = null

  const isOverBudget = computed(
    () => !!usage.value && usage.value.spentUsd >= usage.value.budgetUsd,
  )

  function fetchUsage() {
    isLoading.value = true
    inFlight ??= aiUsageApi
      .getMyUsage()
      .then((res) => {
        usage.value = res.data ?? null
        failed.value = false
      })
      .catch(() => {
        failed.value = true
      })
      .finally(() => {
        inFlight = null
        isLoading.value = false
      })
    return inFlight
  }

  return { usage, failed, isLoading, isOverBudget, fetchUsage }
})

export default useAiUsageStore
