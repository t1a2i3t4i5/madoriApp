import type { PlanConfig, ScoredPlan } from '../core/types'
import type { Diagnosis } from '../core/random/diagnose'

/** 生成 Worker への要求。id は応答との対応づけ用 */
export type GenerationRequest =
  | { id: number; type: 'generate'; cfg: PlanConfig; seed: number }
  | { id: number; type: 'diagnose'; cfg: PlanConfig }
  | { id: number; type: 'gallery'; cfg: PlanConfig; seed: number }

export interface GenerateResult {
  plans: ScoredPlan[]
  /** その条件・seed の有効な候補の件数（新エンジンの重複除去の後。seed ごとに変わる。実現可能でない条件は 0） */
  poolCount: number
}

export interface ResultMap {
  generate: GenerateResult
  diagnose: Diagnosis
  gallery: ScoredPlan[]
}

export type GenerationResponse =
  | { id: number; result: ResultMap[keyof ResultMap] }
  | { id: number; error: string }
