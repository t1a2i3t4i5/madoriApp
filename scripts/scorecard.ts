/**
 * 新エンジンの §8.3 スコアカード計測（PR4。テストではない）。
 * 実行: npx vite-node scripts/scorecard.ts <出力 json> [seed=1] [--prod]
 *   総二階 24・平屋 24・部分二階 20 の条件を seed 1 で生成し、成立・平均点・廊下率・直下率・K3・独立検証・時間・失敗の内訳を集計する。
 *   --prod は本番（現行エンジン）の同じ指標を /tmp/prod-scorecard.json にキャッシュして併記する（遅いので1回だけ）。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Plan, PlanConfig } from '../src/core/types'
import { generatePlans } from '../src/core/generate'
import { chokkaRate, hallRatioIndependent, quantile } from '../src/core/testing'
import { trioSimilarity } from '../src/core/similarity'
import { generateRandom } from '../src/core/random/engine'
import { randomIndependentViolations } from '../src/core/random/independent'

const base = { parking: 2, garden: 1 }
const AREAS = [20, 23, 26, 30, 36, 40]
const conds: { scope: 'double' | 'single' | 'partial'; name: string; cfg: PlanConfig }[] = []
for (const floors of [2, 1] as const) for (const area of AREAS) for (const rooms of [2, 3, 4, 5])
  conds.push({ scope: floors === 2 ? 'double' : 'single', name: `${area}/${floors === 2 ? '2F' : '平'}/個室${rooms}`, cfg: { ...base, area, floors, rooms, feats: [] } })
for (const area of [24, 28, 32, 36, 40]) for (const rooms of [2, 3, 4, 5])
  conds.push({ scope: 'partial', name: `部分${area}/個室${rooms}`, cfg: { ...base, area, floors: 2, rooms, feats: [], story: 'partial' } })

const [, , out = '/tmp/scorecard.json', seedArg = '1', ...flags] = process.argv
const seed = Number(seedArg)
const flagNum = (k: string) => { const f = flags.find((x) => x.startsWith(`--${k}=`)); return f ? Number(f.split('=')[1]) : undefined }
const mv = flagNum('maxValid')
const mt = flagNum('maxTrials')
const cutoff = { ...(mv ? { maxValid: mv } : {}), ...(mt ? { maxTrials: mt } : {}) }
const med = (xs: number[]) => (xs.length ? quantile(xs, 0.5) : NaN)
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)

interface Row { name: string; scope: string; n: number; mean: number | null; hall: number[]; chokka: number[]; k3: number | null; viol: number; ms: number; fails?: Record<string, number>; valid?: number; distinct?: number; hall2: number[]; hall1: number[] }
const hallOf = (p: Plan, i: number) => {
  const f = p.floors[i]
  if (!f) return NaN
  const fp = f.fp ?? { W: p.W, H: p.H }
  return f.rooms.filter((r) => r.type === 'hall').reduce((s, r) => s + r.w * r.h, 0) / (fp.W * fp.H)
}
function summarize(c: (typeof conds)[number], plans: Plan[], ms: number, viol: number, extra: Partial<Row> = {}): Row {
  const sc = plans as (Plan & { score: { total: number } })[]
  return {
    name: c.name, scope: c.scope, n: plans.length,
    mean: plans.length === 3 ? mean(sc.map((p) => p.score.total)) : null,
    hall: plans.map(hallRatioIndependent), chokka: c.scope === 'single' ? [] : plans.map(chokkaRate).filter((x) => !Number.isNaN(x)),
    hall1: plans.map((p) => hallOf(p, 0)), hall2: plans.map((p) => hallOf(p, 1)).filter((x) => !Number.isNaN(x)),
    k3: plans.length === 3 ? trioSimilarity(plans).conceptKinds : null, viol, ms, ...extra,
  }
}
const rows: Row[] = conds.map((c) => {
  const t0 = Date.now()
  const r = generateRandom(c.cfg, seed, { cutoff })
  const ms = Date.now() - t0
  const viol = r.plans.reduce((n, p) => n + randomIndependentViolations(p, c.cfg).length, 0)
  return summarize(c, r.plans, ms, viol, { fails: r.stats.fails, valid: r.stats.valid, distinct: r.stats.distinct })
})
let prod: Row[] | null = null
if (flags.includes('--prod')) {
  const cache = '/tmp/prod-scorecard.json'
  if (existsSync(cache)) prod = JSON.parse(readFileSync(cache, 'utf8'))
  else {
    prod = conds.map((c) => { const t0 = Date.now(); const p = generatePlans(c.cfg, seed); return summarize(c, p, Date.now() - t0, 0) })
    writeFileSync(cache, JSON.stringify(prod))
  }
}
// 注: chokkaMed・chokkaLt40 は CHOKKA_MIN フィルタ（直下率 0.4 未満の試行は候補にしない）を通った提示案の値。chokkaLt40 は低く出るのが前提で、フィルタなしの分布ではない
const agg = (rs: Row[]) => {
  const all = (k: 'hall' | 'chokka' | 'hall1' | 'hall2') => rs.flatMap((r) => r.n === 3 ? r[k] : [])
  const ch = all('chokka')
  const ms = rs.map((r) => r.ms)
  return {
    conds: rs.length, three: rs.filter((r) => r.n === 3).length, oneUp: rs.filter((r) => r.n >= 1).length,
    mean: +mean(rs.filter((r) => r.mean !== null).map((r) => r.mean as number)).toFixed(1),
    hallMed: +(med(all('hall')) * 100).toFixed(1), hall1Med: +(med(all('hall1')) * 100).toFixed(1), hall2Med: +(med(all('hall2')) * 100).toFixed(1),
    chokkaMed: +(med(ch) * 100).toFixed(1), chokkaLt40: +((ch.filter((x) => x < 0.4).length / (ch.length || 1)) * 100).toFixed(1),
    k3all3: rs.filter((r) => r.k3 === 3).length, viol: rs.reduce((n, r) => n + r.viol, 0),
    msP90: Math.round(quantile(ms, 0.9)), msMean: Math.round(mean(ms)),
  }
}
const summary: Record<string, unknown> = {}
for (const s of ['double', 'single', 'partial']) {
  summary[s] = { new: agg(rows.filter((r) => r.scope === s)), ...(prod ? { prod: agg(prod.filter((r) => r.scope === s)) } : {}) }
}
// 両方成立の条件だけの平均点（総二階・部分二階）
if (prod) for (const s of ['double', 'partial']) {
  const both = rows.filter((r, i) => r.scope === s && r.n === 3 && (prod as Row[])[i]?.n === 3)
  const idx = rows.map((r, i) => (r.scope === s && r.n === 3 && (prod as Row[])[i]?.n === 3 ? i : -1)).filter((i) => i >= 0)
  ;(summary[s] as Record<string, unknown>).bothMean = { n: both.length, new: +mean(idx.map((i) => rows[i]!.mean as number)).toFixed(1), prod: +mean(idx.map((i) => (prod as Row[])[i]!.mean as number)).toFixed(1) }
  ;(summary[s] as Record<string, unknown>).newOnly = rows.filter((r, i) => r.scope === s && r.n === 3 && (prod as Row[])[i]?.n !== 3).length
  ;(summary[s] as Record<string, unknown>).prodOnly = rows.filter((r, i) => r.scope === s && r.n !== 3 && (prod as Row[])[i]?.n === 3).length
}
const failTotals: Record<string, Record<string, number>> = {}
for (const r of rows) { const t = (failTotals[r.scope] ??= {}); for (const [k, v] of Object.entries(r.fails ?? {})) t[k] = (t[k] ?? 0) + v; t.valid = (t.valid ?? 0) + (r.valid ?? 0) }
writeFileSync(out, JSON.stringify({ seed, summary, failTotals, rows }, null, 1))
console.log(JSON.stringify({ summary, failTotals }, null, 1))
