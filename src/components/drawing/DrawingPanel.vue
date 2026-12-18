<script setup lang="ts">
import type { NodeData } from '@/stores/nodes'
import { computed } from 'vue'
import DrawingSheet from './DrawingSheet.vue'
import { mapNodes } from './mapper'

const props = defineProps<{ nodes: NodeData[] }>()

const data = computed(() => mapNodes(props.nodes))
</script>

<template>
  <DrawingSheet :data="data" />
</template>
