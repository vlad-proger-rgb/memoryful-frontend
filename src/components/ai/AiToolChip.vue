<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import BoxyLoader from '@/components/ui/BoxyLoader.vue'
import CollapseTransition from '@/components/ui/CollapseTransition.vue'
import type { ToolPart } from '@/types/chat'

const props = defineProps<{
  tool: ToolPart
  streaming?: boolean
}>()

const isOpen = ref(false)
const detailsId = useId()

const status = computed(() => {
  if (props.tool.running) return props.streaming ? 'running' : 'unfinished'
  return props.tool.failed ? 'failed' : 'done'
})

/** "get_day_by_timestamp" -> "Get day by timestamp" */
const label = computed(() => {
  const words = props.tool.name.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
})

const args = computed(() =>
  Object.keys(props.tool.args).length ? JSON.stringify(props.tool.args, null, 2) : '',
)

const result = computed(() => {
  if (!props.tool.result) return ''
  try {
    return JSON.stringify(JSON.parse(props.tool.result), null, 2)
  } catch {
    return props.tool.result
  }
})

const resultNote = computed(
  () =>
    ({
      running: 'Still running.',
      unfinished: 'The reply stopped before this tool finished.',
      failed: 'This tool failed.',
      done:
        props.tool.result === ''
          ? 'The tool returned nothing.'
          : "Results aren't saved, so this one is no longer available.",
    })[status.value],
)
</script>

<template>
  <div class="overflow-hidden rounded-xl border border-white/5 bg-white/[0.04]">
    <button
      type="button"
      class="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-2.5 py-1.5 text-left transition-colors hover:bg-white/5 md:min-h-0"
      :aria-expanded="isOpen"
      :aria-controls="detailsId"
      @click="isOpen = !isOpen"
    >
      <BoxyLoader
        v-if="status === 'running'"
        variant="squares"
        :size="26"
        color-from="#6366f1"
        color-to="#d946ef"
        :label="`Running ${label}`"
      />
      <span
        v-else-if="status === 'done'"
        class="flex size-[26px] shrink-0 items-center justify-center rounded-lg bg-emerald-400/15"
      >
        <font-awesome-icon icon="check" class="text-xs text-emerald-300" />
      </span>
      <span
        v-else
        class="flex size-[26px] shrink-0 items-center justify-center rounded-lg bg-rose-400/15"
      >
        <font-awesome-icon icon="xmark" class="text-xs text-rose-300" />
      </span>
      <span class="min-w-0 flex-1 text-[13px] font-medium text-white/75">
        {{ label }}
        <span v-if="status === 'failed'" class="text-rose-300">failed</span>
        <span v-else-if="status === 'unfinished'" class="text-rose-300">didn't finish</span>
      </span>
      <font-awesome-icon
        icon="chevron-down"
        class="shrink-0 text-xs text-white/40 transition-transform duration-200"
        :class="{ 'rotate-180': isOpen }"
      />
    </button>

    <CollapseTransition>
      <div v-if="isOpen" :id="detailsId" class="overflow-hidden text-xs text-white/60">
        <div class="space-y-2 border-t border-white/5 px-2.5 py-2">
          <p class="font-medium text-white/75">Arguments</p>
          <pre v-if="args" class="whitespace-pre-wrap break-words">{{ args }}</pre>
          <p v-else>None</p>
          <p class="font-medium text-white/75">Result</p>
          <pre
            v-if="result"
            tabindex="0"
            class="max-h-60 overflow-y-auto whitespace-pre-wrap break-words"
            >{{ result }}</pre
          >
          <p v-else>{{ resultNote }}</p>
        </div>
      </div>
    </CollapseTransition>
  </div>
</template>
