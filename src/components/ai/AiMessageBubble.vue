<script setup lang="ts">
import { computed } from 'vue'
import BoxyLoader from '@/components/ui/BoxyLoader.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import type { ChatMessage } from '@/types/chat'
import { renderMarkdown } from '@/utils/markdown'
import AiToolChip from './AiToolChip.vue'

const props = defineProps<{
  message: ChatMessage
}>()

const isUser = computed(() => props.message.role === 'user')
const text = computed(() =>
  props.message.parts.flatMap((part) => (part.type === 'text' ? part.text : [])).join('\n\n'),
)
// Some models stream only blank lines before a tool call.
const visibleParts = computed(() =>
  props.message.parts.filter((part) => part.type === 'tool' || part.text.trim()),
)
// Dots fill the wait for text. A running tool has its own loader, so they'd only
// be noise next to it.
const showThinking = computed(
  () =>
    props.message.streaming &&
    visibleParts.value[visibleParts.value.length - 1]?.type !== 'text' &&
    !visibleParts.value.some((part) => part.type === 'tool' && part.running),
)

const timeLabel = computed(() => {
  if (!props.message.createdAt) return ''
  const date = new Date(props.message.createdAt)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
})
</script>

<template>
  <div class="group flex w-full" :class="isUser ? 'justify-end' : 'justify-start'">
    <div
      class="relative max-w-[85%] rounded-2xl px-4 py-3 backdrop-blur-md"
      :class="
        isUser
          ? 'bg-gradient-to-br from-white/20 to-white/10 border border-white/10 rounded-br-md'
          : 'bg-gradient-to-br from-indigo-500/20 via-slate-900/50 to-fuchsia-500/15 border border-indigo-300/10 rounded-bl-md shadow-lg shadow-indigo-950/30'
      "
    >
      <div
        v-if="!isUser"
        class="flex items-center gap-1.5 mb-1.5 text-[11px] font-medium text-fuchsia-300/90"
      >
        <font-awesome-icon icon="wand-magic-sparkles" class="text-[10px]" />
        MemoryfulAI
      </div>

      <div v-if="isUser" class="text-sm text-white whitespace-pre-wrap break-words leading-relaxed">
        {{ text }}
      </div>
      <div v-else class="space-y-2.5">
        <template v-for="(part, i) in visibleParts" :key="i">
          <AiToolChip v-if="part.type === 'tool'" :tool="part" :streaming="message.streaming" />
          <div
            v-else
            class="prose prose-invert prose-sm max-w-none text-white/90 leading-relaxed"
            v-html="renderMarkdown(part.text)"
          />
        </template>
        <BoxyLoader
          v-if="showThinking"
          variant="bars"
          :size="34"
          color-from="hsl(223,90%,55%)"
          color-to="hsl(283,90%,55%)"
          label="MemoryfulAI is thinking"
        />
        <p
          v-if="message.status === 'failed'"
          class="flex items-start gap-1.5 text-xs text-rose-300"
        >
          <font-awesome-icon icon="triangle-exclamation" class="mt-0.5 shrink-0 text-[11px]" />
          {{ message.stopReason ?? 'This reply stopped early.' }}
        </p>
      </div>

      <div
        v-if="timeLabel"
        class="mt-1.5 text-[10px] tabular-nums text-white/35"
        :class="isUser ? 'text-right' : 'text-left'"
      >
        {{ timeLabel }}
      </div>

      <CopyButton
        :text="text"
        label="Copy message"
        size="sm"
        class="absolute -bottom-2.5 opacity-0 group-hover:opacity-100 focus:opacity-100 touch:opacity-100 backdrop-blur-md border border-white/10"
        :class="isUser ? 'left-2' : 'right-2'"
      />
    </div>
  </div>
</template>
