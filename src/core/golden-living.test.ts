/// <reference types="node" />
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { GEN_VERSION, candidatesOf, generatePlans } from './generate'
import { feasibility } from './random/feasibility'
import { planName, planTags } from './describe'
import { explainPlan } from './explain'
import { keyOfPlan, planFromKey } from './enumerate'
import { planViolations } from './random/trial'
import { computeDoors } from './derive'
import { derivedDigest, type DerivedDigest } from './derivedDigest'
import { loadGrid } from './fixtureSamples'
import { randomIndependentViolations } from './random/independent'
import {
  CONDITIONS, PARTIAL_CONDITIONS, SEEDS, canon, chokkaRate, defined, guardViolationsIndependent, hallRatioIndependent,
  doorPartnerViolations, livingStairViolations, quantile, scDoorViolations, stairDoorViolations,
} from './testing'
import { isPartial, type PlanConfig, type ScoredPlan } from './types'

/**
 * リビング階段を選んだ条件のスナップショット（__fixtures__/gen-v<GEN_VERSION>-living.json）。更新は
 *   UPDATE_GOLDEN=1 npx vitest run src/core/golden-living.test.ts
 * 書き込みの拒否の規則は golden-fixture.test.ts と同じ。
 * 選んだ条件の直下率・多様性は目標値（R-IDX-05・R-SEL-05）の集計に入れない。ここの指標は退行に気づくための記録
 */
const FIXTURE = new URL(`./__fixtures__/gen-v${GEN_VERSION}-living.json`, import.meta.url)

const living = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'livingStair'] })
const copy = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats] })

/** 人気6条件のうち2階建ての5条件＋吹抜（LDK が西端に固定される型） */
const ALL = [
  ...[...CONDITIONS.slice(0, 3), ...PARTIAL_CONDITIONS.slice(0, 3)].filter((c) => c.cfg.floors === 2),
  defined(CONDITIONS.find((c) => c.name === '32坪/2階/吹抜')),
].map(({ name, cfg }) => ({ name: `${name}＋リビング階段`, cfg: living(cfg) }))
const POPULAR = 5

/** 2階建ての feasibility グリッド（golden-fixture の総二階と golden-partial の部分二階と同じ条件）にリビング階段を足したもの */
function gridCfgs(): PlanConfig[] {
  const out: PlanConfig[] = []
  const push = (cfg: PlanConfig) => { if (feasibility(cfg).ok) out.push(cfg) }
  for (const area of [20, 23, 26, 30, 36, 40]) {
    for (const rooms of [2, 3, 4, 5]) {
      for (const feats of [[], ['doma'], ['void', 'study'], ['washitsu', 'laundry', 'pantry', 'wic']] as PlanConfig['feats'][]) {
        push(living({ area, floors: 2, rooms, parking: 1, garden: 1, feats }))
      }
    }
  }
  for (const area of [24, 28, 32, 36, 40]) {
    for (const rooms of [2, 3, 4, 5]) {
      for (const feats of [[], ['doma'], ['void'], ['laundry', 'pantry', 'wic']] as PlanConfig['feats'][]) {
        push(living({ area, floors: 2, rooms, parking: 1, garden: 1, feats, story: 'partial' }))
      }
    }
  }
  return out
}

const rooms = (p: ScoredPlan) => p.floors.map((f) => ({ fp: f.fp ?? null, rooms: f.rooms.map((r) => `${r.type}:${r.x},${r.y},${r.w},${r.h}`) }))

interface Fixture {
  genVersion: number
  cases: { name: string; seed: number; plans: { key: string; score: number; name: string; tags: string[]; explain: string; floors: ReturnType<typeof rooms> }[] }[]
  pools: { name: string; count: number; top: string[]; sha256: string }[]
  grid: Record<string, string[]>
  derived: { cases: DerivedDigest[][]; grid: Record<string, DerivedDigest[]> }
}

/** build() が選んだ提示案（検証と指標の標本） */
const popularPlans: ScoredPlan[] = []
const gridPlans: { cfg: PlanConfig; plans: ScoredPlan[] }[] = []

function build(): Fixture {
  popularPlans.length = 0
  gridPlans.length = 0
  const cases: Fixture['cases'] = []
  const derived: Fixture['derived'] = { cases: [], grid: {} }
  for (const [i, { name, cfg }] of ALL.entries()) {
    for (const seed of SEEDS) {
      const gen = generatePlans(copy(cfg), seed)
      if (i < POPULAR) popularPlans.push(...gen)
      derived.cases.push(gen.map((p) => derivedDigest(cfg, p)))
      cases.push({ name, seed, plans: gen.map((p) => ({ key: keyOfPlan(p, cfg), score: p.score.total, name: planName(cfg, p), tags: planTags(cfg, p), explain: explainPlan(cfg, p), floors: rooms(p) })) })
    }
  }
  const pools = ALL.map(({ name, cfg }) => {
    const pool = candidatesOf(copy(cfg), 1)
    return { name, count: pool.length, top: pool.slice(0, 10).map((p) => keyOfPlan(p, cfg)), sha256: createHash('sha256').update(canon(pool)).digest('hex') }
  })
  const grid: Fixture['grid'] = {}
  for (const cfg of gridCfgs()) {
    const plans = generatePlans(cfg, 1)
    gridPlans.push({ cfg, plans })
    grid[JSON.stringify(cfg)] = plans.map((p) => keyOfPlan(p, cfg))
    derived.grid[JSON.stringify(cfg)] = plans.map((p) => derivedDigest(cfg, p))
  }
  return { genVersion: GEN_VERSION, cases, pools, grid, derived }
}

const update = process.env.UPDATE_GOLDEN

describe(`gen-v${GEN_VERSION}-living スナップショット`, () => {
  if (update) {
    it('fixture を書き出す', () => {
      const next = build()
      if (existsSync(FIXTURE) && update !== 'force') {
        const old = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Fixture
        if (old.genVersion === GEN_VERSION && canon(old) !== canon(next)) {
          throw new Error(`fixture の genVersion が現在の GEN_VERSION(${GEN_VERSION}) と同じまま中身が変わります。GEN_VERSION を上げるか、意図的なら UPDATE_GOLDEN=force で実行してください`)
        }
      }
      writeFileSync(FIXTURE, JSON.stringify(next, null, 1) + '\n')
    }, 3_600_000)
    return
  }

  let fixture: Fixture
  let now: Fixture
  beforeAll(() => {
    fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Fixture
    now = build()
  }, 3_600_000)

  it('fixture.genVersion が現在の GEN_VERSION と一致する', () => {
    expect(fixture.genVersion).toBe(GEN_VERSION)
  })
  it('generatePlans の出力（条件 × 6 seed。キー・名前・タグ・解説・配置）が一致する', () => {
    expect(fixture.cases).toHaveLength(ALL.length * SEEDS.length)
    for (const [i, c] of fixture.cases.entries()) expect(now.cases[i], `${c.name} seed=${c.seed}`).toEqual(c)
  })
  it('候補プール（件数・上位10件・全体のハッシュ）が一致する', () => {
    expect(now.pools).toEqual(fixture.pools)
  })
  it('2階建てグリッドの seed 1 の3案と、派生出力のダイジェストが一致する', () => {
    expect(now.grid).toEqual(fixture.grid)
    expect(now.derived).toEqual(fixture.derived)
  })

  it('3案がそろう条件: 人気6の2階建て 5/5・総二階 42 以上・部分二階 51 以上（GEN_VERSION 16 の実測 42・51。v15 は 31・44）', () => {
    for (let i = 0; i < POPULAR * SEEDS.length; i++) expect(fixture.cases[i]?.plans, `${fixture.cases[i]?.name}`).toHaveLength(3)
    const three = (partial: boolean) => gridPlans.filter((g) => isPartial(g.cfg) === partial && g.plans.length === 3).length
    expect(three(false)).toBeGreaterThanOrEqual(42)
    expect(three(true)).toBeGreaterThanOrEqual(51)
  })

  it('提示案はすべてリビング階段の形で、ハード制約と独立検証を満たし、planKey から組み直せる', () => {
    const all = [...popularPlans.map((p, i) => ({ cfg: defined(ALL[Math.floor(i / (SEEDS.length * 3))]).cfg, p })), ...gridPlans.flatMap((g) => g.plans.map((p) => ({ cfg: g.cfg, p })))]
    expect(all.length).toBeGreaterThan(300)
    for (const { cfg, p } of all) {
      const k = `${JSON.stringify(cfg)} ${keyOfPlan(p, cfg)}`
      expect(planViolations(p, cfg), k).toEqual([])
      expect(livingStairViolations(p), k).toEqual([])
      expect(randomIndependentViolations(p, cfg), k).toEqual([])
      expect(guardViolationsIndependent(p, computeDoors), k).toEqual([])
      expect(stairDoorViolations(p, computeDoors), k).toEqual([])
      expect(doorPartnerViolations(p, computeDoors), k).toEqual([])
      // SC の扉は1枚で、相手は玄関・土間だけ（R-DOOR-17）
      expect(scDoorViolations(p, computeDoors), k).toEqual([])
      expect(p.floors[1]?.rooms.some((r) => r.name === 'SC'), k).toBe(false)
    }
    // 新エンジンのリビング階段は SC を足さない（SC はこだわり shoeCloak のときだけ。golden-shoes が検査）ので、SC のある案の存在は要求しない
  })

  it('planFromKey で fixture の提示案を組み直せる（条件が違えば組まない）', () => {
    const sample = loadGrid(`gen-v${GEN_VERSION}-living.json`, (j) => j.grid)
    const cfgs = Object.keys(fixture.grid).map((id) => JSON.parse(id) as PlanConfig)
    expect(sample.groups.flatMap((g, i) => g.map((p) => keyOfPlan(p, defined(cfgs[i]))))).toEqual(Object.values(fixture.grid).flat())
    // 条件が違う（リビング階段を選んでいない）cfg では、その key を組まない
    const [id, keys] = defined(Object.entries(fixture.grid).find(([, ks]) => ks.length > 0))
    const cfg = JSON.parse(id) as PlanConfig
    expect(planFromKey({ ...cfg, feats: cfg.feats.filter((f) => f !== 'livingStair') }, defined(keys[0]))).toBeNull()
  })

  // 目標値ではなく退行の記録。しきい値は GEN_VERSION 11 の実測に余裕を持たせた値（廊下率の上限は GEN_VERSION 14 の実測 8.8〜9.4% に合わせて 8.5 → 9.5）
  it('指標の記録（直下率・廊下率・平均点）', () => {
    const grid = (partial: boolean) => gridPlans.filter((g) => isPartial(g.cfg) === partial).flatMap((g) => g.plans)
    const rows = ([['人気', popularPlans], ['総二階', grid(false)], ['部分二階', grid(true)]] as const).map(([name, ps]) => ({
      name,
      n: ps.length,
      chokka: quantile(ps.map(chokkaRate), 0.5) * 100,
      low: (ps.filter((p) => chokkaRate(p) < 0.4).length / ps.length) * 100,
      hall: quantile(ps.map(hallRatioIndependent), 0.5) * 100,
      score: ps.reduce((s, p) => s + p.score.total, 0) / ps.length,
    }))
    console.log(JSON.stringify(rows))
    const [pop, full, part] = rows.map((r) => defined(r))
    // GEN_VERSION 16 の実測: 直下率の中央値 人気 44.4%・総二階 45.1%・部分二階 44.4%（v15 は 49.4・52.5・55.7）、廊下率 10.8%・9.0%・9.5%（v15 は 8.8〜9.4）
    expect(defined(pop).chokka).toBeGreaterThanOrEqual(42)
    expect(defined(full).chokka).toBeGreaterThanOrEqual(43)
    expect(defined(part).chokka).toBeGreaterThanOrEqual(42)
    for (const r of rows) expect(r.hall, r.name).toBeLessThanOrEqual(11.5)
  })
})
