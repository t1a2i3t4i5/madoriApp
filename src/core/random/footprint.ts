import type { FootprintPair, PlanConfig } from '../types'
import { isPartial } from '../types'
import type { Rng } from '../rng'
import { FOOTPRINT_TOL } from './constants'
import { pick } from './rng'

/** 外形（R-SPACE-28: W・H は 12〜30、W/H は 0.62〜1.62）。1F の板 W×H と、部分二階なら 2F の板（W2×H2） */
export interface RandomFootprint {
  W: number
  H: number
  W2?: number
  H2?: number
  /** 部分二階の形 */
  shape?: FootprintPair['shape']
}

const inRange = (W: number, H: number) => W >= 12 && W <= 30 && H >= 12 && H <= 30 && W / H >= 0.62 && W / H <= 1.62

const cache = new Map<string, readonly RandomFootprint[]>()

/** 目標の延床（セル）に見合う外形の候補（決定的な順序）。目標からの差が FOOTPRINT_TOL 以内。なければ差の小さい上位3件 */
export function footprintCandidates(cfg: Pick<PlanConfig, 'area' | 'floors' | 'story'>): readonly RandomFootprint[] {
  const key = `${cfg.area}|${cfg.floors}|${isPartial(cfg)}`
  const hit = cache.get(key)
  if (hit) return hit
  const total = cfg.area * 16
  const all: (RandomFootprint & { diff: number })[] = []
  if (isPartial(cfg)) {
    // 一辺共有の2形（R-SPACE-20）。2F 割合 0.35〜0.45（R-SPACE-21）、下屋の出 k ≥ 3（R-SPACE-31）、W2 ≥ 9・H2 ≥ 13（R-SPACE-22）
    for (let W = 12; W <= 30; W++) {
      for (let H = 12; H <= 30; H++) {
        if (!inRange(W, H)) continue
        const push = (shape: 'ew' | 'south', W2: number, H2: number) => {
          const sum = W * H + W2 * H2
          const ratio = (W2 * H2) / sum
          if (ratio < 0.35 || ratio > 0.45) return
          all.push({ W, H, W2, H2, shape, diff: Math.abs(sum - total) })
        }
        for (let W2 = 9; W2 <= W - 3; W2++) push('ew', W2, H)
        for (let H2 = 13; H2 <= H - 3; H2++) push('south', W, H2)
      }
    }
  } else {
    const per = total / cfg.floors
    for (let W = 12; W <= 30; W++) {
      const H = Math.round(per / W)
      if (inRange(W, H)) all.push({ W, H, diff: Math.abs(W * H * cfg.floors - total) })
    }
  }
  all.sort((a, b) => a.diff - b.diff || a.W - b.W || a.H - b.H || (a.W2 ?? 0) - (b.W2 ?? 0) || (a.H2 ?? 0) - (b.H2 ?? 0))
  let list = all.filter((c) => c.diff <= total * FOOTPRINT_TOL)
  if (list.length === 0) list = all.slice(0, 3)
  const out = list.map(({ diff: _d, ...rest }) => rest)
  cache.set(key, out)
  return out
}

/** 試行ごとに外形を1つ引く。候補がなければ null（その条件は外形が作れない） */
export function drawFootprint(rng: Rng, cfg: Pick<PlanConfig, 'area' | 'floors' | 'story'>): RandomFootprint | null {
  return pick(rng, footprintCandidates(cfg)) ?? null
}
