import { describe, expect, it } from 'vitest'
import type { Plan, PlanConfig, ScoredPlan } from '../types'
import { isKaiyuCfg, isLivingStairCfg, isShoeCloakCfg } from '../types'
import { computeDoors } from '../derive'
import { canon, CONDITIONS, PARTIAL_CONDITIONS } from '../testing'
import { ldkCoversMouth, opensToLdkOnly } from '../stair'
import { CUTOFF } from './constants'
import { doorPairs, floorViolations } from './check'
import { generateCandidates, generateRandom, type RandomResult } from './engine'
import { randomIndependentViolations } from './independent'
import { trialRng } from './rng'
import { runTrial } from './trial'

/** 人気6 = CONDITIONS の先頭3件 + PARTIAL_CONDITIONS の先頭3件（fixtureSamples.ts と同じ定義） */
const POPULAR = [...CONDITIONS.slice(0, 3), ...PARTIAL_CONDITIONS.slice(0, 3)]
const SEEDS = [1, 2, 3]

const memo = new Map<string, RandomResult>()
const gen = (cfg: PlanConfig, seed: number): RandomResult => {
  const key = canon(cfg) + seed
  let r = memo.get(key)
  if (!r) {
    r = generateRandom(cfg, seed)
    memo.set(key, r)
  }
  return r
}
const without = <T extends { ms: number }>(s: T): Omit<T, 'ms'> => {
  const { ms: _ms, ...rest } = s
  return rest
}
const base = { parking: 2, garden: 1 }

describe('乱数: 試行ごとの独立ストリーム（R-GEN-15）', () => {
  it('同じ (seed, t, stream) は同じ列、t・stream・seed が違えば違う列', () => {
    const take = (r: () => number) => Array.from({ length: 5 }, r)
    expect(take(trialRng(1, 7))).toEqual(take(trialRng(1, 7)))
    expect(take(trialRng(1, 7))).not.toEqual(take(trialRng(1, 8)))
    expect(take(trialRng(1, 7, 0))).not.toEqual(take(trialRng(1, 7, 1)))
    expect(take(trialRng(1, 7))).not.toEqual(take(trialRng(2, 7)))
    // 2^32 以上の seed も区別される
    expect(take(trialRng(2 ** 40 + 5, 0))).not.toEqual(take(trialRng(5, 0)))
  })
})

describe('試行の独立性・再現性', () => {
  const cfg = CONDITIONS[1]!.cfg // 30坪/平屋/個室3
  it('試行 t の結果は、ほかの試行を先に回したかに依らない', () => {
    const alone = runTrial(cfg, 1, 12)
    for (let t = 0; t < 12; t++) runTrial(cfg, 1, t)
    expect(canon(runTrial(cfg, 1, 12))).toBe(canon(alone))
    const cfg2 = CONDITIONS[0]!.cfg
    const a2 = runTrial(cfg2, 5, 31)
    for (let t = 0; t < 31; t++) runTrial(cfg2, 5, t)
    expect(canon(runTrial(cfg2, 5, 31))).toBe(canon(a2))
  })
  it('打ち切り件数を変えても、先頭の試行の結果は変わらない', () => {
    for (const c of [cfg, CONDITIONS[0]!.cfg]) {
      const small = generateCandidates(c, 1, { cutoff: { maxValid: 12 } })
      const big = generateCandidates(c, 1, { cutoff: { maxValid: 60 } })
      expect(small.stats.stopReason).toBe('valid-cap')
      expect(small.stats.valid).toBe(12)
      expect(small.stats.trials).toBeLessThan(big.stats.trials)
      const bigByTrial = new Map(big.candidates.map((x) => [x.trial, x.plan.sig]))
      for (const x of small.candidates) expect(bigByTrial.get(x.trial)).toBe(x.plan.sig)
    }
  })
  it('提示案は、planKey に相当する (cfg, seed, t) の1試行分だけで組み直せる', () => {
    for (const { cfg: c } of POPULAR.slice(0, 3)) {
      const r = gen(c, 1)
      expect(r.plans.length).toBe(3)
      r.trials.forEach((t, i) => {
        const rebuilt = runTrial(c, 1, t).plan
        expect(rebuilt).not.toBeNull()
        expect(canon(rebuilt)).toBe(canon(stripScore(r.plans[i] as ScoredPlan)))
      })
    }
  })
})

function stripScore(p: ScoredPlan): Plan {
  const { score: _s, sig: _g, sigM: _m, ...plan } = p
  return plan
}

describe('決定的再現性', () => {
  it('同じ (cfg, seed) を2回生成すると、案・試行番号・統計（時間を除く）が完全に一致する', () => {
    for (const { cfg } of [CONDITIONS[1]!, CONDITIONS[0]!, PARTIAL_CONDITIONS[2]!]) {
      const a = generateRandom(cfg, 20261121)
      const b = generateRandom(cfg, 20261121)
      expect(canon(a.plans)).toBe(canon(b.plans))
      expect(a.trials).toEqual(b.trials)
      expect(canon(without(a.stats))).toBe(canon(without(b.stats)))
      expect(canon(a.candidates.map((c) => [c.trial, c.plan.sig]))).toBe(canon(b.candidates.map((c) => [c.trial, c.plan.sig])))
    }
  }, 60_000)
  it('seed が違えば候補・案が変わる（候補は seed ごとに作る。R-GEN-16）', () => {
    const cfg = CONDITIONS[1]!.cfg
    expect(gen(cfg, 1).candidates.map((c) => c.plan.sig)).not.toEqual(gen(cfg, 2).candidates.map((c) => c.plan.sig))
  })
})

describe('人気条件で3案がそろい、新ホール規則の独立検証の違反が 0', () => {
  for (const { name, cfg } of POPULAR) {
    it(`${name}: seed ${SEEDS.join('・')} で3案、独立検証の違反 0（提示案と候補の上位）`, () => {
      for (const seed of SEEDS) {
        const r = gen(cfg, seed)
        expect(r.plans.length, `${name} seed=${seed}`).toBe(3)
        for (const p of r.plans) expect(randomIndependentViolations(p, cfg)).toEqual([])
        for (const c of r.candidates.slice(0, 25)) expect(randomIndependentViolations(c.plan, cfg)).toEqual([])
        // ホール片なし（R-SPACE-57）・キッチンと LDK の隣接（R-SPACE-58）は生成側の検証でも同じ
        for (const p of r.plans) {
          p.floors.forEach((fl, i) => {
            const rect = fl.fp ?? { x: 0, y: 0, W: p.W, H: p.H }
            expect(floorViolations(fl.rooms, rect, p.livingStair && i === 0 ? { livingStair: true } : {})).toEqual([])
          })
        }
      }
    }, 90_000)
  }
  it('平屋は検証通過 300 件で打ち切る（件数ベース）。統計は内訳の合計が試行数に一致する', () => {
    const r = gen(CONDITIONS[1]!.cfg, 1)
    expect(r.stats.stopReason).toBe('valid-cap')
    expect(r.stats.valid).toBe(CUTOFF.single.maxValid)
    expect(r.stats.cutoff).toEqual(CUTOFF.single)
    const failed = Object.values(r.stats.fails).reduce((a, b) => a + b, 0)
    expect(failed + r.stats.valid).toBe(r.stats.trials)
    expect(r.stats.distinct).toBeLessThanOrEqual(r.stats.valid)
  })
  it('打ち切りの既定値（R-GEN-17。平屋は通過 300・試行 5,000、2階建ては通過 300・試行 5,000。実測で 10,000 から変更）', () => {
    expect(CUTOFF.single).toEqual({ maxTrials: 5000, maxValid: 300 })
    expect(CUTOFF.double).toEqual({ maxTrials: 5000, maxValid: 300 })
    expect(gen(CONDITIONS[0]!.cfg, 1).stats.cutoff).toEqual(CUTOFF.double)
  })
})

describe('部分二階（R-SPACE-60）', () => {
  it('基本条件で3案、2F の板（fp）が一辺共有・北寄せ・面積割合を満たす（独立検証 footprintViolations を含む）', () => {
    for (const { cfg } of PARTIAL_CONDITIONS.slice(0, 3)) {
      for (const seed of SEEDS) {
        const r = gen(cfg, seed)
        expect(r.plans.length).toBe(3)
        for (const p of r.plans) {
          const fp = p.floors[1]?.fp
          expect(fp).toBeDefined()
          expect(p.floors[0]?.fp).toBeUndefined()
          expect(p.totalArea).toBe(p.W * p.H + (fp?.W ?? 0) * (fp?.H ?? 0))
          expect(randomIndependentViolations(p, cfg)).toEqual([])
        }
      }
    }
  }, 90_000)
})

describe('こだわり11種（R-PROG-17・18）: 選んだ条件の案は必須の条件を満たし、独立検証の違反が 0', () => {
  const two: PlanConfig = { ...base, area: 38, floors: 2, rooms: 3, feats: [] }
  const one: PlanConfig = { ...base, area: 36, floors: 1, rooms: 3, feats: [] }
  const cases: { feat: PlanConfig['feats'][number]; cfg: PlanConfig }[] = [
    { feat: 'kitchenFace', cfg: two }, { feat: 'doma', cfg: two }, { feat: 'study', cfg: two }, { feat: 'wic', cfg: two },
    { feat: 'pantry', cfg: two }, { feat: 'void', cfg: two }, { feat: 'washitsu', cfg: two }, { feat: 'laundry', cfg: two },
    { feat: 'livingStair', cfg: two }, { feat: 'kaiyu', cfg: two }, { feat: 'shoeCloak', cfg: two },
    { feat: 'doma', cfg: one }, { feat: 'study', cfg: one }, { feat: 'wic', cfg: one }, { feat: 'pantry', cfg: one }, { feat: 'washitsu', cfg: one },
    { feat: 'laundry', cfg: one }, { feat: 'kaiyu', cfg: one }, { feat: 'shoeCloak', cfg: one }, { feat: 'kitchenFace', cfg: one },
  ]
  for (const { feat, cfg: b } of cases) {
    it(`${b.floors === 1 ? '平屋' : '2階建て'} + ${feat}`, () => {
      const cfg: PlanConfig = { ...b, feats: [feat] }
      const { candidates, stats } = generateCandidates(cfg, 1, { cutoff: { maxValid: 40 } })
      expect(candidates.length, `候補が出ない (trials=${stats.trials})`).toBeGreaterThan(0)
      for (const { plan } of candidates) {
        expect(randomIndependentViolations(plan, cfg)).toEqual([])
        const all = plan.floors.flatMap((f) => f.rooms)
        const f1 = plan.floors[0]?.rooms ?? []
        const n = (t: string) => all.filter((r) => r.type === t).length
        if (feat === 'kitchenFace') expect(n('kitchen')).toBe(0)
        else expect(n('kitchen')).toBe(1)
        if (feat === 'doma') expect(n('doma')).toBe(1)
        if (feat === 'study') expect(n('study')).toBe(1)
        if (feat === 'wic') {
          // WIC は主寝室の隣、WIC のある主寝室にクローゼットを付けない（R-SPACE-54）
          expect(n('wic')).toBe(1)
          expect(all.some((r) => r.type === 'closet' && all.some((m) => m.type === 'master' && r.of && m.x === r.x + r.of.dx && m.y === r.y + r.of.dy))).toBe(false)
        }
        if (feat === 'pantry') expect(n('pantry')).toBe(1)
        if (feat === 'void') expect(plan.floors[1]?.rooms.filter((r) => r.type === 'void').length).toBe(1)
        if (feat === 'washitsu') expect(n('washitsu')).toBe(1)
        if (feat === 'laundry') expect(n('laundry')).toBe(1)
        if (feat === 'livingStair') {
          expect(isLivingStairCfg(cfg) && plan.livingStair).toBe(true)
          expect(ldkCoversMouth(f1) && opensToLdkOnly(f1)).toBe(true)
        }
        if (feat === 'kaiyu') expect(plan.kaiyu).toBe(true)
        if (feat === 'shoeCloak') {
          expect(isShoeCloakCfg(cfg) && plan.shoeCloak).toBe(true)
          expect(f1.filter((r) => r.type === 'store' && r.name === 'SC').length).toBe(1)
        }
      }
    }, 60_000)
  }
  it('選ばないこだわりの印は付かない（R-PROG-18）', () => {
    const { candidates } = generateCandidates({ ...two, feats: ['doma'] }, 1, { cutoff: { maxValid: 20 } })
    for (const { plan } of candidates) {
      expect(plan.livingStair).toBeUndefined()
      expect(plan.kaiyu).toBeUndefined()
      expect(plan.shoeCloak).toBeUndefined()
      expect(isKaiyuCfg({ feats: ['doma'] })).toBe(false)
    }
  })
})

describe('検証の軽量版 doorPairs は computeDoors と同じ結果になる', () => {
  it('候補の全階で、floorViolations の結果が computeDoors を使った場合と一致する（成立・不成立の両方）', () => {
    const cfg = CONDITIONS[0]!.cfg
    const r = gen(cfg, 1)
    let checked = 0
    for (const c of r.candidates.slice(0, 40)) {
      c.plan.floors.forEach((fl, i) => {
        const rect = fl.fp ?? { x: 0, y: 0, W: c.plan.W, H: c.plan.H }
        const ids = (ds: { a: unknown; b: unknown }[]) => ds.map((d) => `${fl.rooms.indexOf(d.a as never)}-${fl.rooms.indexOf(d.b as never)}`).sort()
        expect(ids(doorPairs(fl.rooms))).toEqual(ids(computeDoors(fl.rooms)))
        expect(floorViolations(fl.rooms, rect, {}, true, computeDoors(fl.rooms))).toEqual(floorViolations(fl.rooms, rect, {}))
        checked++
        void i
      })
    }
    // 不成立（棄却された試行）の階でも一致する: 試行の途中の階は返らないので、壊した階（吹抜なしで階段の口を塞ぐ）で確かめる
    const f = (r.candidates[0] as { plan: ScoredPlan }).plan.floors[0]
    if (f) {
      const broken = f.rooms.filter((q) => q.type !== 'hall')
      const rect = { x: 0, y: 0, W: r.candidates[0]?.plan.W ?? 0, H: r.candidates[0]?.plan.H ?? 0 }
      const a = floorViolations(broken, rect, {})
      expect(a.length).toBeGreaterThan(0)
      expect(floorViolations(broken, rect, {}, true, computeDoors(broken))).toEqual(a)
    }
    expect(checked).toBeGreaterThan(40)
  })
})
