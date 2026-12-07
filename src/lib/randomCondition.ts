import { generatePlans } from '../core/generate'
import { feasibility } from '../core/random/feasibility'
import type { Rng } from '../core/rng'
import type { PlanConfig } from '../core/types'
import { RANDOM_FEATURE_KEYS } from './features'

const pick = (rng: Rng, n: number) => Math.floor(rng() * n)

function drawConfig(rng: Rng): PlanConfig {
  return {
    area: 22 + pick(rng, 17), // 22..38
    floors: rng() < 0.7 ? 2 : 1,
    rooms: 2 + pick(rng, 4),
    parking: pick(rng, 3),
    garden: pick(rng, 3),
    feats: RANDOM_FEATURE_KEYS.filter(() => rng() < 0.3),
  }
}

/**
 * おまかせ条件: 実現可能で、かつ指定 seed で実際に3案が出る条件になるまでランダムに選ぶ。maxTries 回で見つからなければ null。
 * feasibility().ok だけでは0案・3案未満になる条件が約15%混ざるため、生成まで確かめる。
 * seed は呼び出し側がその条件で使う seed（既定 1）。
 */
export function randomConfig(rng: Rng, maxTries = 200, seed = 1): PlanConfig | null {
  for (let i = 0; i < maxTries; i++) {
    const cfg = drawConfig(rng)
    if (feasibility(cfg).ok && generatePlans(cfg, seed).length === 3) return cfg
  }
  return null
}

/**
 * randomConfig の非同期版。条件の抽選（rng の消費）・feasibility・試行の順序と上限は同期版と同じで、生成の成立確認だけ
 * generatesThree（Worker 経由）に置き換える。各試行の前に cancelled() を見て、true なら null を返す。
 */
export async function randomConfigAsync(
  rng: Rng,
  generatesThree: (cfg: PlanConfig, seed: number) => Promise<boolean>,
  maxTries = 200,
  seed = 1,
  cancelled: () => boolean = () => false,
): Promise<PlanConfig | null> {
  for (let i = 0; i < maxTries; i++) {
    if (cancelled()) return null
    const cfg = drawConfig(rng)
    if (feasibility(cfg).ok && (await generatesThree(cfg, seed))) return cfg
  }
  return null
}
