import type { RegionCluster } from '@/composables/useNodeGeoClusters'
import { getCoordByCode } from '@/utils/geoHelper'
import { getRegionDisplayName } from '@/utils/regionHelper'

/**
 * 地球标记的地区聚合与飞线几何（点阵 cobe 与线状 line-grid 共用）。
 *
 * useNodeGeoClusters 按 IP 城市聚簇，直接上球会把美国、东亚糊成一团旗。
 * 这里再按国家/地区代码聚合一次，锚点取国家坐标，口径与 DStatus 版
 * 的地区标记一致：一个地区一个标记，芯片上写地区名与节点数。
 */

export interface GlobeRegion {
  code: string
  name: string
  /** [lat, lng] */
  coord: [number, number]
  servers: number
  onlineServers: number
}

export function aggregateGlobeRegions(clusters: RegionCluster[]): GlobeRegion[] {
  const byCode = new Map<string, GlobeRegion & { latSum: number, lngSum: number }>()
  for (const cluster of clusters) {
    const code = cluster.code?.toUpperCase()
    if (!code)
      continue
    let region = byCode.get(code)
    if (!region) {
      region = {
        code,
        name: getRegionDisplayName(code) || cluster.label || code,
        coord: cluster.coord,
        servers: 0,
        onlineServers: 0,
        latSum: 0,
        lngSum: 0,
      }
      byCode.set(code, region)
    }
    region.servers += cluster.servers
    region.onlineServers += cluster.onlineServers
    region.latSum += cluster.coord[0] * cluster.servers
    region.lngSum += cluster.coord[1] * cluster.servers
  }
  return Array.from(byCode.values())
    .map(({ latSum, lngSum, ...region }) => ({
      ...region,
      // 国家锚点优先；坐标表没有的地区退回城市簇的加权中心
      coord: getCoordByCode(region.code)
        ?? [latSum / Math.max(1, region.servers), lngSum / Math.max(1, region.servers)] as [number, number],
    }))
    .sort((a, b) => b.servers - a.servers || a.code.localeCompare(b.code))
}

/** 芯片上的节点数：全在线只写总数，有离线写 在线/总数（与 DStatus 版同口径） */
export function regionCountText(region: GlobeRegion): string {
  return region.onlineServers < region.servers
    ? `${region.onlineServers}/${region.servers}`
    : `${region.servers}`
}

/** 状态点颜色：全在线绿、部分离线琥珀、全离线玫红（两版同值） */
export function regionStatusColor(region: GlobeRegion): string {
  if (region.onlineServers <= 0)
    return '#f43f5e'
  if (region.onlineServers < region.servers)
    return '#f59e0b'
  return '#10b981'
}

/**
 * 飞线骨干：按经度把地区环状串联，而不是单点放射或两两全连，
 * 地区再多也至多 8 条弧。地区超过 8 个时只让节点最多的 8 个入网。
 */
export function backbonePairs(regions: GlobeRegion[]): Array<[GlobeRegion, GlobeRegion]> {
  if (regions.length < 2)
    return []
  const sorted = [...regions]
    .slice(0, 8)
    .sort((a, b) => a.coord[1] - b.coord[1])
  const pairs: Array<[GlobeRegion, GlobeRegion]> = []
  for (let i = 0; i < sorted.length - 1; i++)
    pairs.push([sorted[i]!, sorted[i + 1]!])
  if (sorted.length >= 3)
    pairs.push([sorted.at(-1)!, sorted[0]!])
  return pairs
}

export interface ArcSample {
  /** [lat, lng] */
  coord: [number, number]
  /** 抬升量（球半径的比例），投影后按距球心距离放大 */
  lift: number
  t: number
}

function toUnit([lat, lng]: [number, number]): [number, number, number] {
  const phi = lat * Math.PI / 180
  const lambda = lng * Math.PI / 180
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)]
}

/**
 * 两点间大圆弧采样：单位向量 slerp 贴球面走，抬升量随弧长长，
 * 近距弧（香港—日本）只微微拱起，跨洋弧才高高挑出球缘。
 */
export function arcSamples(from: [number, number], to: [number, number], steps = 56): ArcSample[] {
  const a = toUnit(from)
  const b = toUnit(to)
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  const angle = Math.acos(dot)
  if (angle < 0.01)
    return []
  const sinAngle = Math.sin(angle)
  const peak = 0.07 + 0.17 * (angle / Math.PI)
  const out: ArcSample[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const wa = Math.sin((1 - t) * angle) / sinAngle
    const wb = Math.sin(t * angle) / sinAngle
    const x = a[0] * wa + b[0] * wb
    const y = a[1] * wa + b[1] * wb
    const z = a[2] * wa + b[2] * wb
    out.push({
      coord: [Math.asin(Math.min(1, Math.max(-1, z))) * 180 / Math.PI, Math.atan2(y, x) * 180 / Math.PI],
      lift: Math.sin(Math.PI * t) * peak,
      t,
    })
  }
  return out
}
