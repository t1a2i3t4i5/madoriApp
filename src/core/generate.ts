import type { PlanConfig, ScoredPlan } from './types'
import { selectPlans } from './select'
import { feasibility } from './random/feasibility'
import { generateRandomCached, type RandomResult } from './random/engine'

export { selectPlans }

/** 生成ロジックのバージョン。アルゴリズムを変えたら上げる（URLハッシュに保存） */
export const GEN_VERSION = 16

/**
 * 本番のパイプライン（GEN_VERSION 16 から。全形が新エンジン）: seed ごとに候補を作り（試行ごとの独立乱数・修復・検証・採点）、
 * seed による多様性つき選抜で最大3案。実現可能性（面積の計算と組合せ規則）を通らない条件は0案（平屋の吹抜・リビング階段は新エンジンが無視してしまうので入口で弾く。R-INFEAS-13）。
 * 提示案は Plan.trial を持つ。同じ条件・seed の再要求はメモ（generateRandomCached）
 */
export function generatePlans(cfg: PlanConfig, seed: number): ScoredPlan[] {
  return generateWithStats(cfg, seed)?.plans ?? []
}

/** generatePlans と同じ結果と、有効な候補（重複除去の後）の全体。実現可能でない条件は null。Worker の応答（poolCount）とギャラリーが使う */
export function generateWithStats(cfg: PlanConfig, seed: number): RandomResult | null {
  return feasibility(cfg).ok ? generateRandomCached(cfg, seed) : null
}

/** 有効な候補（重複除去の後。スコア降順）。実現可能でない条件は []。計測・fixture 用（旧 candidatePool の新エンジン版。seed ごとに変わる） */
export function candidatesOf(cfg: PlanConfig, seed: number): ScoredPlan[] {
  return generateWithStats(cfg, seed)?.candidates.map((c) => c.plan) ?? []
}
