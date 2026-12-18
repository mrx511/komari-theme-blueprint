<script setup lang="ts">
import type { GeneralCardKey } from '@/stores/app'
import type { NodeData } from '@/stores/nodes'
import type { CurrencyCode, ExchangeRateSource } from '@/utils/financeHelper'
import type { TopNodeMetric } from '@/utils/nodeMetricsHelper'
import { Icon } from '@iconify/vue'
import { useNow } from '@vueuse/core'
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import NodeEarthCobeGlobe from '@/components/NodeEarthCobeGlobe.vue'
import NodeEarthLineGridGlobe from '@/components/NodeEarthLineGridGlobe.vue'
import { CardX } from '@/components/ui/card-x'
import { DataTooltip } from '@/components/ui/data-tooltip'
import { UI_CONFIG } from '@/constants/ui'
import { useAppStore } from '@/stores/app'
import { useNodesStore } from '@/stores/nodes'
import * as financeHelper from '@/utils/financeHelper'
import { formatBytesPerSecondSplit, formatBytesSplit } from '@/utils/helper'
import {
  getConnectionCount,
  getExpiryDays,
  getHighLoadMetrics,
  getRealtimeTotalSpeed,
  getTrafficUsed,
  getTrafficUsedPercentage,
  isExpiringNode,
  isHighLoadNode,
  isTrafficWarningNode,
} from '@/utils/nodeMetricsHelper'
import { getRegionCode, getRegionDisplayName } from '@/utils/regionHelper'
import { isFreeNode } from '@/utils/tagHelper'

interface GeneralMetricCard {
  key: GeneralCardKey
  label: string
  icon: string
  value: string
  unit?: string
  mobileValue?: string
  mobileDetail?: string
  pairedValues?: { primary: { label: string, value: string, unit: string }, secondary: { label: string, value: string, unit: string } }
  tooltip?: string
  action?: 'financeDetails'
}

interface OnlineStats {
  count: number
  totalSpeed: { up: number, down: number }
  avgCpu: number
  totalGpu: number
  gpuNodeCount: number
  avgLoad: number
  avgLoad5: number
  avgLoad15: number
  totalProcesses: number
  totalConnectionsTcp: number
  totalConnectionsUdp: number
  trafficPeak: TopNodeMetric | null
  uploadPeakNode: TopNodeMetric | null
  downloadPeakNode: TopNodeMetric | null
  gpuPeakNode: TopNodeMetric | null
  connectionPeakNode: TopNodeMetric | null
  highLoadNodes: NodeData[]
}

const props = defineProps<{
  nodes?: NodeData[]
  globeNodes?: NodeData[]
  transitionKey?: string
}>()
const appStore = useAppStore()
const nodesStore = useNodesStore()
const FinanceDetailsDialog = defineAsyncComponent(() => import('@/components/FinanceDetailsDialog.vue'))
// 未登录且开启「未登录隐藏价格」时，屏蔽金额类信息
const showPrice = computed(() => appStore.privateFeaturesAllowed || !appStore.hidePriceWhenLoggedOut)
const exchangeRates = ref(financeHelper.DEFAULT_EXCHANGE_RATES)
const dailyExchangeRates = ref(financeHelper.DEFAULT_EXCHANGE_RATES)
const exchangeRateSource = ref<ExchangeRateSource | 'loading'>('loading')
const exchangeRateUpdatedAt = ref<number | null>(null)
const financeCurrency = ref<CurrencyCode>('CNY')
const excludeFreeNodes = ref(true)
const financeDetailsOpen = ref(false)
const currentTime = useNow({ interval: 1000 })
const summaryNodes = computed(() => props.nodes ?? nodesStore.visibleNodes)
const summaryTransitionKey = computed(() => props.transitionKey ?? nodesStore.visibleNodes.length)
const globeOfflineCount = computed(() => summaryNodes.value.filter(n => !n.online).length)
const metricSwitchTransitionProps = computed(() => ({
  ...(appStore.disablePageAnimation
    ? { css: false }
    : { name: 'metric-switch', mode: 'out-in' as const }),
}))

function getMetricSwitchStyle(index: number): Record<string, string> {
  return {
    '--metric-switch-delay': `${index * UI_CONFIG.motion.staggerMs}ms`,
  }
}

function formatBytesText(bytes: number): string {
  const formatted = formatBytesSplit(bytes, appStore.byteDecimals)
  return `${formatted.value} ${formatted.unit}`
}

function formatSpeedText(bytes: number): string {
  const formatted = formatBytesPerSecondSplit(bytes, appStore.byteDecimals)
  return `${formatted.value} ${formatted.unit}`
}

function formatCount(value: number): string {
  return Math.round(value).toLocaleString('zh-CN')
}

function formatDecimal(value: number, digits = 1): string {
  if (!Number.isFinite(value))
    return '0'
  return value.toFixed(digits)
}

function formatTopNodeSpeed(metric: TopNodeMetric | null, fallback = '-'): { value: string, unit?: string, tooltip?: string } {
  if (!metric || metric.value <= 0)
    return { value: fallback }

  const formatted = formatBytesPerSecondSplit(metric.value, appStore.byteDecimals)
  return {
    value: formatted.value,
    unit: formatted.unit,
    tooltip: `${metric.node.name}\n↑ ${formatSpeedText(metric.node.net_out || 0)}\n↓ ${formatSpeedText(metric.node.net_in || 0)}`,
  }
}

function formatTopNodePercentage(metric: TopNodeMetric | null): { value: string, unit?: string, tooltip?: string } {
  if (!metric)
    return { value: '-' }

  const gpuName = metric.node.gpu_name?.trim()
  return {
    value: formatDecimal(metric.value),
    unit: '%',
    tooltip: [metric.node.name, gpuName, `GPU ${formatDecimal(metric.value)}%`].filter(Boolean).join('\n'),
  }
}

function formatNodeNames(nodes: NodeData[], formatter?: (node: NodeData) => string, max = 8): string {
  if (nodes.length === 0)
    return '暂无节点'

  const lines = nodes.slice(0, max).map(node => formatter ? formatter(node) : node.name)
  if (nodes.length > max)
    lines.push(`… 还有 ${nodes.length - max} 台`)
  return lines.join('\n')
}

function getDistribution(nodes: NodeData[], selector: (node: NodeData) => string | null | undefined): Array<[string, number]> {
  const map = new Map<string, number>()
  for (const node of nodes) {
    const key = selector(node)?.trim() || '未知'
    map.set(key, (map.get(key) || 0) + 1)
  }

  return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
}

function getKnownDistribution(nodes: NodeData[], selector: (node: NodeData) => string | null | undefined): Array<[string, number]> {
  const map = new Map<string, number>()
  for (const node of nodes) {
    const key = selector(node)?.trim()
    if (!key)
      continue
    map.set(key, (map.get(key) || 0) + 1)
  }

  return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
}

function formatDistributionTooltip(entries: Array<[string, number]>): string {
  if (entries.length === 0)
    return '暂无数据'

  return entries.slice(0, 8).map(([key, count]) => `${key}: ${count} 台`).join('\n')
}

function formatExpiryNode(node: NodeData): string {
  const days = getExpiryDays(node)
  if (days === null)
    return `${node.name}: 未知`
  if (days <= 0)
    return `${node.name}: 已过期`
  return `${node.name}: ${days} 天`
}

function getNodePeriodCostCNY(node: NodeData, periodDays: number): number {
  if (excludeFreeNodes.value && isFreeNode(node))
    return 0

  return financeHelper.calculatePeriodCostCNY(node, exchangeRates.value, periodDays)
}

function formatCostCard(amountCNY: number): { value: string, unit?: string } {
  if (!showPrice.value)
    return { value: '***' }

  const targetRate = exchangeRates.value[financeCurrency.value] || 1
  const formatted = financeHelper.formatFinanceAmount(amountCNY * targetRate, financeCurrency.value)
  return {
    value: `${formatted.symbol}${formatted.value}`,
  }
}

function updateTopMetric(current: TopNodeMetric | null, node: NodeData, value: number): TopNodeMetric | null {
  if (!Number.isFinite(value))
    return current

  if (!current || value > current.value)
    return { node, value: Math.max(0, value) }

  return current
}

const onlineStats = computed<OnlineStats>(() => {
  const stats: OnlineStats = {
    count: 0,
    totalSpeed: { up: 0, down: 0 },
    avgCpu: 0,
    totalGpu: 0,
    gpuNodeCount: 0,
    avgLoad: 0,
    avgLoad5: 0,
    avgLoad15: 0,
    totalProcesses: 0,
    totalConnectionsTcp: 0,
    totalConnectionsUdp: 0,
    trafficPeak: null,
    uploadPeakNode: null,
    downloadPeakNode: null,
    gpuPeakNode: null,
    connectionPeakNode: null,
    highLoadNodes: [],
  }

  for (const node of summaryNodes.value) {
    if (!node.online)
      continue

    stats.count += 1
    stats.totalSpeed.up += node.net_out || 0
    stats.totalSpeed.down += node.net_in || 0
    stats.avgCpu += node.cpu || 0
    stats.avgLoad += node.load || 0
    stats.avgLoad5 += node.load5 || 0
    stats.avgLoad15 += node.load15 || 0
    stats.totalProcesses += node.process || 0
    stats.totalConnectionsTcp += node.connections || 0
    stats.totalConnectionsUdp += node.connections_udp || 0
    stats.trafficPeak = updateTopMetric(stats.trafficPeak, node, getRealtimeTotalSpeed(node))
    stats.uploadPeakNode = updateTopMetric(stats.uploadPeakNode, node, node.net_out || 0)
    stats.downloadPeakNode = updateTopMetric(stats.downloadPeakNode, node, node.net_in || 0)
    stats.connectionPeakNode = updateTopMetric(stats.connectionPeakNode, node, getConnectionCount(node))
    const hasGpu = Boolean(node.gpu_name?.trim()) || (node.gpu || 0) > 0
    if (hasGpu) {
      stats.totalGpu += node.gpu || 0
      stats.gpuNodeCount += 1
      stats.gpuPeakNode = updateTopMetric(stats.gpuPeakNode, node, node.gpu || 0)
    }
    if (isHighLoadNode(node, appStore.homeHighLoadThreshold))
      stats.highLoadNodes.push(node)
  }

  if (stats.count > 0) {
    stats.avgCpu /= stats.count
    stats.avgLoad /= stats.count
    stats.avgLoad5 /= stats.count
    stats.avgLoad15 /= stats.count
  }

  return stats
})

const totalSpeed = computed(() => onlineStats.value.totalSpeed)

const totalTraffic = computed(() => {
  const up = summaryNodes.value.reduce((sum, node) => sum + (node.net_total_up || 0), 0)
  const down = summaryNodes.value.reduce((sum, node) => sum + (node.net_total_down || 0), 0)
  return { up, down }
})

const formattedTrafficUp = computed(() => formatBytesSplit(totalTraffic.value.up, appStore.byteDecimals))
const formattedTrafficDown = computed(() => formatBytesSplit(totalTraffic.value.down, appStore.byteDecimals))
const totalTrafficTooltip = computed(() => formatBytesSplit(totalTraffic.value.up + totalTraffic.value.down, appStore.byteDecimals))

const formattedSpeedUp = computed(() => formatBytesPerSecondSplit(totalSpeed.value.up, appStore.byteDecimals))
const formattedSpeedDown = computed(() => formatBytesPerSecondSplit(totalSpeed.value.down, appStore.byteDecimals))

// ==================== 内存 / 硬盘 / 交换内存 汇总 ====================
// 离线节点的 ram / disk / swap 为 0，不影响 used 求和；total 是静态库存信息，按全量统计
const totalMemory = computed(() => {
  let used = 0
  let total = 0
  for (const node of summaryNodes.value) {
    used += node.ram || 0
    total += node.mem_total || 0
  }
  return { used, total }
})

const totalDisk = computed(() => {
  let used = 0
  let total = 0
  for (const node of summaryNodes.value) {
    used += node.disk || 0
    total += node.disk_total || 0
  }
  return { used, total }
})

const totalSwap = computed(() => {
  let used = 0
  let total = 0
  for (const node of summaryNodes.value) {
    used += node.swap || 0
    total += node.swap_total || 0
  }
  return { used, total }
})

const formattedMemoryUsed = computed(() => formatBytesSplit(totalMemory.value.used, appStore.byteDecimals))
const formattedMemoryTotal = computed(() => formatBytesSplit(totalMemory.value.total, appStore.byteDecimals))
const formattedDiskUsed = computed(() => formatBytesSplit(totalDisk.value.used, appStore.byteDecimals))
const formattedDiskTotal = computed(() => formatBytesSplit(totalDisk.value.total, appStore.byteDecimals))
const formattedSwapUsed = computed(() => formatBytesSplit(totalSwap.value.used, appStore.byteDecimals))
const formattedSwapTotal = computed(() => formatBytesSplit(totalSwap.value.total, appStore.byteDecimals))

const onlineNodeCount = computed(() => onlineStats.value.count)
const totalNodeCount = computed(() => summaryNodes.value.length)
const avgCpu = computed(() => onlineStats.value.avgCpu)
const avgGpu = computed(() => onlineStats.value.gpuNodeCount > 0
  ? onlineStats.value.totalGpu / onlineStats.value.gpuNodeCount
  : null)
const gpuNodes = computed(() => summaryNodes.value.filter(node => Boolean(node.gpu_name?.trim()) || (node.gpu || 0) > 0))
const onlineGpuNodes = computed(() => gpuNodes.value.filter(node => node.online))
const gpuPeakNode = computed(() => onlineStats.value.gpuPeakNode)
const avgLoad = computed(() => onlineStats.value.avgLoad)
const avgLoad5 = computed(() => onlineStats.value.avgLoad5)
const avgLoad15 = computed(() => onlineStats.value.avgLoad15)
const totalProcesses = computed(() => onlineStats.value.totalProcesses)
const totalConnectionsTcp = computed(() => onlineStats.value.totalConnectionsTcp)
const totalConnectionsUdp = computed(() => onlineStats.value.totalConnectionsUdp)
const totalCpuCores = computed(() => summaryNodes.value.reduce((sum, node) => sum + (node.cpu_cores || 0), 0))
const trafficQuota = computed(() => {
  let used = 0
  let limit = 0

  for (const node of summaryNodes.value) {
    if ((node.traffic_limit || 0) <= 0)
      continue
    used += getTrafficUsed(node)
    limit += node.traffic_limit || 0
  }

  return { used, limit }
})
const trafficQuotaPercentage = computed(() => {
  if (trafficQuota.value.limit <= 0)
    return 0
  return trafficQuota.value.used / trafficQuota.value.limit * 100
})

const trafficPeak = computed(() => onlineStats.value.trafficPeak)
const uploadPeakNode = computed(() => onlineStats.value.uploadPeakNode)
const downloadPeakNode = computed(() => onlineStats.value.downloadPeakNode)
const connectionPeakNode = computed(() => onlineStats.value.connectionPeakNode)
const offlineNodes = computed(() => summaryNodes.value.filter(node => !node.online))
const highLoadNodes = computed(() => onlineStats.value.highLoadNodes)
const expiringNodes = computed(() => summaryNodes.value.filter(node => isExpiringNode(node, appStore.homeExpiringDays)))
const trafficWarningNodes = computed(() => summaryNodes.value.filter(node => isTrafficWarningNode(node, appStore.homeTrafficWarningThreshold)))
const regionDistribution = computed(() => getKnownDistribution(summaryNodes.value, node => getRegionDisplayName(node.region)))
const systemDistribution = computed(() => getDistribution(summaryNodes.value, node => node.os))
const virtualizationDistribution = computed(() => getDistribution(summaryNodes.value, node => node.virtualization))
const monthlyCostCNY = computed(() => summaryNodes.value.reduce((sum, node) => sum + getNodePeriodCostCNY(node, 30), 0))
const yearlyCostCNY = computed(() => summaryNodes.value.reduce((sum, node) => sum + getNodePeriodCostCNY(node, 365), 0))

const remainingValueCNY = computed(() => {
  return financeHelper.calculateTotalRemainingValueCNY(summaryNodes.value, exchangeRates.value, excludeFreeNodes.value)
})
const remainingValue = computed(() => {
  const targetRate = exchangeRates.value[financeCurrency.value] || 1
  return remainingValueCNY.value * targetRate
})
const formattedRemainingValue = computed(() => {
  return financeHelper.formatFinanceAmount(remainingValue.value, financeCurrency.value)
})
const totalValueCNY = computed(() => {
  return financeHelper.calculateTotalValueCNY(summaryNodes.value, exchangeRates.value, excludeFreeNodes.value)
})
const totalValue = computed(() => {
  const targetRate = exchangeRates.value[financeCurrency.value] || 1
  return totalValueCNY.value * targetRate
})
const formattedTotalValue = computed(() => {
  return financeHelper.formatFinanceAmount(totalValue.value, financeCurrency.value)
})
const totalValueTooltip = computed(() => {
  if (!showPrice.value)
    return '总价值\n***'
  return `总价值\n${formattedTotalValue.value.symbol}${formattedTotalValue.value.value}`
})

const trafficPeakCard = computed(() => formatTopNodeSpeed(trafficPeak.value))
const uploadPeakCard = computed(() => formatTopNodeSpeed(uploadPeakNode.value))
const downloadPeakCard = computed(() => formatTopNodeSpeed(downloadPeakNode.value))
const gpuPeakCard = computed(() => formatTopNodePercentage(gpuPeakNode.value))
const currentTimeText = computed(() => currentTime.value.toLocaleTimeString('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
}))
const currentDateText = computed(() => currentTime.value.toLocaleDateString('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
}))
const connectionPeakTooltip = computed(() => {
  const metric = connectionPeakNode.value
  if (!metric)
    return '暂无数据'
  return `${metric.node.name}\nTCP ${formatCount(metric.node.connections || 0)}\nUDP ${formatCount(metric.node.connections_udp || 0)}`
})
const monthlyCostCard = computed(() => formatCostCard(monthlyCostCNY.value))
const yearlyCostCard = computed(() => formatCostCard(yearlyCostCNY.value))

function getCardDefinition(key: GeneralCardKey): GeneralMetricCard {
  switch (key) {
    case 'currentTime':
      return {
        key: 'currentTime',
        label: '当前时间',
        icon: 'tabler:clock',
        value: currentTimeText.value,
        tooltip: currentDateText.value,
      }
    case 'memory':
      return {
        key: 'memory',
        label: '内存用量',
        icon: 'icon-park-outline:memory',
        value: formattedMemoryUsed.value.value,
        unit: `${formattedMemoryUsed.value.unit} / ${formattedMemoryTotal.value.value} ${formattedMemoryTotal.value.unit}`,
        mobileValue: `${formattedMemoryUsed.value.value} ${formattedMemoryUsed.value.unit}`,
        mobileDetail: `总量 ${formattedMemoryTotal.value.value} ${formattedMemoryTotal.value.unit}`,
        pairedValues: {
          primary: { label: '已用', value: formattedMemoryUsed.value.value, unit: formattedMemoryUsed.value.unit },
          secondary: { label: '总量', value: formattedMemoryTotal.value.value, unit: formattedMemoryTotal.value.unit },
        },
      }
    case 'disk':
      return {
        key: 'disk',
        label: '硬盘用量',
        icon: 'tabler:server-2',
        value: formattedDiskUsed.value.value,
        unit: `${formattedDiskUsed.value.unit} / ${formattedDiskTotal.value.value} ${formattedDiskTotal.value.unit}`,
        mobileValue: `${formattedDiskUsed.value.value} ${formattedDiskUsed.value.unit}`,
        mobileDetail: `总量 ${formattedDiskTotal.value.value} ${formattedDiskTotal.value.unit}`,
        pairedValues: {
          primary: { label: '已用', value: formattedDiskUsed.value.value, unit: formattedDiskUsed.value.unit },
          secondary: { label: '总量', value: formattedDiskTotal.value.value, unit: formattedDiskTotal.value.unit },
        },
      }
    case 'remainingValue':
      return {
        key: 'remainingValue',
        label: '剩余价值',
        icon: 'tabler:cash',
        value: showPrice.value ? `${formattedRemainingValue.value.symbol}${formattedRemainingValue.value.value}` : '***',
        tooltip: totalValueTooltip.value,
        action: showPrice.value ? 'financeDetails' : undefined,
      }
    case 'totalTraffic':
      return {
        key: 'totalTraffic',
        label: '累计流量',
        icon: 'tabler:download',
        value: totalTrafficTooltip.value.value,
        unit: totalTrafficTooltip.value.unit,
        mobileValue: `${totalTrafficTooltip.value.value} ${totalTrafficTooltip.value.unit}`,
        tooltip: `↑ ${formattedTrafficUp.value.value} ${formattedTrafficUp.value.unit}\n↓ ${formattedTrafficDown.value.value} ${formattedTrafficDown.value.unit}`,
      }
    case 'netSpeed':
      return {
        key: 'netSpeed',
        label: '实时速率',
        icon: 'tabler:arrows-exchange',
        value: `↑${formattedSpeedUp.value.value}`,
        unit: `${formattedSpeedUp.value.unit} · ↓${formattedSpeedDown.value.value} ${formattedSpeedDown.value.unit}`,
        mobileValue: `↑ ${formattedSpeedUp.value.value} ${formattedSpeedUp.value.unit}`,
        mobileDetail: `↓ ${formattedSpeedDown.value.value} ${formattedSpeedDown.value.unit}`,
        pairedValues: {
          primary: { label: '↑', value: formattedSpeedUp.value.value, unit: formattedSpeedUp.value.unit },
          secondary: { label: '↓', value: formattedSpeedDown.value.value, unit: formattedSpeedDown.value.unit },
        },
        tooltip: `上行 ${formattedSpeedUp.value.value} ${formattedSpeedUp.value.unit} · 下行 ${formattedSpeedDown.value.value} ${formattedSpeedDown.value.unit}`,
      }
    case 'systemLoad':
      return {
        key: 'systemLoad',
        label: '平均态势',
        icon: 'tabler:gauge',
        value: formatDecimal(avgCpu.value),
        unit: `% · 负载 ${formatDecimal(avgLoad.value)}`,
        tooltip: `全群平均 CPU ${formatDecimal(avgCpu.value)}% · 平均负载 ${formatDecimal(avgLoad.value)}`,
      }
    case 'uploadSpeed':
      return {
        key: 'uploadSpeed',
        label: '实时上行',
        icon: 'tabler:chevrons-up',
        value: formattedSpeedUp.value.value,
        unit: formattedSpeedUp.value.unit,
      }
    case 'downloadSpeed':
      return {
        key: 'downloadSpeed',
        label: '实时下行',
        icon: 'tabler:chevrons-down',
        value: formattedSpeedDown.value.value,
        unit: formattedSpeedDown.value.unit,
      }
    case 'onlineNodes':
      return {
        key: 'onlineNodes',
        label: '在线节点',
        icon: 'tabler:activity-heartbeat',
        value: formatCount(onlineNodeCount.value),
        unit: `/ ${formatCount(totalNodeCount.value)} · 离线 ${formatCount(globeOfflineCount.value)}`,
        mobileValue: `${formatCount(onlineNodeCount.value)} / ${formatCount(totalNodeCount.value)}`,
        mobileDetail: `离线 ${formatCount(globeOfflineCount.value)}`,
      }
    case 'avgCpu':
      return {
        key: 'avgCpu',
        label: '平均 CPU',
        icon: 'tabler:cpu',
        value: formatDecimal(avgCpu.value),
        unit: '%',
      }
    case 'avgGpu':
      return {
        key: 'avgGpu',
        label: '平均 GPU',
        icon: 'tabler:device-desktop-analytics',
        value: avgGpu.value === null ? '-' : formatDecimal(avgGpu.value),
        unit: avgGpu.value === null ? undefined : '%',
        tooltip: formatNodeNames(onlineGpuNodes.value, node => `${node.name}: ${formatDecimal(node.gpu || 0)}%`),
      }
    case 'avgLoad':
      return {
        key: 'avgLoad',
        label: '平均负载',
        icon: 'tabler:chart-line',
        value: formatDecimal(avgLoad.value, 2),
        tooltip: `1m ${formatDecimal(avgLoad.value, 2)}\n5m ${formatDecimal(avgLoad5.value, 2)}\n15m ${formatDecimal(avgLoad15.value, 2)}`,
      }
    case 'swap':
      return {
        key: 'swap',
        label: '交换内存',
        icon: 'icon-park-outline:switch',
        value: formattedSwapUsed.value.value,
        unit: `${formattedSwapUsed.value.unit} / ${formattedSwapTotal.value.value} ${formattedSwapTotal.value.unit}`,
      }
    case 'processes':
      return {
        key: 'processes',
        label: '进程总数',
        icon: 'tabler:list-numbers',
        value: formatCount(totalProcesses.value),
      }
    case 'connections':
      return {
        key: 'connections',
        label: '连接数',
        icon: 'tabler:plug-connected',
        value: formatCount(totalConnectionsTcp.value + totalConnectionsUdp.value),
        tooltip: `TCP ${formatCount(totalConnectionsTcp.value)}\nUDP ${formatCount(totalConnectionsUdp.value)}`,
      }
    case 'cpuCores':
      return {
        key: 'cpuCores',
        label: 'CPU 核心',
        icon: 'tabler:chip',
        value: formatCount(totalCpuCores.value),
        unit: 'Core',
      }
    case 'gpuNodes':
      return {
        key: 'gpuNodes',
        label: 'GPU 节点',
        icon: 'tabler:device-imac',
        value: formatCount(gpuNodes.value.length),
        unit: `/ ${formatCount(totalNodeCount.value)}`,
        tooltip: formatNodeNames(gpuNodes.value, node => `${node.name}: ${node.gpu_name?.trim() || 'GPU'}`),
      }
    case 'gpuPeakNode':
      return {
        key: 'gpuPeakNode',
        label: 'GPU 峰值',
        icon: 'tabler:chart-histogram',
        value: gpuPeakCard.value.value,
        unit: gpuPeakCard.value.unit,
        tooltip: gpuPeakCard.value.tooltip,
      }
    case 'trafficQuota':
      return {
        key: 'trafficQuota',
        label: '流量配额',
        icon: 'tabler:gauge',
        value: trafficQuota.value.limit > 0 ? formatDecimal(trafficQuotaPercentage.value) : '-',
        unit: trafficQuota.value.limit > 0 ? '%' : undefined,
        tooltip: trafficQuota.value.limit > 0
          ? `${formatBytesText(trafficQuota.value.used)} / ${formatBytesText(trafficQuota.value.limit)}`
          : '无限流量',
      }
    case 'trafficPeak':
      return {
        key: 'trafficPeak',
        label: '实时峰值',
        icon: 'tabler:activity',
        value: trafficPeakCard.value.value,
        unit: trafficPeakCard.value.unit,
        tooltip: trafficPeakCard.value.tooltip,
      }
    case 'uploadPeakNode':
      return {
        key: 'uploadPeakNode',
        label: '上行最高',
        icon: 'tabler:arrow-big-up-lines',
        value: uploadPeakCard.value.value,
        unit: uploadPeakCard.value.unit,
        tooltip: uploadPeakCard.value.tooltip,
      }
    case 'downloadPeakNode':
      return {
        key: 'downloadPeakNode',
        label: '下行最高',
        icon: 'tabler:arrow-big-down-lines',
        value: downloadPeakCard.value.value,
        unit: downloadPeakCard.value.unit,
        tooltip: downloadPeakCard.value.tooltip,
      }
    case 'offlineNodes':
      return {
        key: 'offlineNodes',
        label: '离线节点',
        icon: 'tabler:plug-connected-x',
        value: formatCount(offlineNodes.value.length),
        unit: `/ ${formatCount(totalNodeCount.value)}`,
        tooltip: formatNodeNames(offlineNodes.value),
      }
    case 'highLoadNodes':
      return {
        key: 'highLoadNodes',
        label: '高负载节点',
        icon: 'tabler:alert-triangle',
        value: formatCount(highLoadNodes.value.length),
        unit: `/ ${formatCount(onlineNodeCount.value)}`,
        tooltip: formatNodeNames(highLoadNodes.value, (node) => {
          const metrics = getHighLoadMetrics(node, appStore.homeHighLoadThreshold)
          return `${node.name}: ${metrics.map(metric => `${metric.label} ${formatDecimal(metric.percentage)}%`).join(' / ')}`
        }),
      }
    case 'expiringNodes':
      return {
        key: 'expiringNodes',
        label: '即将到期',
        icon: 'tabler:calendar-exclamation',
        value: formatCount(expiringNodes.value.length),
        unit: '台',
        tooltip: formatNodeNames(expiringNodes.value, formatExpiryNode),
      }
    case 'trafficWarnings':
      return {
        key: 'trafficWarnings',
        label: '流量预警',
        icon: 'tabler:traffic-cone',
        value: formatCount(trafficWarningNodes.value.length),
        unit: '台',
        tooltip: formatNodeNames(trafficWarningNodes.value, node => `${node.name}: ${formatDecimal(getTrafficUsedPercentage(node))}%`),
      }
    case 'connectionPeakNode':
      return {
        key: 'connectionPeakNode',
        label: '连接峰值',
        icon: 'tabler:plug-connected',
        value: connectionPeakNode.value ? formatCount(connectionPeakNode.value.value) : '-',
        tooltip: connectionPeakTooltip.value,
      }
    case 'regionDistribution':
      return {
        key: 'regionDistribution',
        label: '地区分布',
        icon: 'tabler:map-pin',
        value: formatCount(regionDistribution.value.length),
        unit: '个',
        tooltip: formatDistributionTooltip(regionDistribution.value),
      }
    case 'systemDistribution':
      return {
        key: 'systemDistribution',
        label: '系统分布',
        icon: 'tabler:device-desktop',
        value: systemDistribution.value[0]?.[0] ?? '-',
        unit: systemDistribution.value[0] ? `${systemDistribution.value[0][1]} 台` : undefined,
        tooltip: formatDistributionTooltip(systemDistribution.value),
      }
    case 'virtualizationDistribution':
      return {
        key: 'virtualizationDistribution',
        label: '虚拟化',
        icon: 'tabler:box-multiple',
        value: virtualizationDistribution.value[0]?.[0] ?? '-',
        unit: virtualizationDistribution.value[0] ? `${virtualizationDistribution.value[0][1]} 台` : undefined,
        tooltip: formatDistributionTooltip(virtualizationDistribution.value),
      }
    case 'monthlyCost':
      return {
        key: 'monthlyCost',
        label: '月费用估算',
        icon: 'tabler:calendar-dollar',
        value: monthlyCostCard.value.value,
        unit: monthlyCostCard.value.unit,
      }
    case 'yearlyCost':
      return {
        key: 'yearlyCost',
        label: '年费用估算',
        icon: 'tabler:receipt-2',
        value: yearlyCostCard.value.value,
        unit: yearlyCostCard.value.unit,
      }
    default:
      return getCardDefinition('memory')
  }
}

const visibleCards = computed(() => appStore.generalCardOrder.map(getCardDefinition))
const showEarth = computed(() => !appStore.hideEarth)
const shouldRenderHeader = computed(() => totalNodeCount.value > 0 || visibleCards.value.length > 0)
const cardClass = 'group relative z-10 h-full min-w-0 bg-card border-border hover:bg-secondary transition-all'
const unitClass = 'min-w-0 text-xs font-medium text-muted-foreground truncate'

function getCardPositionClass(_index: number): string {
  return 'min-h-24 md:min-h-26'
}

// ==================== 观测台驾驶舱 ====================
// 版式借观测台手法（不对称、巨型在线数靠左、金色点阵地球靠右、底部指标横带），
// 展示信息全用 Datum 自己的：在线/地区、配额流量、剩余价值+月均、实时速率折线、到期提醒。
// Komari 没有「今日流量」口径，配额格副行用累计上下行替代，不编造今日数。
const onlinePct = computed(() => totalNodeCount.value > 0 ? Math.round(onlineNodeCount.value / totalNodeCount.value * 100) : 0)
const regionChips = computed(() => {
  const map = new Map<string, { code: string, name: string, count: number, online: number }>()
  for (const node of summaryNodes.value) {
    const name = getRegionDisplayName(node.region)
    if (!name)
      continue
    const code = getRegionCode(node.region)
    const entry = map.get(code) ?? { code, name, count: 0, online: 0 }
    entry.count += 1
    if (node.online)
      entry.online += 1
    map.set(code, entry)
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count)
})
const expirySummary = computed(() => {
  const dated = summaryNodes.value
    .map(node => ({ node, days: getExpiryDays(node) }))
    .filter((e): e is { node: NodeData, days: number } => e.days !== null && e.node.price !== 0)
    .sort((a, b) => a.days - b.days)
  return {
    expired: dated.filter(e => e.days < 0).length,
    within: dated.filter(e => e.days >= 0 && e.days <= appStore.homeExpiringDays).length,
    nearest: dated.find(e => e.days >= 0) ?? null,
  }
})
// 实时速率折线：客户端滚动采样全群上下行（每次数据刷新一个点，留 48 点）
const speedHistory = ref<Array<{ up: number, down: number }>>([])
watch(totalSpeed, (v) => {
  speedHistory.value = [...speedHistory.value.slice(-47), { up: v.up, down: v.down }]
})
function sparkPoints(key: 'up' | 'down'): string {
  const h = speedHistory.value
  if (h.length < 2)
    return '0,26 100,26'
  const max = Math.max(...h.map(e => Math.max(e.up, e.down)), 1)
  return h.map((e, i) => `${(i / (h.length - 1) * 100).toFixed(1)},${(28 - e[key] / max * 24).toFixed(1)}`).join(' ')
}
const quotaUsedText = computed(() => formatBytesSplit(trafficQuota.value.used, appStore.byteDecimals))
const quotaLimitText = computed(() => formatBytesSplit(trafficQuota.value.limit, appStore.byteDecimals))
const cumulativeMobileText = computed(() => {
  const down = formattedTrafficDown.value
  const up = formattedTrafficUp.value
  return down.unit === up.unit
    ? `累计 ↓ ${down.value} ↑ ${up.value} ${down.unit}`
    : `累计 ↓ ${down.value} ${down.unit} ↑ ${up.value} ${up.unit}`
})

function activateCard(card: GeneralMetricCard) {
  if (card.action === 'financeDetails')
    financeDetailsOpen.value = true
}

function handleCardKeydown(event: KeyboardEvent, card: GeneralMetricCard) {
  if (!card.action || (event.key !== 'Enter' && event.key !== ' '))
    return
  event.preventDefault()
  activateCard(card)
}

function updateFinanceCurrency(currency: CurrencyCode) {
  financeCurrency.value = currency
  financeHelper.setStoredFinanceCurrency(currency)
}

function updateExcludeFreeNodes(exclude: boolean) {
  excludeFreeNodes.value = exclude
  financeHelper.setExcludeFreeNodes(exclude)
}

function updateExchangeRate(currency: CurrencyCode, value: number) {
  financeHelper.setExchangeRateOverride(currency, value)
  exchangeRates.value = { ...exchangeRates.value, [currency]: value, CNY: 1 }
}

function resetExchangeRates() {
  financeHelper.clearExchangeRateOverrides()
  exchangeRates.value = { ...dailyExchangeRates.value }
}

onMounted(async () => {
  financeCurrency.value = financeHelper.getStoredFinanceCurrency()
  excludeFreeNodes.value = financeHelper.shouldExcludeFreeNodes()

  const { rates, source, updatedAt } = await financeHelper.getDailyExchangeRates()
  dailyExchangeRates.value = rates
  exchangeRates.value = financeHelper.applyExchangeRateOverrides(rates)
  exchangeRateSource.value = source
  exchangeRateUpdatedAt.value = updatedAt
})
</script>

<template>
  <section v-if="shouldRenderHeader" aria-label="集群实时概况" class="obs relative overflow-x-clip px-4 pb-2 pt-[18px] sm:px-6 lg:pt-[26px]">
    <div class="obs-hero relative z-10 grid items-center gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(330px,42%)] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_470px] min-[1720px]:grid-cols-[minmax(0,1fr)_510px]">
      <div class="obs-hero-text min-w-0 lg:pl-2">
        <div class="obs-eyebrow">
          <span>00 · Observatory</span>
          <span aria-hidden="true" class="size-1.5 rounded-full" :class="globeOfflineCount > 0 ? 'bg-rose-500' : 'bg-emerald-600'" />
          <span class="obs-eyebrow-status tracking-[0.04em]">{{ globeOfflineCount > 0 ? `${globeOfflineCount} 台离线` : '全部在线' }}</span>
          <span class="obs-rule" />
          <span class="hidden opacity-70 sm:inline">Datum</span>
        </div>
        <div class="obs-big-row mt-[18px] flex items-baseline gap-3.5">
          <span class="obs-big">{{ onlineNodeCount }}</span>
          <span class="obs-big-total">/ {{ totalNodeCount }}</span>
          <span class="obs-big-label hidden sm:block">Nodes<br>Online</span>
        </div>
        <p class="obs-status">
          <span class="obs-status-main">{{ onlinePct }}% 节点在线<span aria-hidden="true" class="datum-sep" />{{ regionChips.length }} 个地区互联</span><span aria-hidden="true" class="datum-sep obs-status-sep-time" /><span class="obs-status-time">{{ currentDateText }} {{ currentTimeText }}</span>
        </p>
        <div v-if="regionChips.length > 0" class="obs-regions relative z-20 mt-[22px] flex flex-wrap items-center gap-2" :data-count="regionChips.length">
          <span class="obs-big-label obs-regions-label mr-1 shrink-0 !pb-0">Regions</span>
          <span
            v-for="r in regionChips" :key="r.code"
            class="obs-chip" :title="`${r.name}：${r.online}/${r.count} 在线`"
          >
            <img loading="lazy" :src="`/images/flags/${r.code}.svg`" :alt="r.code" class="h-4 w-[23px] shrink-0 rounded-[2px] object-cover">
            {{ r.name }}<span class="obs-chip-n">{{ r.count }}</span>
            <span v-if="r.online < r.count" aria-hidden="true" class="size-1.5 rounded-full bg-rose-500" />
          </span>
        </div>
      </div>
      <div v-if="showEarth" class="obs-globe-wrap relative h-[264px] min-w-0 sm:h-[300px] lg:h-[340px] xl:h-[368px] min-[1720px]:h-[396px]">
        <div class="obs-orbits" aria-hidden="true">
          <i /><i /><i /><i />
        </div>
        <NodeEarthLineGridGlobe v-if="appStore.earthRenderer === 'line-grid'" :nodes="globeNodes" />
        <NodeEarthCobeGlobe v-else :nodes="globeNodes" />
      </div>
    </div>

    <div class="obs-band relative z-10 mt-2.5 grid grid-cols-2 lg:grid-cols-[1.1fr_1fr_1.5fr_1.1fr]">
      <div class="obs-cell obs-cell-quota" data-no="A-1">
        <div class="obs-k">
          配额流量 · Quota
        </div>
        <template v-if="trafficQuota.limit > 0">
          <div class="obs-v">
            {{ quotaUsedText.value }}<small>{{ quotaUsedText.unit }} / {{ quotaLimitText.value }} {{ quotaLimitText.unit }}</small>
          </div>
          <div class="obs-track" role="img" :aria-label="`配额已用 ${trafficQuotaPercentage.toFixed(1)}%`">
            <i :style="{ width: `${Math.min(100, trafficQuotaPercentage)}%` }" :class="trafficQuotaPercentage >= 85 && 'obs-track-warn'" />
          </div>
          <div class="obs-s">
            <span class="obs-s-seg">已用 {{ trafficQuotaPercentage.toFixed(1) }}%</span><span aria-hidden="true" class="datum-sep" /><span class="obs-s-seg obs-s-wide">累计 ↓ {{ formattedTrafficDown.value }} {{ formattedTrafficDown.unit }}</span> <span class="obs-s-seg obs-s-wide">↑ {{ formattedTrafficUp.value }} {{ formattedTrafficUp.unit }}</span><span class="obs-s-seg obs-s-mobile">{{ cumulativeMobileText }}</span>
          </div>
        </template>
        <template v-else>
          <div class="obs-v">
            {{ totalTrafficTooltip.value }}<small>{{ totalTrafficTooltip.unit }}</small>
          </div>
          <div class="obs-s">
            <span class="obs-s-seg">累计流量</span><span aria-hidden="true" class="datum-sep" /><span class="obs-s-seg">无配额节点</span><span aria-hidden="true" class="datum-sep" /><span class="obs-s-seg obs-s-wide">↓ {{ formattedTrafficDown.value }} {{ formattedTrafficDown.unit }}</span> <span class="obs-s-seg obs-s-wide">↑ {{ formattedTrafficUp.value }} {{ formattedTrafficUp.unit }}</span><span class="obs-s-seg obs-s-mobile">{{ cumulativeMobileText }}</span>
          </div>
        </template>
      </div>
      <div
        class="obs-cell obs-cell-value" data-no="A-2"
        :class="showPrice && 'cursor-pointer'" :role="showPrice ? 'button' : undefined" :tabindex="showPrice ? 0 : undefined"
        :aria-label="showPrice ? '查看剩余价值明细' : undefined"
        @click="showPrice && (financeDetailsOpen = true)"
        @keydown.enter="showPrice && (financeDetailsOpen = true)"
      >
        <div class="obs-k">
          剩余价值 · Value
        </div>
        <div class="obs-v">
          {{ showPrice ? `${formattedRemainingValue.symbol}${formattedRemainingValue.value}` : '***' }}
        </div>
        <div class="obs-s">
          <span class="obs-s-seg">月均 {{ monthlyCostCard.value }}</span><span class="obs-s-seg obs-s-mobile">年均 {{ yearlyCostCard.value }}</span><template v-if="showPrice">
            <span aria-hidden="true" class="datum-sep" /><span class="obs-s-seg obs-s-hint">点击看明细</span>
          </template>
        </div>
      </div>
      <div class="obs-cell obs-cell-speed" data-no="A-3">
        <div class="obs-k">
          实时速率 · Throughput
        </div>
        <div class="obs-speeds mt-1 flex items-end gap-5">
          <span class="obs-v !mt-0">↓ {{ formattedSpeedDown.value }}<small>{{ formattedSpeedDown.unit }}</small></span>
          <span class="obs-v !mt-0">↑ {{ formattedSpeedUp.value }}<small>{{ formattedSpeedUp.unit }}</small></span>
        </div>
        <svg class="obs-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
          <polyline :points="sparkPoints('down')" class="obs-spark-down" />
          <polyline :points="sparkPoints('up')" class="obs-spark-up" />
        </svg>
      </div>
      <div class="obs-cell obs-cell-expiry" data-no="A-4">
        <div class="obs-k">
          到期提醒 · Expiry
        </div>
        <div class="obs-v">
          <template v-if="expirySummary.nearest">
            {{ expirySummary.nearest.days }}<small>天后最近到期</small>
          </template>
          <template v-else>
            —
          </template>
        </div>
        <div class="obs-s" :title="expirySummary.nearest?.node.name">
          <template v-if="expirySummary.expired > 0">
            <span class="obs-s-seg">{{ expirySummary.expired }} 台已过期</span><span aria-hidden="true" class="datum-sep" />
          </template><span class="obs-s-seg">{{ appStore.homeExpiringDays }} 天内 {{ expirySummary.within }} 台</span><template v-if="expirySummary.nearest">
            <span aria-hidden="true" class="datum-sep" /><span class="obs-s-name">{{ expirySummary.nearest.node.name }}</span>
          </template>
        </div>
      </div>
    </div>

    <div v-if="visibleCards.length > 0" class="obs-cards relative z-10 mt-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      <CardX
        v-for="(card, index) in visibleCards"
        :key="card.key"
        :data-general-card-key="card.key"
        hoverable
        class="@container" :class="[cardClass, getCardPositionClass(index), card.action && 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring']"
        content-class="h-full !p-3"
        :role="card.action ? 'button' : undefined"
        :tabindex="card.action ? 0 : undefined"
        :aria-label="card.action ? `查看${card.label}明细` : undefined"
        @click="activateCard(card)"
        @keydown="handleCardKeydown($event, card)"
      >
        <div class="flex h-full flex-col justify-between gap-2">
          <div class="flex items-start justify-between gap-2">
            <span class="flex min-w-0 items-baseline gap-1.5">
              <span class="shrink-0 text-[11px] font-[650] tracking-[0.1em] text-[var(--obs-gold)]">{{ String(index + 1).padStart(2, '0') }}</span>
              <span class="truncate text-[12.5px] font-[650] text-muted-foreground">{{ card.label }}</span>
            </span>
            <Icon
              :icon="card.icon" :width="18" :height="18"
              class="shrink-0 text-muted-foreground/60 group-hover:text-muted-foreground transition-colors"
            />
          </div>
          <DataTooltip
            as="span"
            placement="top"
            :content="card.tooltip"
            class="block w-full min-w-0"
            content-class="whitespace-pre px-2 py-1 left-0 -translate-x-0 leading-normal"
          >
            <Transition v-bind="metricSwitchTransitionProps">
              <div
                :key="`${card.key}-${summaryTransitionKey}`"
                class="min-w-0"
                :style="getMetricSwitchStyle(index)"
              >
                <div v-if="card.pairedValues" class="flex min-w-0 flex-col gap-1.5">
                  <span data-general-card-mobile-value class="obs-pair">
                    <span class="obs-pair-label">{{ card.pairedValues.primary.label }}</span><span class="obs-pair-value">{{ card.pairedValues.primary.value }}</span><span class="obs-pair-unit">{{ card.pairedValues.primary.unit }}</span>
                  </span>
                  <span data-general-card-mobile-detail class="obs-pair">
                    <span class="obs-pair-label">{{ card.pairedValues.secondary.label }}</span><span class="obs-pair-value">{{ card.pairedValues.secondary.value }}</span><span class="obs-pair-unit">{{ card.pairedValues.secondary.unit }}</span>
                  </span>
                </div>
                <div v-else class="flex min-w-0 flex-col gap-1 md:hidden">
                  <span data-general-card-mobile-value class="block min-w-0 whitespace-nowrap text-[clamp(17px,5vw,19px)] font-bold leading-tight tracking-tight tabular-nums">
                    {{ card.mobileValue ?? `${card.value}${card.unit ? ` ${card.unit}` : ''}` }}
                  </span>
                  <span v-if="card.mobileDetail" data-general-card-mobile-detail class="block min-w-0 whitespace-nowrap leading-tight tabular-nums" :class="card.key === 'netSpeed' ? 'text-[clamp(17px,5vw,19px)] font-bold tracking-tight text-foreground' : 'text-sm font-medium text-muted-foreground'">
                    {{ card.mobileDetail }}
                  </span>
                </div>
                <div v-if="!card.pairedValues" class="hidden min-w-0 items-baseline gap-1 md:flex">
                  <span data-general-card-value class="dw-figure min-w-0 max-w-full truncate text-3xl font-[650] leading-none tracking-[-0.02em]">
                    {{ card.value }}
                  </span>
                  <span v-if="card.unit" data-general-card-unit :class="unitClass">
                    {{ card.unit }}
                  </span>
                </div>
              </div>
            </Transition>
          </DataTooltip>
        </div>
      </CardX>
    </div>
  </section>

  <FinanceDetailsDialog
    v-if="financeDetailsOpen"
    v-model:open="financeDetailsOpen"
    :nodes="summaryNodes"
    :rates="exchangeRates"
    :source="exchangeRateSource"
    :rates-updated-at="exchangeRateUpdatedAt"
    :currency="financeCurrency"
    :exclude-free="excludeFreeNodes"
    :now="currentTime"
    @update:currency="updateFinanceCurrency"
    @update:exclude-free="updateExcludeFreeNodes"
    @update:rate="updateExchangeRate"
    @reset-rates="resetExchangeRates"
  />
</template>

<style scoped>
.metric-switch-enter-active,
.metric-switch-leave-active {
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 180ms ease;
}

.metric-switch-enter-active {
  transition-delay: var(--metric-switch-delay, 0ms);
}

.metric-switch-enter-from {
  opacity: 0;
  transform: translateY(6px);
  filter: blur(3px);
}

.metric-switch-leave-to {
  opacity: 0;
  transform: translateY(-4px);
  filter: blur(2px);
}

@media (prefers-reduced-motion: reduce) {
  .metric-switch-enter-active,
  .metric-switch-leave-active {
    transition: none;
    transition-delay: 0ms;
  }

  .metric-switch-enter-from,
  .metric-switch-leave-to {
    opacity: 1;
    transform: none;
    filter: none;
  }
}

/* rev2 驾驶舱：星尘只铺本区块，强调色走细线/编号，数字 600/650 立得住，hero 压矮不留中段空洞 */
.obs::before {
  content: '';
  position: absolute;
  inset: -6px 0 0;
  z-index: 0;
  pointer-events: none;
  background-image:
    radial-gradient(1.2px 1.2px at 14% 22%, var(--obs-gold-soft), transparent 100%),
    radial-gradient(1px 1px at 38% 12%, var(--obs-gold-soft), transparent 100%),
    radial-gradient(1.6px 1.6px at 66% 30%, var(--obs-gold-soft), transparent 100%),
    radial-gradient(1px 1px at 84% 16%, var(--obs-gold-soft), transparent 100%),
    radial-gradient(1.2px 1.2px at 26% 58%, var(--obs-gold-soft), transparent 100%),
    radial-gradient(1px 1px at 52% 72%, var(--obs-gold-soft), transparent 100%),
    radial-gradient(1.5px 1.5px at 92% 62%, var(--obs-gold-soft), transparent 100%),
    radial-gradient(1px 1px at 6% 84%, var(--obs-gold-soft), transparent 100%);
  background-size:
    540px 420px,
    680px 500px,
    760px 560px,
    620px 460px,
    700px 520px,
    580px 440px,
    820px 600px,
    660px 480px;
  opacity: 0.5;
  -webkit-mask-image: linear-gradient(180deg, transparent, black 14%, black 82%, transparent);
  mask-image: linear-gradient(180deg, transparent, black 14%, black 82%, transparent);
}
:global(.dark) .obs::before {
  opacity: 0.85;
}
.obs-eyebrow {
  display: flex;
  align-items: center;
  gap: 12px;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--obs-gold);
}
.obs-eyebrow-status {
  color: var(--obs-ink);
}
.obs-rule {
  flex: 1;
  border-bottom: 1px solid var(--obs-line);
}
.obs-big,
.obs-big-total,
.obs-v {
  color: var(--obs-ink);
  font-variant-numeric: tabular-nums;
}
.obs-big {
  font-size: clamp(84px, 8vw, 124px);
  font-weight: 600;
  letter-spacing: -0.04em;
  line-height: 1;
}
.obs-big-total {
  font-size: clamp(36px, 3.4vw, 52px);
  font-weight: 500;
  letter-spacing: -0.04em;
  line-height: 1;
  opacity: 0.42;
}
.obs-big-label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.14em;
  line-height: 1.55;
  text-transform: uppercase;
  color: var(--obs-gold);
  padding-bottom: 8px;
}
/* v1.0.5：状态行与地区芯片加雄厚（650 近墨/近白、字号大一档），仍明显低于巨型在线数 */
.obs-status {
  margin-top: 10px;
  font-size: 16.5px;
  font-weight: 650;
  line-height: 1.55;
  color: var(--obs-ink);
  font-variant-numeric: tabular-nums;
}
.obs-band {
  border-top: 1px solid var(--obs-line);
}
.obs-cell {
  padding: 15px 20px 12px;
  min-width: 0;
  position: relative;
  /* 数字按格宽收敛：窄格先收字号，而不是 nowrap 溢出压到邻格上 */
  container-type: inline-size;
}
.obs-cell::after {
  content: attr(data-no);
  position: absolute;
  top: 14px;
  right: 14px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--obs-gold-soft);
}
@media (min-width: 1024px) {
  .obs-cell + .obs-cell {
    border-left: 1px solid var(--obs-line);
  }
}
.obs-k {
  font-size: 12.5px;
  font-weight: 700;
  /* 中文标签在前，字距只给一点呼吸，不拉开中文 */
  letter-spacing: 0.06em;
  color: var(--obs-gold);
}
.obs-v {
  margin-top: 5px;
  font-size: clamp(20px, 13.5cqi, 28px);
  font-weight: 650;
  line-height: 1.15;
  letter-spacing: -0.02em;
  white-space: nowrap;
}
.obs-v small {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--muted-foreground);
  margin-left: 5px;
  letter-spacing: 0;
}
.obs-s {
  margin-top: 5px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.obs-track {
  margin-top: 9px;
  height: 2px;
  background: var(--obs-line);
}
.obs-track i {
  display: block;
  height: 100%;
  background: var(--obs-gold);
  transition: width 0.6s ease;
}
.obs-track i.obs-track-warn {
  background: var(--destructive);
}
.obs-spark {
  margin-top: 6px;
  width: 100%;
  height: 30px;
  display: block;
}
.obs-spark polyline {
  fill: none;
  stroke-width: 2.4;
  vector-effect: non-scaling-stroke;
  stroke-linejoin: round;
}
.obs-spark-down {
  stroke: var(--obs-gold);
}
.obs-spark-up {
  stroke: var(--obs-gold-soft);
  stroke-width: 1.8;
  stroke-dasharray: 4 3;
}
/* 6-8 个地区时先把芯片行收窄，换行只会落到 3+3 / 4+3 / 4+4，不留 6+1 孤行；
   宽到一排能舒服放下时再放开（左栏宽度随断点跳变，所以断点按芯片数分别给） */
.obs-regions[data-count='6'] {
  max-width: 560px;
}
.obs-regions[data-count='7'],
.obs-regions[data-count='8'] {
  max-width: 630px;
}
@media (min-width: 1500px) {
  .obs-regions[data-count='6'],
  .obs-regions[data-count='7'] {
    max-width: none;
  }
}
.obs-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 13px;
  border: 1px solid var(--obs-line);
  border-radius: 9999px;
  font-size: 14.5px;
  font-weight: 650;
  color: var(--obs-ink);
  background: var(--card-surface);
  white-space: nowrap;
}
.obs-chip-n {
  color: var(--obs-ink);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.obs-orbits {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  pointer-events: none;
}
.obs-orbits i {
  position: absolute;
  border-radius: 9999px;
  border: 1px solid var(--obs-line);
}
.obs-orbits i:nth-child(1) {
  width: min(368px, 86%);
  aspect-ratio: 1;
  border-style: dashed;
  opacity: 0.55;
}
.obs-orbits i:nth-child(2) {
  width: min(420px, 96%);
  aspect-ratio: 1;
  opacity: 0.35;
}
.obs-orbits i:nth-child(3) {
  width: min(420px, 96%);
  height: 1px;
  border: 0;
  border-top: 1px solid var(--obs-line);
  opacity: 0.4;
  border-radius: 0;
}
.obs-orbits i:nth-child(4) {
  width: 1px;
  height: min(420px, 104%);
  border: 0;
  border-left: 1px solid var(--obs-line);
  opacity: 0.4;
  border-radius: 0;
}

/* ===== v1.0.7 手机端重排 =====
   指标带在 lg 以下不再硬塞两列：配额/价值两列，实时上下行和到期整行；
   副行按段换行读完整，不留省略号半截话。数字靠容器收敛，不靠改小改淡。 */
.obs-s-seg {
  white-space: nowrap;
}
.obs-s-mobile {
  display: none;
}
.obs-pair {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  white-space: nowrap;
  font-size: clamp(18px, 11cqi, 21px);
  font-weight: 650;
  line-height: 1.2;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  color: var(--foreground);
}
.obs-pair-label {
  flex: none;
  min-width: 2em;
  font-size: 12.5px;
  font-weight: 650;
  letter-spacing: 0;
  color: var(--muted-foreground);
}
.obs-pair-unit {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0;
  color: var(--muted-foreground);
}
/* 窄桌面以下副行按段排：整段换行、段间靠间隙，分隔点收起免得落在行尾 */
@media (max-width: 1399px) {
  .obs-s {
    display: flex;
    flex-wrap: wrap;
    column-gap: 12px;
    row-gap: 1px;
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
    line-height: 1.55;
  }
  .obs-s .datum-sep {
    display: none;
  }
}
@media (max-width: 1023px) {
  .obs-cell-speed,
  .obs-cell-expiry {
    grid-column: 1 / -1;
    border-top: 1px solid var(--obs-line);
  }
  .obs-cell-value {
    border-left: 1px solid var(--obs-line);
  }
  .obs-cell {
    padding: 14px 14px 12px;
  }
  /* 左缘和 hero 文字对齐，图纸边距只留一层 */
  .obs-cell-quota,
  .obs-cell-speed,
  .obs-cell-expiry {
    padding-left: 0;
  }
  .obs-cell-value,
  .obs-cell-speed,
  .obs-cell-expiry {
    padding-right: 0;
  }
  .obs-cell::after {
    top: 13px;
    right: 2px;
  }
  .obs-cell-quota::after {
    right: 14px;
  }
  .obs-k {
    padding-right: 36px;
  }
  .obs-s-name {
    overflow-wrap: anywhere;
  }
  /* 配额总量段放不下就整段落第二行，不横向溢出 */
  .obs-cell-quota .obs-v {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 5px;
    white-space: normal;
  }
  .obs-cell-quota .obs-v small {
    margin-left: 0;
    white-space: nowrap;
  }
  .obs-speeds {
    gap: 28px;
  }
  .obs-speeds .obs-v {
    font-size: clamp(24px, 8cqi, 28px);
  }
  .obs-spark {
    height: 34px;
    margin-top: 8px;
  }
}
@media (max-width: 639px) {
  /* v1.0.8：节奏对齐 DStatus 手机端——状态 → 地球 → 地区芯片当图例 → 指标带。
     左栏 display:contents 后子项直接进 hero 网格按 order 排，DOM 与桌面结构都不动。 */
  .obs {
    padding-top: 14px;
  }
  .obs-hero {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
  .obs-hero-text {
    display: contents;
  }
  .obs-eyebrow {
    order: 1;
    gap: 10px;
    font-size: 12px;
  }
  .obs-big-row {
    order: 2;
    margin-top: 8px;
  }
  /* v1.0.10：用户说手机首屏「和 DStatus 差不多就行」，尺寸直接对齐 DStatus v1.0.4
     实测档位——巨型数字 74px 固定（430/390 同档，不再随屏宽浮动）、总数 34px */
  .obs-big {
    font-size: 74px;
    font-weight: 650;
  }
  .obs-big-total {
    font-size: 34px;
  }
  .obs-status {
    order: 3;
    margin-top: 6px;
    font-size: 16px;
    font-weight: 650;
    line-height: 1.4;
  }
  /* 主状态一行雄厚读完；日期时间弱化为小字第二行，不再跟主状态抢分量 */
  .obs-status-main {
    white-space: nowrap;
  }
  .obs-status-sep-time {
    display: none;
  }
  .obs-status-time {
    display: block;
    margin-top: 3px;
    font-size: 12.5px;
    font-weight: 550;
    letter-spacing: 0.02em;
    color: var(--muted-foreground);
    white-space: nowrap;
  }
  /* v1.0.10 地球对齐 DStatus：DStatus 容器 256px、球径约 232px；这边 cobe 手机
     scale 1.12 让球径 = 容器高 × 0.896，容器 259px 正好球径 232px（430/390 同档，
     容器仍出血到屏宽给标签留横向余量）。v1.0.7 被说地球又小又淡，病根是淡+
     标签扎堆+芯片三行+重复卡，那些在 v1.0.8 都修了——深墨点阵、85°E 视角、
     标签避让、两行图例、用量卡去重全保留，只把尺寸收回 DStatus 档。
     轨道圈同 DStatus 的 270/310px。 */
  .obs-globe-wrap {
    order: 4;
    height: 259px;
    margin: 2px -16px 0;
  }
  .obs-orbits i:nth-child(1) {
    width: 270px;
  }
  .obs-orbits i:nth-child(2),
  .obs-orbits i:nth-child(3) {
    width: 310px;
  }
  .obs-orbits i:nth-child(4) {
    height: 310px;
  }
  /* 芯片当地球图例：REGIONS 标签收起免得占行，内边距/旗帜微收、字号不降，
     7 个地区在 390/430 都整齐两行（4+3） */
  .obs-regions {
    order: 5;
    margin-top: 10px !important;
    gap: 6px;
  }
  .obs-regions-label {
    display: none;
  }
  .obs-chip {
    height: 33px;
    padding: 0 10px;
    gap: 5px;
    font-size: 14.5px;
  }
  .obs-chip img {
    width: 19px;
    height: 13px;
  }
  /* 指标带：内边距收紧，配额副行收拢成「已用% / 累计 ↓↑」两行，
     不再三行竖排撑高格子、让价值格空一半 */
  .obs-band {
    margin-top: 14px;
  }
  .obs-cell {
    padding-top: 12px;
    padding-bottom: 10px;
  }
  .obs-cell::after {
    top: 11px;
  }
  .obs-s {
    line-height: 1.5;
    row-gap: 0;
  }
  .obs-s-wide {
    display: none;
  }
  .obs-s-mobile {
    display: inline;
  }
  .obs-cell-quota .obs-s,
  .obs-cell-value .obs-s {
    flex-direction: column;
    align-items: flex-start;
  }
  .obs-track {
    margin-top: 8px;
  }
  /* 折线别跟到期之间留空档 */
  .obs-spark {
    height: 24px;
    margin-top: 5px;
  }
  /* 「点击看明细」是次要提示，手机上收起，格子本身可点且有无障碍标签 */
  .obs-cell-value .obs-s-hint,
  .obs-cell-value .datum-sep {
    display: none;
  }
  /* 用量卡去重：实时速率/剩余价值/累计流量/在线节点指标带与首屏都有，
     手机上只留其余卡（默认内存/硬盘并排）；桌面六张原样 */
  .obs-cards {
    margin-top: 12px;
  }
  .obs-cards > [data-general-card-key='netSpeed'],
  .obs-cards > [data-general-card-key='remainingValue'],
  .obs-cards > [data-general-card-key='totalTraffic'],
  .obs-cards > [data-general-card-key='onlineNodes'] {
    display: none;
  }
  .obs-cards > * {
    min-height: 0;
  }
}
@media (max-width: 419px) {
  .obs-regions {
    gap: 5px;
  }
  .obs-chip {
    padding: 0 7px;
    gap: 4px;
  }
  .obs-chip img {
    width: 17px;
    height: 12px;
  }
}
</style>
