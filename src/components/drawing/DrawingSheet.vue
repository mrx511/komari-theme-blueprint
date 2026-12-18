<script setup lang="ts">
import type { DrawingData } from './types'
import { ref } from 'vue'
import DrawingGa from './DrawingGa.vue'
import DrawingSchedule from './DrawingSchedule.vue'
import DrawingTitleBlock from './DrawingTitleBlock.vue'
import DrawingZoneSheet from './DrawingZoneSheet.vue'
import './drawing.css'

const props = defineProps<{ data: DrawingData }>()

const drilledZone = ref<string | null>(null)

const today = new Date().toISOString().slice(0, 10)

const multiZone = () => props.data.zones.length > 1

function onDrill(zone: string) {
  drilledZone.value = zone
}

/** 分区图/设备表点击：滚动到设备表对应行并短暂高亮 */
function onOpen(uuid: string) {
  const row = document.querySelector<HTMLElement>(`table.dw-sched tbody tr[data-host="${uuid}"]`)
  if (!row)
    return
  row.scrollIntoView({ behavior: 'smooth', block: 'center' })
  row.classList.add('dw-focus')
  window.setTimeout(() => row.classList.remove('dw-focus'), 1800)
}
</script>

<template>
  <div class="dw-root">
    <div class="dw-ref t" style="left:25%">
      B
    </div>
    <div class="dw-ref t" style="left:50%">
      C
    </div>
    <div class="dw-ref t" style="left:75%">
      D
    </div>
    <div class="dw-ref b" style="left:25%">
      B
    </div>
    <div class="dw-ref b" style="left:50%">
      C
    </div>
    <div class="dw-ref b" style="left:75%">
      D
    </div>
    <div class="dw-ref l" style="top:25%">
      2
    </div>
    <div class="dw-ref l" style="top:50%">
      3
    </div>
    <div class="dw-ref l" style="top:75%">
      4
    </div>
    <div class="dw-ref r" style="top:25%">
      2
    </div>
    <div class="dw-ref r" style="top:50%">
      3
    </div>
    <div class="dw-ref r" style="top:75%">
      4
    </div>

    <header>
      <div class="dw-head-l">
        <h1>基础设施蓝图</h1>
        <div class="dw-sub">
          KOMARI INFRASTRUCTURE · 服务器监控总图
        </div>
      </div>
      <div class="dw-head-r">
        图号 <b>KOM-26-001</b> · 版本 <b>C</b> · {{ today }}<br>
        比例 1:1 · 单位 % / ms
      </div>
    </header>

    <div class="dw-sect">
      <span class="dw-no">DWG-01</span><h2>拓扑总图</h2><span class="dw-rule" />
    </div>
    <DrawingGa :data="data" @drill="onDrill" />

    <template v-if="multiZone()">
      <div class="dw-sect">
        <span class="dw-no">DWG-01-01…</span><h2>分区图</h2><span class="dw-rule" /><span class="dw-sub" style="letter-spacing:.1em">点击总图分区下钻 · 异常分区默认展开</span>
      </div>
      <DrawingZoneSheet :data="data" :drilled-zone="drilledZone" @open="onOpen" />
    </template>

    <div class="dw-sect">
      <span class="dw-no">DWG-02</span><h2>设备表</h2><span class="dw-rule" />
    </div>
    <DrawingSchedule :data="data" @open="onOpen" />

    <DrawingTitleBlock :data="data" />

    <div class="dw-fine">
      <span>—— 本图纸由 Komari Monitor 自动绘制</span>
      <span>线断,即机失联</span>
    </div>
  </div>
</template>
