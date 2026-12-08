import { describe, expect, it } from 'vitest'
import type { Plan, PlanConfig, ScoredPlan } from '../types'
import { isKaiyuCfg, isLivingStairCfg, isShoeCloakCfg } from '../types'
import { computeDoors } from '../derive'
import { canon, CONDITIONS, hallRatioIndependent, PARTIAL_CONDITIONS } from '../testing'
import { ldkCoversMouth, opensToLdkOnly } from '../stair'
import { CHOKKA_MIN, CUTOFF } from './constants'
import { doorPairs, floorViolations, stairEndViolations } from './check'
import { generateCandidates, generateRandom, type RandomResult } from './engine'
import { randomIndependentViolations } from './independent'
import { trialRng } from './rng'
import { runTrial } from './trial'
import { chokkaRate } from '../chokka'
import { withoutGenCache } from '../../test/genCache.setup'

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
  it('部分二階・こだわりありの条件でも、試行 t の結果はほかの試行に依らない', () => {
    const partial = PARTIAL_CONDITIONS[0]!.cfg
    const feat: PlanConfig = { ...base, area: 38, floors: 2, rooms: 3, feats: ['shoeCloak', 'pantry', 'kaiyu'] }
    const living: PlanConfig = { ...base, area: 38, floors: 2, rooms: 3, feats: ['livingStair'] }
    for (const c of [partial, feat, living]) {
      const alone = runTrial(c, 3, 40)
      for (let t = 0; t < 40; t++) runTrial(c, 3, t)
      expect(canon(runTrial(c, 3, 40))).toBe(canon(alone))
    }
  })
  it('2F の lower・圧縮フェーズが効く2階建てでも、試行 t を単独で回した結果は、ほかの試行を先に回した後と一致する', () => {
    const c = CONDITIONS[0]!.cfg // 30坪/2階/個室3
    // 2F まで成立し、圧縮・吸収が実際に動いた試行を探す（2F は 1F の壁線 lower を使って修復する）
    let t = -1
    for (let i = 0; i < 80 && t < 0; i++) {
      const r = runTrial(c, 7, i)
      if (r.plan && r.repair.absorbMoves > 0) t = i
    }
    expect(t, '2F まで成立して修復が動く試行が見つからない').toBeGreaterThanOrEqual(0)
    const alone = runTrial(c, 7, t)
    for (let i = 0; i < 40; i++) runTrial(c, 7, i)
    const again = runTrial(c, 7, t)
    expect(canon(again.plan)).toBe(canon(alone.plan))
    expect(again.repair).toEqual(alone.repair)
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
    const feat: PlanConfig = { ...base, area: 38, floors: 2, rooms: 3, feats: ['shoeCloak', 'pantry'] }
    for (const c of [...POPULAR.map((x) => x.cfg), feat]) {
      const r = gen(c, 1)
      expect(r.plans.length).toBe(3)
      r.trials.forEach((t, i) => {
        const rebuilt = runTrial(c, 1, t).plan
        expect(rebuilt).not.toBeNull()
        expect(canon(rebuilt)).toBe(canon(stripScore(r.plans[i] as ScoredPlan)))
      })
    }
  }, 90_000)
})

function stripScore(p: ScoredPlan): Plan {
  const { score: _s, sig: _g, sigM: _m, ...plan } = p
  return plan
}

describe('決定的再現性', () => {
  it('同じ (cfg, seed) を2回生成すると、案・試行番号・統計（時間を除く）が完全に一致する', () => {
    for (const { cfg } of [CONDITIONS[1]!, CONDITIONS[0]!, PARTIAL_CONDITIONS[2]!]) {
      // ファイルキャッシュを外して、2回とも実際に計算させる
      const [a, b] = withoutGenCache(() => [generateRandom(cfg, 20261121), generateRandom(cfg, 20261121)] as const)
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
          // 階段は 2F の板の端にあり、東西下屋は板を寄せた側の外壁と一致する（R-SPACE-19）
          expect(stairEndViolations(p)).toEqual([])
        }
      }
    }
  }, 90_000)
  it('候補の全件で階段が 2F の板の端にある。端にない板は検証が検出する', () => {
    const cfg = PARTIAL_CONDITIONS[0]!.cfg
    const cs = gen(cfg, 1).candidates
    expect(cs.length).toBeGreaterThan(0)
    for (const c of cs) expect(stairEndViolations(c.plan)).toEqual([])
    const p = (cs[0] as { plan: ScoredPlan }).plan
    const moved: Plan = { ...p, floors: p.floors.map((f, i) => (i === 1 ? { ...f, rooms: f.rooms.map((r) => (r.type === 'stair' ? { ...r, x: r.x + 1 } : r)) } : f)) }
    expect(stairEndViolations(moved).length).toBeGreaterThan(0)
    expect(randomIndependentViolations(moved, cfg).length).toBeGreaterThan(0)
  })
})

describe('玄関は南辺・SC は寸法内・パントリーの相手（R-EVAL-25）', () => {
  const sc: PlanConfig = { ...base, area: 38, floors: 2, rooms: 3, feats: ['shoeCloak', 'pantry', 'doma'] }
  it('候補の全件で、玄関が 1F の南辺に接し、SC が 2〜3 × 3〜5 で、パントリーはキッチンに接する', () => {
    const cs = generateCandidates(sc, 1, { cutoff: { maxValid: 60 } }).candidates
    expect(cs.length).toBeGreaterThan(0)
    for (const { plan } of cs) {
      const f1 = plan.floors[0]?.rooms ?? []
      for (const e of f1.filter((r) => r.type === 'entry')) expect(e.y + e.h).toBe(plan.H)
      for (const r of f1.filter((q) => q.type === 'store' && q.name === 'SC')) {
        expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(2)
        expect(Math.min(r.w, r.h)).toBeLessThanOrEqual(3)
        expect(Math.max(r.w, r.h)).toBeGreaterThanOrEqual(3)
        expect(Math.max(r.w, r.h)).toBeLessThanOrEqual(5)
      }
    }
  })
  it('検証は、南辺から離れた玄関・寸法外の SC を違反にする', () => {
    const plan = (generateCandidates(sc, 1, { cutoff: { maxValid: 5 } }).candidates[0] as { plan: ScoredPlan }).plan
    const f1 = plan.floors[0] as Plan['floors'][number]
    const rect = { x: 0, y: 0, W: plan.W, H: plan.H }
    const edit = (f: (r: Plan['floors'][number]['rooms'][number]) => Plan['floors'][number]['rooms'][number]) => f1.rooms.map(f)
    expect(floorViolations(edit((r) => (r.type === 'entry' ? { ...r, y: r.y - 1 } : r)), rect).join()).toContain('南辺')
    expect(floorViolations(edit((r) => (r.name === 'SC' ? { ...r, w: r.w + 4, area: (r.w + 4) * r.h } : r)), rect).join()).toContain('SC')
    const moved: Plan = { ...plan, floors: [{ ...f1, rooms: edit((r) => (r.type === 'entry' ? { ...r, y: r.y - 1 } : r)) }, ...plan.floors.slice(1)] }
    expect(randomIndependentViolations(moved, sc).join()).toContain('南辺')
  })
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

describe('品質改善（PR4）の退行防止', () => {
  const TWO = POPULAR.filter((x) => x.cfg.floors === 2)
  it('2階建て・部分二階の候補はすべて直下率が下限（CHOKKA_MIN）以上。下回る試行は chokka として数える', () => {
    for (const { name, cfg } of TWO) {
      const r = gen(cfg, 1)
      for (const c of r.candidates) {
        const ck = chokkaRate(c.plan)
        if (ck !== null) expect(ck, `${name} t=${c.trial}`).toBeGreaterThanOrEqual(CHOKKA_MIN)
      }
    }
  }, 120_000)
  it('直下率のフィルタが実際に働く: chokka で棄却される試行があり、runTrial が fail: chokka を返す', () => {
    let total = 0
    for (const { cfg } of TWO) total += gen(cfg, 1).stats.fails.chokka
    expect(total).toBeGreaterThan(0)
    // 試行単位でも確かめる（同じ条件・seed の試行を直接回す）
    const cfg = TWO[0]!.cfg
    let seen: ReturnType<typeof runTrial> | null = null
    for (let t = 0; t < 400 && !seen; t++) {
      const r = runTrial(cfg, 1, t)
      if (r.fail === 'chokka') seen = r
    }
    expect(seen?.plan).toBeNull()
  }, 120_000)
  it('提示案の廊下率の中央値は、収納化・圧縮の前（PR3。人気6 で 18% 前後）より十分に低い（≤ 14%）', () => {
    const hs = POPULAR.flatMap(({ cfg }) => gen(cfg, 1).plans.map(hallRatioIndependent)).sort((a, b) => a - b)
    expect(hs[Math.floor(hs.length / 2)] as number).toBeLessThanOrEqual(0.14)
  }, 120_000)
  it('余りのホールの収納化で、持ち主のない納戸・個室のクローゼットが作られても独立検証は通る（候補全体）', () => {
    const cfg = TWO[0]!.cfg
    const r = gen(cfg, 2)
    let stores = 0
    for (const c of r.candidates) {
      expect(randomIndependentViolations(c.plan, cfg)).toEqual([])
      stores += c.plan.floors.flatMap((f) => f.rooms).filter((x) => x.type === 'store' && !x.of).length
    }
    expect(stores).toBeGreaterThan(0)
    // carveFloor（付け替え・納戸化）が作る納戸と区別するため、1c（ホール片の収納化）自身の件数を見る
    expect(r.stats.repair.hallStores).toBeGreaterThan(0)
    expect(r.stats.repair.hallStores).toBeLessThanOrEqual(r.stats.repair.closets)
  }, 120_000)
})
