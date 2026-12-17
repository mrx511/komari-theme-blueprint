<script setup lang="ts">
import type { COBEOptions, Globe } from 'cobe'
import type { ComponentPublicInstance } from 'vue'
import type { NodeData } from '@/stores/nodes'
import {
  useDocumentVisibility,
  useElementSize,
  useElementVisibility,
  useRafFn,
} from '@vueuse/core'
import createGlobe from 'cobe'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useNodeGeoClusters } from '@/composables/useNodeGeoClusters'
import { useAppStore } from '@/stores/app'
import { aggregateGlobeRegions, arcSamples, backbonePairs, regionCountText, regionStatusColor } from '@/utils/globeRegions'

const props = defineProps<{
  nodes?: NodeData[]
}>()
const appStore = useAppStore()

const containerRef = ref<HTMLDivElement>()
const canvasRef = ref<HTMLCanvasElement>()
const overlayRef = ref<HTMLCanvasElement>()
const { width: containerWidth, height: containerHeight } = useElementSize(containerRef)

const documentVisibility = useDocumentVisibility()
const elementVisible = useElementVisibility(containerRef)
const shouldRender = computed(() => documentVisibility.value === 'visible' && elementVisible.value)
const shouldAutoRotate = computed(() => !appStore.stopEarth)

let globe: Globe | null = null
/** 首帧渲染完成信号：画布初始透明，首帧后淡入（统一首屏呈现屏障） */
const canvasReady = ref(false)
/**
 * v1.0.8 手机端（<640px，以载入视口为准）：桌面视角与尺寸一点不动，手机单独一套。
 * 初始视角对齐 DStatus（中心经度 85°E、纬度约 24°），亚洲密集区居中偏右、
 * 欧洲在左上，地区标签自然散开，不再扎在球顶一团；scale 1.12 把球径撑回
 * 有存在感的量级，点阵压深到中性深墨（不随配色变色）。
 */
const mobileGlobe = typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
const GLOBE_SCALE = mobileGlobe ? 1.12 : 1
const INITIAL_THETA = mobileGlobe ? 0.42 : 0.22
const MIN_THETA = -0.65
const MAX_THETA = 0.65
const CHINA_COORD: [number, number] = [35.8617, 104.1954]
const DEFAULT_PHI = normalizePhi(-Math.PI / 2 - (mobileGlobe ? 85 : CHINA_COORD[1]) * Math.PI / 180)
let phi = DEFAULT_PHI
let targetPhi = phi
let theta = INITIAL_THETA
let targetTheta = INITIAL_THETA
let isPointerDown = false
let lastPointerX = 0
let lastPointerY = 0
let staticRedrawUntil = 0

function normalizePhi(value: number): number {
  const circle = Math.PI * 2
  let next = value % circle
  if (next <= -Math.PI)
    next += circle
  if (next > Math.PI)
    next -= circle
  return next
}

function clampTheta(value: number): number {
  return Math.min(Math.max(value, MIN_THETA), MAX_THETA)
}

function resetStoppedView() {
  phi = DEFAULT_PHI
  targetPhi = DEFAULT_PHI
  theta = INITIAL_THETA
  targetTheta = INITIAL_THETA
}

function triggerStaticRedrawWindow(duration = 1500) {
  if (typeof performance === 'undefined') {
    staticRedrawUntil = Date.now() + duration
    return
  }
  staticRedrawUntil = performance.now() + duration
}

function shouldKeepStaticRedraw(): boolean {
  const now = typeof performance === 'undefined' ? Date.now() : performance.now()
  return now < staticRedrawUntil
}

const { regionClusters, clusterKey } = useNodeGeoClusters({ nodes: () => props.nodes })

/**
 * 标记叠加层（v1.0.3）：cobe 只画中性墨点阵球，地区信息全在球上方的
 * 一层 canvas + DOM 芯片里。投影复用原来旗帜贴图的那套 phi/theta 正交
 * 投影，跟球在同一帧里算，旋转和拖拽都不会脱节；球半径取 cobe shader
 * 的真值 0.8（旧旗帜用 0.84，标记其实浮在陆地外一圈）。
 *
 * - canvas：飞线（虚线基轨 + 流动脉冲，跟随配色强调色）、引线、状态点
 * - DOM 芯片：小旗 + 地区名 + 节点数 + 状态点，文字锐利、吃主题令牌
 */
const globeRegions = computed(() => aggregateGlobeRegions(regionClusters.value))
const regionArcs = computed(() =>
  backbonePairs(globeRegions.value).map(([from, to]) => arcSamples(from.coord, to.coord)),
)

const SPHERE_SCALE = 0.8 * GLOBE_SCALE
/** 叠加画布比容器四周各多借一圈，飞线挑出球缘、引线伸向外侧芯片时不被裁 */
const OVERLAY_PAD = 56

interface Projected { x: number, y: number, z: number }
interface ChipState { x: number, y: number, offsetX: number, offsetY: number, opacity: number }

const chipElements = new Map<string, HTMLElement>()
const chipSizes = new Map<string, { w: number, h: number }>()
const chipStates = new Map<string, ChipState>()
let overlayPalette = { accent: '#a87b2d', ink: '#1c1a17', ring: '#ffffff' }
let preferReducedMotion = false

function readOverlayPalette() {
  const style = getComputedStyle(document.documentElement)
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  overlayPalette = {
    accent: read('--obs-gold', '#a87b2d'),
    ink: read('--obs-ink', '#1c1a17'),
    ring: read('--card', '#ffffff'),
  }
}

function project(coord: [number, number], cx: number, cy: number, radius: number, lift = 0): Projected {
  const [lat, lng] = coord
  const lambda = lng * Math.PI / 180
  const beta = lat * Math.PI / 180
  const rotated = lambda + phi + Math.PI / 2
  const x = Math.cos(beta) * Math.sin(rotated)
  const y = Math.sin(beta) * Math.cos(theta) - Math.cos(beta) * Math.cos(rotated) * Math.sin(theta)
  const z = Math.sin(beta) * Math.sin(theta) + Math.cos(beta) * Math.cos(rotated) * Math.cos(theta)
  const scale = radius * SPHERE_SCALE * (1 + lift)
  return { x: cx + x * scale, y: cy - y * scale, z }
}

/** 球缘淡出：z 到 0.18 才全亮，贴近球缘（z≤0.02）就收干净，不留幽灵芯片 */
function limbFade(z: number): number {
  const t = Math.min(1, Math.max(0, (z - 0.02) / 0.16))
  return t * t * (3 - 2 * t)
}

interface Box { x1: number, y1: number, x2: number, y2: number }

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * 芯片避让：绕标记点试一圈方向 × 四档距离，按「压到已放芯片、盖住别的
 * 标记点、伸出画幅、离点太远、偏离朝外方向、跟上一帧位置差太远」打分，
 * 取最低分。最后一项是迟滞，球慢慢转时芯片不会在两个位置间跳。
 * 实在挤不下（重叠过大）就整枚让位只留状态点，克制优先于齐全。
 */
function placeChip(
  dot: Projected,
  size: { w: number, h: number },
  placed: Box[],
  dots: Projected[],
  cx: number,
  cy: number,
  width: number,
  height: number,
  previous?: ChipState,
): { x: number, y: number, offsetX: number, offsetY: number, box: Box, crowded: boolean } {
  const fromCenter = Math.hypot(dot.x - cx, dot.y - cy)
  const outward = fromCenter > 14 ? Math.atan2(dot.y - cy, dot.x - cx) : -Math.PI / 2
  let best: ReturnType<typeof placeChip> | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (const deviation of [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65, 2.2, -2.2, Math.PI]) {
    const angle = outward + deviation
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    // 芯片盒子沿这个方向的半宽 + 9px 间隙，引线刚好露出来
    const base = Math.abs(cos) * size.w / 2 + Math.abs(sin) * size.h / 2 + 9
    for (const extra of [0, 15, 32, 52]) {
      const offsetX = cos * (base + extra)
      const offsetY = sin * (base + extra)
      const x = dot.x + offsetX
      const y = dot.y + offsetY
      const box = { x1: x - size.w / 2, y1: y - size.h / 2, x2: x + size.w / 2, y2: y + size.h / 2 }
      let overlap = 0
      for (const other of placed)
        overlap += overlapArea(box, { x1: other.x1 - 3, y1: other.y1 - 3, x2: other.x2 + 3, y2: other.y2 + 3 })
      let score = overlap * 4 + extra * 3 + Math.abs(deviation) * 55
      for (const other of dots) {
        if (other.x > box.x1 - 4 && other.x < box.x2 + 4 && other.y > box.y1 - 4 && other.y < box.y2 + 4)
          score += 1500
      }
      // 画幅：桌面容器外左右各借 52、上下各借 34；手机容器已出血到屏宽，
      // 芯片必须留在容器内，标签不贴屏边也不被 section 的 overflow 裁掉
      const padX = mobileGlobe ? 0 : 52
      const padY = mobileGlobe ? 6 : 34
      score += Math.max(0, -padX - box.x1, box.x2 - width - padX) * 90
      score += Math.max(0, -padY - box.y1, box.y2 - height - padY) * 90
      if (previous)
        score += Math.hypot(offsetX - previous.offsetX, offsetY - previous.offsetY) * 1.4
      if (score < bestScore) {
        bestScore = score
        best = { x, y, offsetX, offsetY, box, crowded: overlap > 420 }
      }
    }
  }
  return best!
}

/** 引线从标记点画到芯片盒子边缘为止，不穿进芯片底下 */
function leaderEnd(dot: Projected, box: Box): { x: number, y: number } | null {
  const cx = (box.x1 + box.x2) / 2
  const cy = (box.y1 + box.y2) / 2
  const dx = cx - dot.x
  const dy = cy - dot.y
  let t = 1
  if (dx > 0)
    t = Math.min(t, (box.x1 - dot.x) / dx)
  else if (dx < 0)
    t = Math.min(t, (box.x2 - dot.x) / dx)
  if (dy > 0)
    t = Math.min(t, (box.y1 - dot.y) / dy)
  else if (dy < 0)
    t = Math.min(t, (box.y2 - dot.y) / dy)
  if (t <= 0.08)
    return null
  return { x: dot.x + dx * t, y: dot.y + dy * t }
}

function renderOverlay() {
  const canvas = overlayRef.value
  const width = containerWidth.value
  const height = containerHeight.value
  if (!canvas || width < 4 || height < 4)
    return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const canvasW = Math.round((width + OVERLAY_PAD * 2) * dpr)
  const canvasH = Math.round((height + OVERLAY_PAD * 2) * dpr)
  if (canvas.width !== canvasW || canvas.height !== canvasH) {
    canvas.width = canvasW
    canvas.height = canvasH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return
  ctx.setTransform(dpr, 0, 0, dpr, OVERLAY_PAD * dpr, OVERLAY_PAD * dpr)
  ctx.clearRect(-OVERLAY_PAD, -OVERLAY_PAD, width + OVERLAY_PAD * 2, height + OVERLAY_PAD * 2)

  const cx = width / 2
  const cy = height / 2
  const radius = Math.min(width, height) * 0.5
  if (mobileGlobe) {
    ctx.strokeStyle = overlayPalette.ink
    ctx.globalAlpha = 0.34
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(cx, cy, radius * SPHERE_SCALE, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  const regions = globeRegions.value
  const dots = regions.map(region => project(region.coord, cx, cy, radius))
  const visibleDots = dots.filter(dot => dot.z > -0.02)

  // 飞线：虚线基轨贴大圆走，抬升过的弧在球缘后还能露一小段；脉冲沿弧流动
  const now = typeof performance === 'undefined' ? 0 : performance.now()
  ctx.lineCap = 'round'
  regionArcs.value.forEach((samples, arcIndex) => {
    const pts = samples.map(sample => ({
      ...project(sample.coord, cx, cy, radius, sample.lift),
      lift: sample.lift,
      t: sample.t,
    }))
    const head = (now / 6800 + arcIndex * 0.17) % 1
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!
      const b = pts[i]!
      const fade = Math.min(limbFade(a.z + a.lift * 0.85), limbFade(b.z + b.lift * 0.85))
      if (fade <= 0.01)
        continue
      if (i % 5 < 3) {
        ctx.strokeStyle = overlayPalette.accent
        ctx.globalAlpha = 0.72 * fade
        ctx.lineWidth = 1.25
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
      if (!preferReducedMotion) {
        const behind = head - b.t
        if (behind >= 0 && behind < 0.16) {
          const strength = 1 - behind / 0.16
          ctx.strokeStyle = overlayPalette.accent
          ctx.globalAlpha = (0.25 + 0.75 * strength) * fade
          ctx.lineWidth = 1.4 + 1.4 * strength
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
          if (a.t <= head && head <= b.t) {
            ctx.globalAlpha = 0.95 * fade
            ctx.fillStyle = overlayPalette.accent
            ctx.beginPath()
            ctx.arc(b.x, b.y, 2.3, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
    }
  })
  ctx.globalAlpha = 1

  // 芯片布局：节点多的地区先占位，小容器至多 6 枚、常规 8 枚
  const maxChips = Math.min(width, height) < 340 ? 6 : 8
  const placed: Box[] = []
  const leaders: Array<{ dot: Projected, box: Box, alpha: number }> = []
  let chipCount = 0
  regions.forEach((region, index) => {
    const element = chipElements.get(region.code)
    const dot = dots[index]!
    const fade = limbFade(dot.z)
    let state = chipStates.get(region.code)
    let targetOpacity = 0
    let target: ReturnType<typeof placeChip> | null = null
    if (fade > 0.02 && chipCount < maxChips) {
      let size = chipSizes.get(region.code)
      if (!size && element) {
        size = { w: element.offsetWidth || 78, h: element.offsetHeight || 22 }
        chipSizes.set(region.code, size)
      }
      target = placeChip(dot, size ?? { w: 78, h: 22 }, placed, visibleDots, cx, cy, width, height, state)
      if (!target.crowded) {
        placed.push(target.box)
        chipCount += 1
        targetOpacity = fade
      }
    }
    if (!state) {
      state = { x: target?.x ?? dot.x, y: target?.y ?? dot.y, offsetX: target?.offsetX ?? 0, offsetY: target?.offsetY ?? 0, opacity: 0 }
      chipStates.set(region.code, state)
    }
    if (target) {
      // 从背面转回来时直接落位，平时平滑跟随，避让换位也不生硬
      if (state.opacity < 0.02 && targetOpacity > 0) {
        state.x = target.x
        state.y = target.y
      }
      else {
        state.x += (target.x - state.x) * 0.24
        state.y += (target.y - state.y) * 0.24
      }
      state.offsetX = target.offsetX
      state.offsetY = target.offsetY
    }
    state.opacity += (targetOpacity - state.opacity) * 0.2
    if (state.opacity < 0.005)
      state.opacity = targetOpacity === 0 ? 0 : state.opacity
    if (element) {
      const scale = 0.94 + 0.06 * Math.min(1, state.opacity)
      element.style.transform = `translate3d(${state.x.toFixed(1)}px, ${state.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`
      element.style.opacity = state.opacity.toFixed(3)
      element.style.visibility = state.opacity > 0.01 ? 'visible' : 'hidden'
    }
    const size = chipSizes.get(region.code)
    if (size && state.opacity > 0.03 && fade > 0.02) {
      leaders.push({
        dot,
        box: { x1: state.x - size.w / 2, y1: state.y - size.h / 2, x2: state.x + size.w / 2, y2: state.y + size.h / 2 },
        alpha: Math.min(state.opacity, fade),
      })
    }
  })

  // 引线：图纸标注式的细实线
  for (const leader of leaders) {
    const end = leaderEnd(leader.dot, leader.box)
    if (!end)
      continue
    ctx.strokeStyle = overlayPalette.ink
    ctx.globalAlpha = 0.45 * leader.alpha
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(leader.dot.x, leader.dot.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
  }

  // 状态点压在飞线和引线之上：淡晕 + 状态色圆点 + 一圈卡面色描边
  regions.forEach((region, index) => {
    const dot = dots[index]!
    const fade = limbFade(dot.z)
    if (fade <= 0.01)
      return
    const color = regionStatusColor(region)
    ctx.globalAlpha = 0.16 * fade
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(dot.x, dot.y, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = fade
    ctx.beginPath()
    ctx.arc(dot.x, dot.y, 3.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = overlayPalette.ring
    ctx.lineWidth = 1.4
    ctx.stroke()
  })
  ctx.globalAlpha = 1
}

function setChipRef(code: string, element: Element | ComponentPublicInstance | null) {
  if (element instanceof HTMLElement)
    chipElements.set(code, element)
  else
    chipElements.delete(code)
}

function bindChipRef(code: string) {
  return (element: Element | ComponentPublicInstance | null) => setChipRef(code, element)
}

// rev2 中性墨点阵地球：球面近白不带 beige，点阵深墨拉对比。
// cobe 的 shader 在浅色模式下点只能比球面深，正好就是墨点白球，不再用 sepia 滤镜硬调暖金。
// 地球本体四套配色共用，配色只动纸底、细线、编号、飞线与选中态。
const themeColors = computed(() => {
  if (appStore.isDark) {
    return {
      dark: 1,
      mapBrightness: 9,
      baseColor: [0.11, 0.11, 0.105] as [number, number, number],
      markerColor: [0.94, 0.93, 0.91] as [number, number, number],
      glowColor: [0.32, 0.31, 0.3] as [number, number, number],
    }
  }
  return {
    dark: 0,
    // cobe 浅色 shader 里 mapBrightness 越高点压得越深（点只能比球面深）：2.6 让点阵落到中性深墨，
    // 之前 1.0 + sepia 是淡金砂，近白纸底上几乎没有对比
    mapBrightness: mobileGlobe ? 4.2 : 2.6,
    baseColor: [0.98, 0.98, 0.975] as [number, number, number],
    markerColor: [0.11, 0.1, 0.09] as [number, number, number],
    glowColor: [0.93, 0.93, 0.925] as [number, number, number],
  }
})

function getRenderSize() {
  const width = containerWidth.value || canvasRef.value?.clientWidth || 320
  const height = containerHeight.value || canvasRef.value?.clientHeight || width
  return { width, height }
}

function getDevicePixelRatio(): number {
  if (typeof window === 'undefined')
    return 1

  return Math.min(window.devicePixelRatio || 1, 3)
}

function buildInitialOptions(): COBEOptions {
  const colors = themeColors.value
  const { width, height } = getRenderSize()
  return {
    devicePixelRatio: getDevicePixelRatio(),
    width,
    height,
    phi,
    theta,
    dark: colors.dark,
    diffuse: 0.5, // 从 2.2 降到 1.0，减少白色溢光
    mapSamples: 20000, // 368px 量级下点太密会糊成灰雾，2 万点单点够大、轮廓反而立得住
    mapBrightness: colors.mapBrightness,
    baseColor: colors.baseColor,
    markerColor: colors.markerColor,
    glowColor: colors.glowColor,
    scale: GLOBE_SCALE,
  }
}

function updateGlobeFrame() {
  if (!globe)
    return
  const { width, height } = getRenderSize()
  globe.update({ phi, theta, width, height })
}

const ORIENTATION_IDLE_EPSILON = 1e-5
const { pause: pauseRaf, resume: resumeRaf } = useRafFn(
  () => {
    if (!globe)
      return
    const prevPhi = phi
    const prevTheta = theta
    if (!isPointerDown && shouldAutoRotate.value)
      targetPhi += 0.0010
    phi += (targetPhi - phi) * 1
    theta += (targetTheta - theta) * 1
    if (
      Math.abs(phi - prevPhi) < ORIENTATION_IDLE_EPSILON
      && Math.abs(theta - prevTheta) < ORIENTATION_IDLE_EPSILON
    ) {
      if (!shouldAutoRotate.value && shouldKeepStaticRedraw())
        updateGlobeFrame()
      // 球静止时叠加层照常走，飞线脉冲和芯片淡入不跟着冻住
      renderOverlay()
      return
    }
    updateGlobeFrame()
    renderOverlay()
  },
  { immediate: false },
)

function startGlobe() {
  if (!canvasRef.value)
    return
  if (appStore.stopEarth) {
    resetStoppedView()
    triggerStaticRedrawWindow()
  }
  globe = createGlobe(canvasRef.value, buildInitialOptions())
  requestAnimationFrame(() => {
    updateGlobeFrame()
    renderOverlay()
    // 首帧绘制完成 → 淡入画布，避免"空白 canvas → 突然出现"的首屏闪烁
    canvasReady.value = true
  })
  if (documentVisibility.value === 'visible')
    resumeRaf()
}

async function stopGlobe() {
  pauseRaf()
  await nextTick()
  globe?.destroy()
  globe = null
  if (canvasRef.value && containerRef.value) {
    const cobeWrapper = canvasRef.value.parentElement
    if (cobeWrapper && cobeWrapper !== containerRef.value) {
      containerRef.value.appendChild(canvasRef.value)
      cobeWrapper.remove()
    }
  }
}

async function rebuildGlobe() {
  await stopGlobe()
  startGlobe()
}

onMounted(() => {
  preferReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  readOverlayPalette()
  startGlobe()
})

onBeforeUnmount(() => {
  pauseRaf()
  globe?.destroy()
  globe = null
})

watch(() => appStore.isDark, async () => {
  await rebuildGlobe()
  readOverlayPalette()
  renderOverlay()
})

watch(() => appStore.themePalette, async () => {
  await nextTick()
  readOverlayPalette()
  renderOverlay()
})

watch(
  [containerWidth, containerHeight],
  ([width, height]) => {
    if (!globe || width <= 0 || height <= 0)
      return
    if (!shouldAutoRotate.value)
      triggerStaticRedrawWindow(600)
    updateGlobeFrame()
    renderOverlay()
  },
)

watch(
  () => appStore.stopEarth,
  (stopped) => {
    if (stopped)
      resetStoppedView()
    triggerStaticRedrawWindow()
    updateGlobeFrame()
    renderOverlay()
  },
)

watch(
  () => regionClusters.value.map(clusterKey).join(','),
  () => {
    if (!globe)
      return
    chipSizes.clear()
    renderOverlay()
    if (!shouldAutoRotate.value)
      triggerStaticRedrawWindow(600)
  },
)

watch(shouldRender, (visible) => {
  if (!globe)
    return
  if (visible) {
    if (!shouldAutoRotate.value)
      triggerStaticRedrawWindow()
    resumeRaf()
  }
  else {
    pauseRaf()
  }
})

function onPointerDown(e: PointerEvent) {
  isPointerDown = true
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  const target = e.currentTarget as HTMLElement
  target.setPointerCapture(e.pointerId)
}
function onPointerMove(e: PointerEvent) {
  if (!isPointerDown)
    return
  const deltaX = e.clientX - lastPointerX
  const deltaY = e.clientY - lastPointerY
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  targetPhi += deltaX / 200
  targetTheta = clampTheta(targetTheta + deltaY / 300)
}
function onPointerUp(e: PointerEvent) {
  isPointerDown = false
  const target = e.currentTarget as HTMLElement
  if (target.hasPointerCapture(e.pointerId))
    target.releasePointerCapture(e.pointerId)
}
</script>

<template>
  <div ref="containerRef" class="relative mx-auto aspect-square h-full max-w-full">
    <canvas
      ref="canvasRef"
      class="earth-globe-canvas absolute inset-0 w-full h-full select-none touch-none cursor-grab active:cursor-grabbing"
      :style="{ opacity: canvasReady ? 1 : 0 }"
      @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp"
    />

    <canvas ref="overlayRef" class="globe-overlay" aria-hidden="true" />

    <div
      v-for="region in globeRegions"
      :key="region.code"
      :ref="bindChipRef(region.code)"
      class="globe-chip"
      aria-hidden="true"
    >
      <img loading="lazy" :src="`/images/flags/${region.code}.svg`" :alt="region.code" class="globe-chip-flag">
      <span class="globe-chip-name">{{ region.name }}</span>
      <span class="globe-chip-count">{{ regionCountText(region) }}</span>
      <span class="globe-chip-dot" :style="{ background: regionStatusColor(region) }" />
    </div>
  </div>
</template>

<style scoped>
.earth-globe-canvas {
  contain: layout paint;
  /* 只留一圈极淡外发光；不模糊、不调色，墨点保持锐利 */
  filter: drop-shadow(0 0 18px var(--globe-glow));
  transform: translateZ(0);
  transition: opacity 0.45s ease;
}
:global(.dark) .earth-globe-canvas {
  filter: drop-shadow(0 0 18px var(--globe-glow));
}
.globe-overlay {
  position: absolute;
  inset: -56px;
  width: calc(100% + 112px);
  height: calc(100% + 112px);
  z-index: 2;
  pointer-events: none;
}
/* 地区芯片：与 DStatus 版同款的小旗圆角芯片，图纸标注的克制做法——
   卡面底、细边、一层柔影，配色只落在节点数上 */
.globe-chip {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 8px 0 5px;
  border: 1px solid var(--obs-line);
  border-radius: 7px;
  background: var(--card);
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.06),
    0 7px 16px -7px rgb(0 0 0 / 0.22);
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  will-change: transform, opacity;
}
.globe-chip-flag {
  display: block;
  width: 17px;
  height: 12px;
  border-radius: 2.5px;
  object-fit: cover;
  border: 1px solid rgb(0 0 0 / 0.12);
  box-sizing: border-box;
}
.globe-chip-name {
  font-size: 12px;
  font-weight: 650;
  line-height: 1;
  color: var(--obs-ink);
}
.globe-chip-count {
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--obs-gold);
}
.globe-chip-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  flex: none;
}
</style>
