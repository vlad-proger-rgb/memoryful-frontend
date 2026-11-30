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

  const resetsOn = computed(() =>
    usage.value
      ? new Date(usage.value.resetsAt).toLocaleDateString(undefined, {
          month: 'long',
          day: 'numeric',
          timeZone: 'UTC',
        })
      : '',
  )

  const overBudgetMessage = computed(
    () => `You've used this month's AI budget. It resets on ${resetsOn.value}.`,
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

  return { usage, failed, isLoading, isOverBudget, resetsOn, overBudgetMessage, fetchUsage }
})

export default useAiUsageStore
