/**
 * 新エンジンの実測スクリプト（PR3。打ち切り定数の確定・玄関の形の影響の測定用。テストではない）。
 * 実行: npx vite-node scripts/measure.ts <出力 jsonl のパス> [scope]
 *   scope: grid（feasibility グリッド 48 条件 × seed 1。玄関の形あり・なし）／pop（人気6 × seed 1〜3）／partial（部分二階 80 条件 × seed 1）／feat（こだわり）
 * 1条件ごとに試行を順に回し、チェックポイント（試行数・検証通過数）での累計時間・候補数・3案の平均点を1行の JSON で出す。
 * アプリの型検査（tsconfig.app.json は src だけ）の対象外。時間はこのマシンの Node の値（結果には影響しない統計）。
 */
import { appendFileSync, writeFileSync } from 'node:fs'
import type { PlanConfig, ScoredPlan } from '../src/core/types'
import { withCarveMemo } from '../src/core/carve'
import { selectPlans } from '../src/core/generate'
import { CONDITIONS, PARTIAL_CONDITIONS } from '../src/core/testing'
import { scoredPlan } from '../src/core/random/engine'
import { runTrial } from '../src/core/random/trial'

const base = { parking: 2, garden: 1 }
const AREAS = [20, 23, 26, 30, 36, 40]
const TRIAL_CHECK = [1000, 2000, 3000, 5000, 7500, 10000]
const VALID_CHECK = [100, 200, 300, 500]

interface Row { name: string; seed: number; entryShape: boolean; checks: { at: string; ms: number; valid: number; distinct: number; plans: number; mean: number | null }[] }

function run(name: string, cfg: PlanConfig, seed: number, entryShape: boolean, maxTrials: number, maxValid: number): Row {
  const t0 = Date.now()
  const valid: ScoredPlan[] = []
  const checks: Row['checks'] = []
  const snap = (at: string, n: number) => {
    const seen = new Set<string>()
    const dist: ScoredPlan[] = []
    for (const p of valid) {
      if (seen.has(p.sig)) continue
      seen.add(p.sig)
      seen.add(p.sigM)
      dist.push(p)
    }
    dist.sort((a, b) => b.score.total - a.score.total)
    const sel = selectPlans(dist, seed)
    checks.push({ at, ms: Date.now() - t0, valid: n, distinct: dist.length, plans: sel.length, mean: sel.length ? Math.round((sel.reduce((s, p) => s + p.score.total, 0) / sel.length) * 10) / 10 : null })
  }
  withCarveMemo(() => {
    const vc = new Set(VALID_CHECK)
    const tc = new Set(TRIAL_CHECK.filter((n) => n <= maxTrials))
    for (let t = 0; t < maxTrials; t++) {
      const r = runTrial(cfg, seed, t, { entryShape })
      if (r.plan) {
        valid.push(scoredPlan(r.plan))
        if (vc.has(valid.length)) snap(`v${valid.length}@t${t + 1}`, valid.length)
        if (valid.length >= maxValid) break
      }
      if (tc.has(t + 1)) snap(`t${t + 1}`, valid.length)
    }
  })
  snap('end', valid.length)
  return { name, seed, entryShape, checks }
}

const [, , out = '/tmp/measure.jsonl', scope = 'pop'] = process.argv
writeFileSync(out, '')
const emit = (r: Row) => appendFileSync(out, JSON.stringify(r) + '\n')
// 打ち切りの影響を見るため、上限（平屋 5,000 / 2階建て 10,000・通過 500）まで回して途中を記録する
const lim = (cfg: PlanConfig) => (cfg.floors === 1 ? 5000 : 10000)

if (scope === 'pop') {
  for (const { name, cfg } of [...CONDITIONS.slice(0, 3), ...PARTIAL_CONDITIONS.slice(0, 3)]) for (const seed of [1, 2, 3]) emit(run(name, cfg, seed, true, lim(cfg), 500))
}
if (scope === 'grid') {
  for (const floors of [1, 2] as const) {
    for (const area of AREAS) {
      for (const rooms of [2, 3, 4, 5]) {
        const cfg: PlanConfig = { ...base, area, floors, rooms, feats: [] }
        const name = `${area}坪/${floors === 1 ? '平屋' : '2階'}/個室${rooms}`
        emit(run(name, cfg, 1, true, lim(cfg), 500))
        emit(run(name, cfg, 1, false, lim(cfg), 500))
      }
    }
  }
}
if (scope === 'partial') {
  for (const area of [24, 28, 32, 36, 40]) {
    for (const rooms of [2, 3, 4, 5]) {
      const cfg: PlanConfig = { ...base, area, floors: 2, rooms, feats: [], story: 'partial' }
      emit(run(`部分二階 ${area}坪/個室${rooms}`, cfg, 1, true, lim(cfg), 500))
    }
  }
}
