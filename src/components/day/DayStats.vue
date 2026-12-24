<script setup lang="ts">
defineProps<{ city: string }>()
</script>

<template>
  <div class="flex min-w-0 items-center gap-2 mt-2">
    <font-awesome-icon icon="city" class="text-white text-2xl shrink-0" />
    <span class="text-xl min-w-0 break-words">{{ city }}</span>
  </div>
</template>
