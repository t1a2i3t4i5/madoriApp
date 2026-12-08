import type { Plan, PlanConfig, ScoredPlan } from '../types'
import { planSignature } from '../diversity'
import { scorePlan } from '../score'
import { selectPlans } from '../select'
import { cfgId } from '../types'
import { CUTOFF, type Cutoff } from './constants'
import { runTrial, type TrialFail } from './trial'
import { withCarveMemo } from '../carve'

/** 打ち切りの理由 */
export type StopReason = 'valid-cap' | 'trial-cap'

export interface RandomStats {
  /** 実行した試行の数（打ち切った試行番号 + 1） */
  trials: number
  /** 配置・修復・検証・プラン検査のすべてを通った試行（重複除去の前） */
  valid: number
  /** 左右反転を含む重複除去の後の候補の数 */
  distinct: number
  /** 試行が候補にならなかった理由ごとの件数 */
  fails: Record<TrialFail, number>
  stopReason: StopReason
  /** 使った打ち切り */
  cutoff: Cutoff
  /** 修復の統計の合計 */
  repair: { absorbMoves: number; closets: number; hallStores: number; carved: number; evals: number }
  /** 経過時間（ms。統計用で、結果には影響しない） */
  ms: number
}

/** 候補1件。trial はその案を作った試行番号（planKey `r-<cfgId>-<seed>-<t>` の t。R-COMPAT-21） */
export interface Candidate {
  trial: number
  plan: ScoredPlan
}

export interface RandomResult {
  /** 提示する案（最大3） */
  plans: ScoredPlan[]
  /** plans の試行番号（plans と同じ順） */
  trials: number[]
  /** 重複除去の後の候補（スコア降順。同点は試行番号の昇順） */
  candidates: Candidate[]
  stats: RandomStats
}

export interface RandomOptions {
  /** 打ち切りの上書き（テスト・実測用）。省略は階数ごとの既定（CUTOFF） */
  cutoff?: Partial<Cutoff>
  /** 玄関の形（R-SPACE-59）を守る。既定 true。false は計測専用（守らない場合との比較。R-SPACE-59 の［未確定］の測定）。
   * 注意: false で作った案の key（`r-<条件>-<seed>-<t>`）には entryShape が入らない。復元（planFromKey）は既定の true で試行をやり直すので、別の案になるか null になる */
  entryShape?: boolean
}

export const cutoffFor = (cfg: Pick<PlanConfig, 'floors'>, over?: Partial<Cutoff>): Cutoff => ({
  ...(cfg.floors === 1 ? CUTOFF.single : CUTOFF.double),
  ...over,
})

/** スコア付きの案にする（sig は左右反転の重複検出用） */
export function scoredPlan(plan: Plan): ScoredPlan {
  return { ...plan, score: scorePlan(plan), sig: planSignature(plan, false), sigM: planSignature(plan, true) }
}

/**
 * 候補の生成（R-GEN-14 の 2〜4）: 試行 t = 0, 1, … を順に行い、検証を通った案を集める。
 * 打ち切りは件数だけ（R-GEN-17）: 検証通過が maxValid 件に達するか、試行が maxTrials に達したとき。
 * 左右反転の重複（sig / sigM）は先着（試行番号が小さい方）を残し、スコア降順（同点は先着順）に並べる
 */
export function generateCandidates(cfg: PlanConfig, seed: number, opts: RandomOptions = {}): CandidatePool {
  if (!externalStore) return computeCandidates(cfg, seed, opts)
  const key = `${cfgId(cfg)}#${seed}#${opts.entryShape === false ? 'e0' : 'e1'}#${JSON.stringify(opts.cutoff ?? null)}`
  const hit = externalStore.get(key)
  if (hit) return hit
  const r = computeCandidates(cfg, seed, opts)
  externalStore.set(key, r)
  return r
}

export interface CandidatePool {
  candidates: Candidate[]
  stats: RandomStats
}

/**
 * 候補のプールの外部キャッシュの差し込み口（テスト専用。vitest の setupFiles が登録する。本番では登録されず、挙動は従来どおり）。
 * 本体には Node 専用の import を入れない。キーには条件・seed・オプションだけを渡す（ソースの版は登録する側が持つ）
 */
export interface CandidateStore {
  get(key: string): CandidatePool | undefined
  set(key: string, value: CandidatePool): void
}
let externalStore: CandidateStore | null = null
export function setCandidateStore(store: CandidateStore | null): void {
  externalStore = store
}

function computeCandidates(cfg: PlanConfig, seed: number, opts: RandomOptions): CandidatePool {
  const t0 = Date.now()
  const cutoff = cutoffFor(cfg, opts.cutoff)
  const fails: Record<TrialFail, number> = { footprint: 0, place1: 0, floor1: 0, place2: 0, floor2: 0, plan: 0, chokka: 0 }
  const repair = { absorbMoves: 0, closets: 0, hallStores: 0, carved: 0, evals: 0 }
  const valid: Candidate[] = []
  let t = 0
  let stopReason: StopReason = 'trial-cap'
  withCarveMemo(() => {
    for (; t < cutoff.maxTrials; t++) {
      if (valid.length >= cutoff.maxValid) {
        stopReason = 'valid-cap'
        break
      }
      const r = runTrial(cfg, seed, t, { entryShape: opts.entryShape !== false })
      repair.absorbMoves += r.repair.absorbMoves
      repair.closets += r.repair.closets
      repair.hallStores += r.repair.hallStores
      repair.carved += r.repair.carved
      repair.evals += r.repair.evals
      if (!r.plan) {
        if (r.fail) fails[r.fail]++
        continue
      }
      valid.push({ trial: t, plan: scoredPlan(r.plan) })
    }
  })
  const seen = new Set<string>()
  const distinct: Candidate[] = []
  for (const c of valid) {
    if (seen.has(c.plan.sig)) continue
    seen.add(c.plan.sig)
    seen.add(c.plan.sigM)
    distinct.push(c)
  }
  const candidates = distinct
    .map((c, i) => ({ c, i }))
    .sort((a, b) => b.c.plan.score.total - a.c.plan.score.total || a.i - b.i)
    .map((e) => e.c)
  return {
    candidates,
    stats: { trials: t, valid: valid.length, distinct: candidates.length, fails, stopReason, cutoff, repair, ms: Date.now() - t0 },
  }
}

/**
 * 新エンジンの生成: 候補を seed ごとに作り（R-GEN-16）、3案を選ぶ（R-SEL-14。選抜は selectPlans）。
 * 本番の生成（GEN_VERSION 16 から。generate.ts の generatePlans が呼ぶ）。入力 + seed から決定的
 */
export function generateRandom(cfg: PlanConfig, seed: number, opts: RandomOptions = {}): RandomResult {
  const { candidates, stats } = generateCandidates(cfg, seed, opts)
  const plans = selectPlans(candidates.map((c) => c.plan), seed)
  const byPlan = new Map(candidates.map((c) => [c.plan, c.trial]))
  return { plans, trials: plans.map((p) => byPlan.get(p) ?? -1), candidates, stats }
}

/**
 * generateRandom の結果の小さなメモ（同じ条件・seed の再要求用: 生成の後のギャラリー・診断・テストの繰り返し）。入力 + seed から決定的なので
 * 結果は同じ。返った案は共有するので書き換えない。打ち切りの上書き（テスト・実測用）を渡したときは使わない
 */
const RESULT_CACHE_MAX = 8
const resultCache = new Map<string, RandomResult>()
export function generateRandomCached(cfg: PlanConfig, seed: number): RandomResult {
  const key = `${cfgId(cfg)}#${seed}`
  const hit = resultCache.get(key)
  if (hit) return hit
  const r = generateRandom(cfg, seed)
  if (resultCache.size >= RESULT_CACHE_MAX) {
    const oldest = resultCache.keys().next().value
    if (oldest !== undefined) resultCache.delete(oldest)
  }
  resultCache.set(key, r)
  return r
}
