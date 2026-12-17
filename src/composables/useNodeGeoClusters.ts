import type { NodeData } from '@/stores/nodes'
import { computed } from 'vue'
import { useNodesStore } from '@/stores/nodes'
import { getCoordByCode } from '@/utils/geoHelper'
import { getRegionCode, getRegionDisplayName } from '@/utils/regionHelper'

interface UseNodeGeoClustersOptions {
  nodes?: () => NodeData[] | undefined
}

export interface RegionCluster {
  id: string
  code: string
  coord: [number, number]
  label: string
  servers: number
  onlineServers: number
}

interface ClusterSummary {
  clusters: RegionCluster[]
  totalServers: number
  onlineServers: number
}

/**
 * 地球地区标记的数据源：口径与首页左侧 REGIONS 汇总完全一致。
 *
 * 两处都读节点配置的地区字段（node.region），用同一对
 * getRegionDisplayName / getRegionCode 解析，所以球上「香港 4」
 * 和左侧芯片「香港 4」永远对得上。锚点取坐标表里该地区的
 * 代表坐标，不再查 IP 地理定位——IP 归属会把配置在新加坡的
 * 节点定位到香港，计数就跟汇总打架。地区没配、解析不出名称
 * 或坐标表里没有的节点不上球，和 REGIONS 跳过它们的规则相同。
 */
export function useNodeGeoClusters(options: UseNodeGeoClustersOptions = {}) {
  const nodesStore = useNodesStore()

  const displayNodes = computed(() => options.nodes?.() ?? nodesStore.visibleNodes)

  const clusterSummary = computed<ClusterSummary>(() => {
    const clustersByCode = new Map<string, RegionCluster>()
    let onlineServers = 0

    for (const node of displayNodes.value) {
      if (node.online)
        onlineServers += 1

      const label = getRegionDisplayName(node.region)
      if (!label)
        continue
      const code = getRegionCode(node.region)
      const coord = getCoordByCode(code)
      if (!coord)
        continue

      let cluster = clustersByCode.get(code)
      if (!cluster) {
        cluster = { id: code.toLowerCase(), code, coord, label, servers: 0, onlineServers: 0 }
        clustersByCode.set(code, cluster)
      }
      cluster.servers += 1
      if (node.online)
        cluster.onlineServers += 1
    }

    return {
      clusters: Array.from(clustersByCode.values()).sort((a, b) => b.servers - a.servers),
      totalServers: displayNodes.value.length,
      onlineServers,
    }
  })

  const regionClusters = computed<RegionCluster[]>(() => clusterSummary.value.clusters)
  const totalServers = computed(() => clusterSummary.value.totalServers)
  const onlineServers = computed(() => clusterSummary.value.onlineServers)
  const offlineServers = computed(() => totalServers.value - onlineServers.value)

  function clusterKey(cluster: RegionCluster) {
    return `${cluster.id}:${cluster.coord[0]},${cluster.coord[1]}:${cluster.label}:${cluster.servers}:${cluster.onlineServers}`
  }

  return {
    displayNodes,
    regionClusters,
    totalServers,
    onlineServers,
    offlineServers,
    clusterKey,
  }
}
