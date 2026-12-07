/** 提示案の採点項目ごとの平均（新エンジン vs 現行）。実行: npx vite-node scripts/breakdown.ts [seed=1] [scope=double|partial|both] */
import type { PlanConfig } from '../src/core/types'
import { generatePlans } from '../src/core/generate'
import { generateRandom } from '../src/core/random/engine'
import { SCORE_WEIGHTS } from '../src/core/score'
const seed = Number(process.argv[2] ?? 1)
const scope = process.argv[3] ?? 'both'
const base = { parking: 2, garden: 1 }
const conds: { s: string; cfg: PlanConfig }[] = []
if (scope !== 'partial') for (const area of [20, 23, 26, 30, 36, 40]) for (const rooms of [2, 3, 4, 5]) conds.push({ s: 'double', cfg: { ...base, area, floors: 2, rooms, feats: [] } })
if (scope !== 'double') for (const area of [24, 28, 32, 36, 40]) for (const rooms of [2, 3, 4, 5]) conds.push({ s: 'partial', cfg: { ...base, area, floors: 2, rooms, feats: [], story: 'partial' } })
type P = Record<string, number>
const acc: Record<string, { new: P[]; prod: P[]; both: P[][] }> = {}
for (const c of conds) {
  const n = generateRandom(c.cfg, seed).plans
  const o = generatePlans(c.cfg, seed)
  const a = (acc[c.s] ??= { new: [], prod: [], both: [] })
  if (n.length === 3) a.new.push(...n.map((p) => p.score.parts as P))
  if (o.length === 3) a.prod.push(...o.map((p) => p.score.parts as P))
}
for (const [s, a] of Object.entries(acc)) {
  console.log(s, 'new', a.new.length / 3, 'prod', a.prod.length / 3)
  const m = (xs: P[], k: string) => xs.reduce((t, p) => t + (p[k] ?? 0), 0) / (xs.length || 1)
  for (const k of Object.keys(SCORE_WEIGHTS)) {
    const w = SCORE_WEIGHTS[k as keyof typeof SCORE_WEIGHTS]
    const dn = m(a.new, k), dp = m(a.prod, k)
    console.log(' ', k.padEnd(14), 'w', w.toFixed(3), 'new', dn.toFixed(3), 'prod', dp.toFixed(3), 'Δ×w×100', ((dn - dp) * w * 100).toFixed(2))
  }
}
