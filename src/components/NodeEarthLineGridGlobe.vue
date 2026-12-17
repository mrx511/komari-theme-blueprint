<script setup lang="ts">
import type { NodeData } from '@/stores/nodes'
import type { GlobePoint } from '@/utils/lineGlobe'
import { useDocumentVisibility, useElementVisibility, useRafFn } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { esc } from '@/components/blueprint/svg'
import { useNodeGeoClusters } from '@/composables/useNodeGeoClusters'
import { WORLD_OUTLINES } from '@/data/world-outlines'
import { useAppStore } from '@/stores/app'
import { aggregateGlobeRegions, arcSamples, backbonePairs, regionCountText, regionStatusColor } from '@/utils/globeRegions'
import { coastPath, formatViewportStatus, layoutLabels, meridianPaths, ortho, parallelPaths, projectNode, scanArcPoints } from '@/utils/lineGlobe'

const props = defineProps<{ nodes?: NodeData[] }>()
const appStore = useAppStore()

const containerRef = ref<HTMLDivElement>()
const documentVisibility = useDocumentVisibility()
const elementVisible = useElementVisibility(containerRef)
const shouldRender = computed(() => documentVisibility.value === 'visible' && elementVisible.value)
const shouldAutoRotate = computed(() => !appStore.stopEarth)

const VIEW_W = 500
const VIEW_H = 272
const CX = 250
const CY = 130
const R = 130

/** 初始视角：面向亚洲（东经 100，北纬 20） */
const INITIAL_LON = 100
const INITIAL_LAT = 18
const globeLon = ref(INITIAL_LON)
const globeLat = ref(INITIAL_LAT)
const isDragging = ref(false)
let lastPointerX = 0
let lastPointerY = 0

const clampLat = (v: number) => Math.min(65, Math.max(-65, v))
const wrapLon = (v: number) => ((v + 540) % 360) - 180

/** 视场状态栏（拖拽实时刷新） */
const viewportStatus = computed(() => formatViewportStatus(globeLon.value, globeLat.value))

const { regionClusters } = useNodeGeoClusters({ nodes: () => props.nodes })

// 与点阵地球同一口径：按地区聚合，芯片写小旗+地区名+节点数+状态点
const globeRegions = computed(() => aggregateGlobeRegions(regionClusters.value))

/** SVG 里量不了文字，按字宽估芯片宽（中文 12、其余 6.5） */
function textWidth(text: string): number {
  return Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2E7F ? 12 : 6.5), 0)
}

const svg = computed(() => {
  const color = appStore.isDark
    ? { coast: 'var(--globe-coast)', grid: 'var(--globe-grid)', rim: 'var(--globe-rim)', point: 'var(--globe-point)', text: 'var(--globe-text)' }
    : { coast: 'var(--globe-coast)', grid: 'var(--globe-grid)', rim: 'var(--globe-rim)', point: 'var(--globe-point)', text: 'var(--globe-text)' }
  const s: string[] = []

  // 球面渐变（吃主题令牌，配色切换时球体色相一起换）
  s.push(`<defs><radialGradient id="datum-globe-sphere" cx="35%" cy="30%" r="80%"><stop offset="0%" stop-color="var(--globe-sphere-highlight)"/><stop offset="55%" stop-color="var(--globe-sphere)"/><stop offset="100%" stop-color="var(--globe-sphere-edge)"/></radialGradient></defs>`)
  s.push(`<circle cx="${CX}" cy="${CY}" r="${R}" fill="url(#datum-globe-sphere)"/>`)
  // 球体轮廓（外圈）
  s.push(`<circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="${color.rim}" stroke-width="1.5"/>`)
  // 内部淡轮
  s.push(`<circle cx="${CX}" cy="${CY}" r="${R - 2}" fill="none" stroke="${color.grid}" stroke-width="0.75"/>`)

  // 经纬网格
  for (const d of meridianPaths(globeLon.value, globeLat.value, CX, CY, R, 30))
    s.push(`<path d="${d}" fill="none" stroke="${color.grid}" stroke-width="0.6"/>`)
  for (const d of parallelPaths(globeLon.value, globeLat.value, CX, CY, R, 30))
    s.push(`<path d="${d}" fill="none" stroke="${color.grid}" stroke-width="0.6"/>`)

  // 海岸线（面向大陆）
  for (const polygon of WORLD_OUTLINES)
    s.push(`<path d="${coastPath(polygon, globeLon.value, globeLat.value, CX, CY, R)}" fill="none" stroke="${color.coast}" stroke-width="1.1" stroke-linejoin="round" opacity="0.9"/>`)

  // 飞线：大圆虚线弧（跟随配色强调色），抬升过的弧在球缘后还能露一小段
  for (const [from, to] of backbonePairs(globeRegions.value)) {
    let d = ''
    let pen = false
    for (const sample of arcSamples(from.coord, to.coord, 40)) {
      const p = ortho(sample.coord[1], sample.coord[0], globeLon.value, globeLat.value, CX, CY, R)
      if (p.z + sample.lift * 0.85 <= 0.02) {
        pen = false
        continue
      }
      const x = CX + (p.x - CX) * (1 + sample.lift)
      const y = CY + (p.y - CY) * (1 + sample.lift)
      d += pen ? `L${x.toFixed(1)} ${y.toFixed(1)}` : `M${x.toFixed(1)} ${y.toFixed(1)}`
      pen = true
    }
    if (d)
      s.push(`<path d="${d}" fill="none" stroke="var(--obs-gold)" stroke-width="1.1" stroke-dasharray="2.5 3.5" stroke-linecap="round" opacity="0.55"/>`)
  }

  // 地区节点标记：状态点全画，芯片至多 10 枚（节点多的先标），左右堆叠避让
  const pts: Array<{ region: typeof globeRegions.value[number], point: GlobePoint }> = []
  for (const region of globeRegions.value) {
    const p = projectNode(region.coord, globeLon.value, globeLat.value, CX, CY, R)
    if (p)
      pts.push({ region, point: p })
  }
  for (const { region, point } of pts) {
    const fade = Math.min(1, Math.max(0, (point.z - 0.02) * 3.5)).toFixed(2)
    s.push(`<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="7" fill="${regionStatusColor(region)}" opacity="${(Number(fade) * 0.16).toFixed(2)}"/>`)
    s.push(`<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.4" fill="${regionStatusColor(region)}" stroke="var(--card)" stroke-width="1.4" opacity="${fade}"/>`)
  }

  if (pts.length) {
    const labelled = [...pts].sort((a, b) => b.region.servers - a.region.servers).slice(0, 10)
    const byCode = new Map(labelled.map(item => [item.region.code, item.region]))
    const rows = layoutLabels(labelled.map(item => ({
      id: item.region.code,
      name: item.region.name,
      point: item.point,
      side: item.point.x < CX ? 'left' as const : 'right' as const,
    })), CX, CY, R)

    for (const row of rows) {
      const region = byCode.get(row.id)!
      const fade = Math.min(1, Math.max(0, (row.z - 0.02) * 3.5))
      const count = regionCountText(region)
      const nameW = textWidth(region.name)
      const chipW = 5 + 17 + 5 + nameW + 5 + count.length * 7 + 5 + 6 + 8
      const chipX = Math.max(3, Math.min(VIEW_W - 3 - chipW, row.side === 'left' ? row.anchorX - chipW : row.anchorX))
      const chipY = row.textY - 11
      // 每行一个 callout 分组：折线引线 + 小旗芯片（hover 联动高亮）
      s.push(`<g class="globe-callout" opacity="${fade.toFixed(2)}">`)
      s.push(`<polyline points="${row.dotX.toFixed(1)},${row.dotY.toFixed(1)} ${row.bendX},${row.dotY.toFixed(1)} ${row.anchorX},${row.textY}" fill="none" stroke="${color.coast}" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.75"/>`)
      s.push(`<clipPath id="datum-flag-${region.code}"><rect x="${(chipX + 5).toFixed(1)}" y="${chipY + 5}" width="17" height="12" rx="2.5"/></clipPath>`)
      s.push(`<rect x="${chipX.toFixed(1)}" y="${chipY}" width="${chipW.toFixed(1)}" height="22" rx="7" fill="var(--card)" stroke="var(--obs-line)"/>`)
      s.push(`<image href="/images/flags/${region.code}.svg" x="${(chipX + 5).toFixed(1)}" y="${chipY + 5}" width="17" height="12" preserveAspectRatio="xMidYMid slice" clip-path="url(#datum-flag-${region.code})"/>`)
      s.push(`<text x="${(chipX + 27).toFixed(1)}" y="${chipY + 15.5}" font-size="12" font-weight="650" fill="var(--obs-ink)">${esc(region.name)}<tspan dx="5" font-weight="650" fill="var(--obs-gold)">${esc(count)}</tspan></text>`)
      s.push(`<circle cx="${(chipX + chipW - 11).toFixed(1)}" cy="${chipY + 11}" r="3" fill="${regionStatusColor(region)}"/>`)
      s.push(`</g>`)
    }
  }

  // 状态栏（组件内底部居中 + 基线分割线）
  s.push(`<line x1="${CX - 95}" y1="${VIEW_H - 14}" x2="${CX + 95}" y2="${VIEW_H - 14}" stroke="${color.grid}" stroke-width="0.8"/>`)
  s.push(`<text x="${CX}" y="${VIEW_H - 3}" font-size="9" fill="${color.text}" text-anchor="middle" letter-spacing="1">${esc(viewportStatus.value)}</text>`)

  return s.join('')
})

function onPointerDown(e: PointerEvent) {
  isDragging.value = true
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging.value)
    return
  const dx = e.clientX - lastPointerX
  const dy = e.clientY - lastPointerY
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  globeLon.value = wrapLon(globeLon.value - dx * 0.36)
  globeLat.value = clampLat(globeLat.value + dy * 0.3)
}

function onPointerUp() {
  isDragging.value = false
}

const radarAngle = ref(0)
const radarCanvasRef = ref<HTMLCanvasElement>()
// 雷达弧是「飞线」，跟随主题配色的强调色；球面/海岸/经纬线吃中性墨令牌，不随配色变
const radarRgb = computed<[number, number, number]>(() => {
  const hues = appStore.isDark
    ? { 'warm-gold': [212, 175, 106], 'cyanotype': [122, 167, 232], 'emerald': [92, 199, 162], 'amethyst': [179, 154, 224] }
    : { 'warm-gold': [168, 123, 45], 'cyanotype': [36, 86, 166], 'emerald': [20, 122, 90], 'amethyst': [107, 79, 161] }
  return hues[appStore.themePalette] as [number, number, number]
})
const preferReducedMotion = ref(false)

function drawRadar() {
  const canvas = radarCanvasRef.value
  if (!canvas || !shouldRender.value || !appStore.globeRadarEnabled || preferReducedMotion.value)
    return
  const rect = canvas.getBoundingClientRect()
  if (rect.width < 4 || rect.height < 4)
    return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.round(rect.width * dpr)
    canvas.height = Math.round(rect.height * dpr)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, rect.width, rect.height)
  const scale = Math.min(rect.width / VIEW_W, rect.height / VIEW_H)
  const cx = (rect.width - VIEW_W * scale) / 2 + CX * scale
  const cy = (rect.height - VIEW_H * scale) / 2 + CY * scale
  const r = R * scale
  const [red, green, blue] = radarRgb.value
  const theta = radarAngle.value
  // 球面扫描弧族：经线弧经正交投影呈弯曲弧线（背面自动剔除）
  const arcs = scanArcPoints(globeLon.value, globeLat.value, cx, cy, r, theta)
  for (const arc of arcs) {
    ctx.beginPath()
    let pen = false
    for (const pt of arc.pts) {
      if (!pt) {
        pen = false
        continue
      }
      if (pen)
        ctx.lineTo(pt.x, pt.y)
      else ctx.moveTo(pt.x, pt.y)
      pen = true
    }
    ctx.strokeStyle = `rgba(${red}, ${green}, ${blue}, ${arc.alpha.toFixed(3)})`
    ctx.lineWidth = arc.width
    ctx.stroke()
  }
}

const { pause: pauseRadar, resume: resumeRadar } = useRafFn(() => {
  radarAngle.value = (radarAngle.value + 0.011) % (Math.PI * 2)
  drawRadar()
}, { immediate: false })

const { pause: pauseRaf, resume: resumeRaf } = useRafFn(() => {
  if (!shouldRender.value)
    return
  if (!isDragging.value && shouldAutoRotate.value)
    globeLon.value = wrapLon(globeLon.value + 0.06)
}, { immediate: false })

onMounted(() => {
  preferReducedMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
})

watch(shouldRender, (visible) => {
  if (visible) {
    resumeRaf()
    resumeRadar()
  }
  else {
    pauseRaf()
    pauseRadar()
  }
}, { immediate: true })

onBeforeUnmount(() => {
  pauseRaf()
  pauseRadar()
})
</script>

<template>
  <div ref="containerRef" class="line-globe-host relative h-full w-full min-h-54 select-none touch-none">
    <svg
      :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
      class="line-globe-svg absolute inset-0 h-full w-full"
      role="img"
      aria-label="线状图纸地球"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      v-html="svg"
    />
    <canvas
      ref="radarCanvasRef"
      class="radar-canvas pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    />
  </div>
</template>

<style scoped>
.line-globe-svg {
  contain: layout paint;
  cursor: grab;
  transition: opacity 0.45s ease;
}
.line-globe-svg:active {
  cursor: grabbing;
}
</style>
