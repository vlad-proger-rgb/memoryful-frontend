<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'

import { useAiUsageStore } from '@/stores/aiUsage'

const aiUsageStore = useAiUsageStore()
const { usage, failed, isLoading } = storeToRefs(aiUsageStore)

onMounted(aiUsageStore.fetchUsage)

const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' })

const percent = computed(() => {
  if (!usage.value || usage.value.budgetUsd <= 0) return 0
  return Math.min(100, (usage.value.spentUsd / usage.value.budgetUsd) * 100)
})

const resetsOn = computed(() =>
  usage.value
    ? new Date(usage.value.resetsAt).toLocaleDateString(undefined, {
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
    : '',
)

const barColor = computed(() => {
  if (percent.value >= 100) return 'bg-red-400'
  if (percent.value >= 80) return 'bg-amber-300'
  return 'bg-white/80'
})
</script>

<template>
  <section class="backdrop-blur-[17.5px] bg-white/10 rounded-2xl p-4 flex flex-col gap-3">
    <div class="flex items-center justify-between gap-2">
      <p class="font-semibold">Monthly AI usage</p>
      <div class="flex items-center gap-1">
        <span v-if="usage" class="text-xs rounded-full bg-white/15 px-2 py-0.5 capitalize">
          {{ usage.plan }} plan
        </span>
        <button
          type="button"
          class="size-11 -my-3 -mr-3 flex items-center justify-center rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
          :disabled="isLoading"
          aria-label="Refresh AI usage"
          title="Refresh"
          @click="aiUsageStore.fetchUsage"
        >
          <font-awesome-icon icon="rotate" :spin="isLoading" />
        </button>
      </div>
    </div>

    <p v-if="failed && !usage" class="text-sm opacity-80">Couldn't load your usage right now.</p>

    <template v-else-if="usage">
      <div
        class="h-2 rounded-full bg-white/15 overflow-hidden"
        role="progressbar"
        :aria-valuenow="Math.round(percent)"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-label="Share of this month's AI budget used"
      >
        <div class="h-full rounded-full" :class="barColor" :style="{ width: `${percent}%` }" />
      </div>

      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <span>
          {{ usd.format(usage.spentUsd) }}
          <span class="opacity-70">of {{ usd.format(usage.budgetUsd) }} used</span>
        </span>
        <span class="text-xs opacity-70">Resets on {{ resetsOn }}</span>
      </div>

      <p v-if="failed" class="text-xs opacity-80">Couldn't refresh; showing the last numbers.</p>

      <p v-if="percent >= 100" class="text-xs opacity-80">
        AI chats, insights and digests are paused until the budget resets. Your journal works as
        usual.
      </p>
    </template>

    <div v-else class="h-2 rounded-full bg-white/10 animate-pulse" />
  </section>
</template>
