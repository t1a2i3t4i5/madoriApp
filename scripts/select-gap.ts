/** 選抜で譲っている点数: 提示3案の平均 vs 候補の上位3案の平均（実行: npx vite-node scripts/select-gap.ts [seed]） */
import type { PlanConfig } from '../src/core/types'
import { generateRandom } from '../src/core/random/engine'
const seed = Number(process.argv[2] ?? 1)
const base = { parking: 2, garden: 1 }
const conds: { s: string; cfg: PlanConfig }[] = []
for (const area of [20, 23, 26, 30, 36, 40]) for (const rooms of [2, 3, 4, 5]) conds.push({ s: 'double', cfg: { ...base, area, floors: 2, rooms, feats: [] } })
for (const area of [24, 28, 32, 36, 40]) for (const rooms of [2, 3, 4, 5]) conds.push({ s: 'partial', cfg: { ...base, area, floors: 2, rooms, feats: [], story: 'partial' } })
const acc: Record<string, { sel: number[]; top: number[]; n: number[] }> = {}
for (const c of conds) {
  const r = generateRandom(c.cfg, seed)
  if (r.plans.length !== 3) continue
  const a = (acc[c.s] ??= { sel: [], top: [], n: [] })
  a.sel.push(r.plans.reduce((t, p) => t + p.score.total, 0) / 3)
  a.top.push(r.candidates.slice(0, 3).reduce((t, p) => t + p.plan.score.total, 0) / 3)
  a.n.push(r.candidates.length)
}
const m = (x: number[]) => (x.reduce((a, b) => a + b, 0) / x.length).toFixed(1)
for (const [s, a] of Object.entries(acc)) console.log(s, 'conds', a.sel.length, 'selected', m(a.sel), 'top3', m(a.top), 'cands(avg)', m(a.n))
