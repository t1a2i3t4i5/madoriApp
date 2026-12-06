import type { PlanConfig, ScoredPlan } from '../core/types'
import type { Diagnosis } from '../core/program'

/** 生成 Worker への要求。id は応答との対応づけ用 */
export type GenerationRequest =
  | { id: number; type: 'generate'; cfg: PlanConfig; seed: number }
  | { id: number; type: 'diagnose'; cfg: PlanConfig }
  | { id: number; type: 'gallery'; cfg: PlanConfig }

export interface GenerateResult {
  plans: ScoredPlan[]
  /** 候補プールの件数（seed と無関係） */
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
