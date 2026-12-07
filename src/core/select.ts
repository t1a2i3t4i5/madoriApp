import type { Plan, ScoredPlan } from './types'
import { mulberry32 } from './rng'
import { conceptKey, overlap } from './similarity'
import { chokkaRate } from './chokka'
import { privateStorageCount } from './closets'

/** 選抜に入る、最良スコアからの差 */
const WINDOW = 8
/** Gumbel の温度（スコア差を温度2で確率に直す） */
const TEMPERATURE = 2
/** 概念パス・形のパスの重なりしきい値（1 − overlap がこれを超える案だけ採る。［暫定］）。形のパスは先頭から段階的に緩める */
const SHAPE_STEPS = [0.2, 0.15, 0.1] as const
/** 概念パスで、1案目より下がってよい直下率の幅（U3 のガード） */
const CHOKKA_MARGIN = 0.1

/** 53bit までの seed を 32bit に畳む */
function seed32(seed: number): number {
  return (seed >>> 0) ^ (Math.floor(seed / 2 ** 32) >>> 0)
}

/** 個室収納の付属率（個室がなければ 1）。収納ガードの比較用 */
function storageRate(p: Plan): number {
  const { with: w, total } = privateStorageCount(p)
  return total === 0 ? 1 : w / total
}

/**
 * seed による選抜（GEN_VERSION 9。R-SEL-05・R-SEL-10・R-SEL-12）:
 * 最良から8点以内の窓を Gumbel キー（温度2）の降順に並べ（乱数列は v8 と同じ）、
 * 1) 概念パス: 「考え方」(conceptKey) が選んだ案と重ならず、重なり距離が最初のしきい値を超える案を採る。
 *    1案目より個室収納の付属率が低い案、1案目より直下率が 10pt を超えて低い2階建ては採らない（ガード）。
 * 2) 形のパス: 重なり距離のしきい値を 0.20（ガードあり → なし）→ 0.15 → 0.10 と緩めて残りを埋める。
 * 3) 補充: 抽選順 → pool 順（距離を見ない。v8 と同じ）。pool は書き換えない。
 */
export function selectPlans(pool: readonly ScoredPlan[], seed: number, count = 3): ScoredPlan[] {
  const best = pool[0]
  if (!best) return []
  const rng = mulberry32(seed32(seed) ^ 0x2f6b1d3a)
  const keyed = pool
    .filter((p) => p.score.total >= best.score.total - WINDOW)
    .map((p) => {
      const u = rng()
      return { p, key: p.score.total / TEMPERATURE - Math.log(-Math.log(u === 0 ? 1e-12 : u)) }
    })
  const order = keyed.slice().sort((a, b) => b.key - a.key).map((k) => k.p)
  const picked: ScoredPlan[] = []
  const farEnough = (c: ScoredPlan, th: number) => picked.every((p) => 1 - overlap(p, c) > th)

  const first = order[0]
  if (first) {
    const keys = new Set<string>()
    const sr0 = storageRate(first)
    const ch0 = chokkaRate(first)
    /** U3 のガード: 1案目より収納付属率が低い、または直下率が 10pt を超えて低い案は採らない */
    const guardOk = (c: ScoredPlan) => {
      if (storageRate(c) < sr0) return false
      const ch = chokkaRate(c)
      return !(ch0 !== null && ch !== null && ch < ch0 - CHOKKA_MARGIN)
    }
    for (const c of order) {
      if (picked.length >= count) break
      const k = conceptKey(c)
      if (keys.has(k)) continue
      if (picked.length > 0 && !(guardOk(c) && farEnough(c, SHAPE_STEPS[0]))) continue
      picked.push(c)
      keys.add(k)
    }
    // 形のパス: 最初の段（0.20）だけ、ガードあり → なしの2回に分ける（件数の保証は変えない）
    const shapeSteps: [number, boolean][] = [[SHAPE_STEPS[0], true], ...SHAPE_STEPS.map((th): [number, boolean] => [th, false])]
    for (const [th, guarded] of shapeSteps) {
      for (const c of order) {
        if (picked.length >= count) break
        if (!picked.includes(c) && (!guarded || guardOk(c)) && farEnough(c, th)) picked.push(c)
      }
    }
  }
  for (const list of [order, pool]) {
    for (const c of list) {
      if (picked.length >= count) break
      if (!picked.includes(c)) picked.push(c)
    }
  }
  return picked
}

