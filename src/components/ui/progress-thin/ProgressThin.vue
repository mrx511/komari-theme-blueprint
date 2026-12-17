<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { cn } from '@/lib/utils'

interface Props {
  percentage?: number
  status?: 'default' | 'success' | 'warning' | 'error' | 'info'
  height?: number | string
  class?: HTMLAttributes['class']
}

const props = withDefaults(defineProps<Props>(), {
  percentage: 0,
  status: 'default',
  height: 4,
})

const clamped = computed(() => Math.max(0, Math.min(100, Number(props.percentage) || 0)))

/* 极细进度线：容器留出端点刻度的高度，线本身恒定 2px，不随 height 变粗 */
const heightStyle = computed(() => ({
  height: typeof props.height === 'number' ? `${Math.max(props.height, 7)}px` : props.height,
}))

const statusClass = computed(() => {
  switch (props.status) {
    case 'success': return 'bg-success'
    case 'warning': return 'bg-warning'
    case 'error': return 'bg-destructive'
    case 'info': return 'bg-info'
    default: return 'bg-[var(--obs-gold)]' // 进度线随配色强调色走
  }
})
</script>

<template>
  <div :class="cn('relative w-full', props.class)" :style="heightStyle">
    <div class="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-[var(--track)]" />
    <div
      class="absolute left-0 top-1/2 h-[2px] -translate-y-1/2 transition-[width] duration-300 ease-out"
      :class="statusClass"
      :style="{ width: `${clamped}%` }"
    >
      <span
        v-if="clamped > 0"
        class="absolute right-0 top-1/2 h-[7px] w-[2px] -translate-y-1/2"
        :class="statusClass"
      />
    </div>
  </div>
</template>
