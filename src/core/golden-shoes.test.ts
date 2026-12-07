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
import { storageRatio } from './closets'
import { hasHouseworkLoop } from './loop'
import {
  CONDITIONS, PARTIAL_CONDITIONS, SEEDS, canon, chokkaRate, defined, guardViolationsIndependent,
  doorPartnerViolations, hallRatioIndependent, houseworkLoopIndependent, livingStairViolations, quantile, scDoorViolations,
  shoeCloakViolations, stairDoorViolations,
} from './testing'
import { isPartial, type PlanConfig, type ScoredPlan } from './types'

/**
 * シューズクロークを選んだ条件のスナップショット（__fixtures__/gen-v<GEN_VERSION>-shoes.json）。更新は
 *   UPDATE_GOLDEN=1 npx vitest run src/core/golden-shoes.test.ts
 * 書き込みの拒否の規則は golden-fixture.test.ts と同じ。
 * 選んだ条件の指標は目標値（R-IDX-01・R-IDX-02・R-IDX-05・R-SEL-05）の集計に入れない。ここの指標は退行に気づくための記録
 */
const FIXTURE = new URL(`./__fixtures__/gen-v${GEN_VERSION}-shoes.json`, import.meta.url)

const shoes = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'shoeCloak'] })
const both = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'livingStair', 'shoeCloak'] })
const withKaiyu = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'shoeCloak', 'kaiyu'] })
const isKaiyu = (cfg: PlanConfig) => cfg.feats.includes('kaiyu')
const copy = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats] })

const BASE = [...CONDITIONS.slice(0, 3), ...PARTIAL_CONDITIONS.slice(0, 3)]
/** 人気6条件＋シューズクローク */
const SHOES = BASE.map(({ name, cfg }) => ({ name: `${name}＋シューズクローク`, cfg: shoes(cfg) }))
/** 人気6のうち2階建ての5条件＋リビング階段＋シューズクローク */
const BOTH = BASE.filter((c) => c.cfg.floors === 2).map(({ name, cfg }) => ({ name: `${name}＋リビング階段＋シューズクローク`, cfg: both(cfg) }))
/** 人気6条件＋シューズクローク＋回遊動線（端寄せの変種と掛け合わさる。R-PROG-16） */
const KAIYU = BASE.map(({ name, cfg }) => ({ name: `${name}＋シューズクローク＋回遊動線`, cfg: withKaiyu(cfg) }))
const ALL = [...SHOES, ...BOTH, ...KAIYU]

/** feasibility グリッド（golden-fixture の総二階・平屋と golden-partial の部分二階と同じ条件）にシューズクロークを足したものと、さらに回遊動線も足したもの */
function gridCfgs(): PlanConfig[] {
  const base: PlanConfig[] = []
  const push = (cfg: PlanConfig) => { base.push(cfg) }
  for (const area of [20, 23, 26, 30, 36, 40]) {
    for (const rooms of [2, 3, 4, 5]) {
      for (const feats of [[], ['doma'], ['void', 'study'], ['washitsu', 'laundry', 'pantry', 'wic']] as PlanConfig['feats'][]) {
        push({ area, floors: 2, rooms, parking: 1, garden: 1, feats })
      }
    }
  }
  for (const area of [20, 23, 26, 30, 36, 40]) {
    for (const rooms of [2, 3, 4, 5]) {
      for (const feats of [[], ['doma'], ['washitsu', 'laundry', 'pantry', 'wic']] as PlanConfig['feats'][]) {
        push({ area, floors: 1, rooms, parking: 1, garden: 1, feats })
      }
    }
  }
  for (const area of [24, 28, 32, 36, 40]) {
    for (const rooms of [2, 3, 4, 5]) {
      for (const feats of [[], ['doma'], ['void'], ['laundry', 'pantry', 'wic']] as PlanConfig['feats'][]) {
        push({ area, floors: 2, rooms, parking: 1, garden: 1, feats, story: 'partial' })
      }
    }
  }
  return [shoes, withKaiyu].flatMap((add) => base.map(add).filter((cfg) => feasibility(cfg).ok))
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
const popularPlans: { cfg: PlanConfig; p: ScoredPlan }[] = []
const gridPlans: { cfg: PlanConfig; plans: ScoredPlan[] }[] = []

function build(): Fixture {
  popularPlans.length = 0
  gridPlans.length = 0
  const cases: Fixture['cases'] = []
  const derived: Fixture['derived'] = { cases: [], grid: {} }
  for (const { name, cfg } of ALL) {
    for (const seed of SEEDS) {
      const gen = generatePlans(copy(cfg), seed)
      popularPlans.push(...gen.map((p) => ({ cfg, p })))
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

describe(`gen-v${GEN_VERSION}-shoes スナップショット`, () => {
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
  it('グリッドの seed 1 の3案と、派生出力のダイジェストが一致する', () => {
    expect(now.grid).toEqual(fixture.grid)
    expect(now.derived).toEqual(fixture.derived)
  })

  it('3案がそろう条件: 人気6 6/6・両方 5/5・総二階 37・平屋 56・部分二階 50（GEN_VERSION 16 の実測。v15 は 21・37・43）', () => {
    for (const c of fixture.cases) expect(c.plans, `${c.name} seed=${c.seed}`).toHaveLength(3)
    const three = (floors: 1 | 2, partial: boolean) => gridPlans.filter((g) => !isKaiyu(g.cfg) && g.cfg.floors === floors && isPartial(g.cfg) === partial && g.plans.length === 3).length
    expect(three(2, false)).toBeGreaterThanOrEqual(37)
    expect(three(1, false)).toBeGreaterThanOrEqual(56)
    expect(three(2, true)).toBeGreaterThanOrEqual(50)
  })

  it('回遊動線も選ぶと、3案がそろう条件: 人気6 6/6・総二階 31・平屋 55・部分二階 45（GEN_VERSION 16 の実測。v15 は 21・31・43）', () => {
    const popular = fixture.cases.filter((c) => c.name.endsWith('＋シューズクローク＋回遊動線'))
    expect(popular).toHaveLength(KAIYU.length * SEEDS.length)
    for (const c of popular) expect(c.plans, `${c.name} seed=${c.seed}`).toHaveLength(3)
    const three = (floors: 1 | 2, partial: boolean) => gridPlans.filter((g) => isKaiyu(g.cfg) && g.cfg.floors === floors && isPartial(g.cfg) === partial && g.plans.length === 3).length
    expect(three(2, false)).toBe(31)
    expect(three(1, false)).toBe(55)
    expect(three(2, true)).toBe(45)
  })

  it('回遊動線も選んだ条件の提示案は組み直せる。回遊動線を選んでいない条件では組まない', () => {
    const [id, keys] = defined(Object.entries(fixture.grid).find(([cid, ks]) => ks.length > 0 && isKaiyu(JSON.parse(cid) as PlanConfig)))
    const cfg = JSON.parse(id) as PlanConfig
    const key = defined(keys[0])
    expect(keyOfPlan(defined(planFromKey(cfg, key)), cfg)).toBe(key)
    expect(planFromKey({ ...cfg, feats: cfg.feats.filter((f) => f !== 'kaiyu') }, key)).toBeNull()
  })

  it('提示案はすべて 1F に SC が1つあり、SC の扉は玄関・土間だけで、ハード制約と独立検証を満たす', () => {
    const all = [...popularPlans, ...gridPlans.flatMap((g) => g.plans.map((p) => ({ cfg: g.cfg, p })))]
    expect(all.length).toBeGreaterThan(300)
    for (const { cfg, p } of all) {
      const k = `${JSON.stringify(cfg)} ${keyOfPlan(p, cfg)}`
      expect(planViolations(p, cfg), k).toEqual([])
      expect(shoeCloakViolations(p), k).toEqual([])
      expect(scDoorViolations(p, computeDoors), k).toEqual([])
      expect(randomIndependentViolations(p, cfg), k).toEqual([])
      expect(guardViolationsIndependent(p, computeDoors), k).toEqual([])
      expect(stairDoorViolations(p, computeDoors), k).toEqual([])
      expect(doorPartnerViolations(p, computeDoors), k).toEqual([])
      if (p.livingStair) expect(livingStairViolations(p), k).toEqual([])
      expect(planTags(cfg, p), k).toContain('シューズクローク')
      expect(explainPlan(cfg, p), k).toContain('シューズクロークがあり')
      expect(p.kaiyu === true, k).toBe(isKaiyu(cfg))
      if (p.kaiyu) {
        expect(hasHouseworkLoop(p), k).toBe(true)
        expect(houseworkLoopIndependent(p, computeDoors), k).toBe(true)
        expect(planTags(cfg, p), k).toContain('回遊動線')
        // 家事動線とシューズクロークは1つの節にまとめる（「…があり、…があり」と続けない）
        expect(explainPlan(cfg, p), k).toMatch(/家事動線と、(玄関|土間)から入るシューズクロークがあり/)
      }
    }
  })

  it('planFromKey で fixture の提示案を組み直せる。シューズクロークを選んでいない条件では組まない', () => {
    const sample = loadGrid(`gen-v${GEN_VERSION}-shoes.json`, (j) => j.grid)
    const cfgs = Object.keys(fixture.grid).map((id) => JSON.parse(id) as PlanConfig)
    expect(sample.groups.flatMap((g, i) => g.map((p) => keyOfPlan(p, defined(cfgs[i]))))).toEqual(Object.values(fixture.grid).flat())
    const [id, keys] = defined(Object.entries(fixture.grid).find(([, ks]) => ks.length > 0))
    const cfg = JSON.parse(id) as PlanConfig
    const key = defined(keys[0])
    const plain: PlanConfig = { ...cfg, feats: cfg.feats.filter((f) => f !== 'shoeCloak') }
    expect(planFromKey(plain, key)).toBeNull()
  })

  // 目標値ではなく退行の記録。しきい値は GEN_VERSION 13 の実測に余裕を持たせた値（GEN_VERSION 14 で、直下率の下限 人気 60 → 55・総二階 56 → 54・部分二階 64 → 60、廊下率の上限（人気以外）10 → 10.4 に更新。実測 56.1・55.2・61.5、平屋の廊下率 10.2）
  it('指標の記録（直下率・廊下率・収納率・平均点）', () => {
    // 指標は回遊動線を選んでいない標本だけで記録する
    const grid = (floors: 1 | 2, partial: boolean) => gridPlans.filter((g) => !isKaiyu(g.cfg) && g.cfg.floors === floors && isPartial(g.cfg) === partial).flatMap((g) => g.plans)
    const n = SHOES.length * SEEDS.length * 3
    const m = n + BOTH.length * SEEDS.length * 3
    const rows = ([
      ['人気', popularPlans.slice(0, n).map((x) => x.p)], ['両方', popularPlans.slice(n, m).map((x) => x.p)],
      ['総二階', grid(2, false)], ['平屋', grid(1, false)], ['部分二階', grid(2, true)],
    ] as const).map(([name, ps]) => {
      const two = ps.filter((p) => p.floors.length === 2)
      return {
        name,
        n: ps.length,
        chokka: two.length ? quantile(two.map(chokkaRate), 0.5) * 100 : null,
        low: two.length ? (two.filter((p) => chokkaRate(p) < 0.4).length / two.length) * 100 : null,
        hall: quantile(ps.map(hallRatioIndependent), 0.5) * 100,
        store: quantile(ps.map(storageRatio), 0.5) * 100,
        score: ps.reduce((s, p) => s + p.score.total, 0) / ps.length,
      }
    })
    console.log(JSON.stringify(rows))
    const [pop, two, full, flat, part] = rows.map((r) => defined(r))
    // GEN_VERSION 16 の実測（標本の直下率の中央値）: 人気 47.1%・両方 53.2%（v15 は 56.1・52.4）。総二階・部分二階は回遊動線を選ばない標本の値を実行して確かめた下限
    expect(defined(pop).chokka).toBeGreaterThanOrEqual(45)
    expect(defined(two).chokka).toBeGreaterThanOrEqual(44)
    expect(defined(full).chokka).toBeGreaterThanOrEqual(44)
    expect(defined(part).chokka).toBeGreaterThanOrEqual(46)
    expect(defined(two).low).toBeLessThanOrEqual(17)
    expect(defined(full).low).toBeLessThanOrEqual(5)
    expect(defined(part).low).toBeLessThanOrEqual(2)
    expect(defined(pop).score).toBeGreaterThanOrEqual(69)
    expect(defined(two).score).toBeGreaterThanOrEqual(72)
    expect(defined(full).score).toBeGreaterThanOrEqual(71)
    expect(defined(flat).score).toBeGreaterThanOrEqual(64)
    expect(defined(part).score).toBeGreaterThanOrEqual(70)
    for (const r of rows) expect(r.store, r.name).toBeGreaterThanOrEqual(9.5)
    expect(defined(pop).hall).toBeLessThanOrEqual(12.5)
    for (const r of rows.slice(1)) expect(r.hall, r.name).toBeLessThanOrEqual(12.0)
  })
})
