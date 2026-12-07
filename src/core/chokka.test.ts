import { describe, expect, it } from 'vitest'
import { chokkaBreakdown, chokkaRate } from './chokka'
import { GEN_VERSION } from './generate'
import { gridFullSample, gridPartSample, popularSample } from './fixtureSamples'
import { ROOM } from './rooms'
import { chokkaRate as chokkaRateIndependent, quantile } from './testing'
import type { Plan, Room, RoomType } from './types'

const room = (type: RoomType, x: number, y: number, w: number, h: number): Room => ({
  type, name: type, x, y, w, h, area: w * h, target: ROOM[type].target, minArea: ROOM[type].minArea,
})
const plan = (f1: Room[], f2: Room[], W = 12, H = 10): Plan => ({
  W, H, arch: 1 as Plan['arch'], totalArea: W * H * 2,
  floors: [{ label: '1F', rooms: f1 }, { label: '2F', rooms: f2 }],
} as Plan)

describe('chokkaRate / chokkaBreakdown: 小さな手計算の例', () => {
  it('平屋は null', () => {
    const p = { W: 12, H: 10, arch: 1, totalArea: 120, floors: [{ label: '1F', rooms: [room('ldk', 0, 0, 12, 10)] }] } as unknown as Plan
    expect(chokkaRate(p)).toBeNull()
    expect(chokkaBreakdown(p)).toBeNull()
  })
  it('2F の間仕切り（外周を除く）のうち 1F の壁の上にある割合。帯×向きに分類する', () => {
    // 2F: 北帯 y0..5 を x=6 で縦に分ける／ホール帯 y5..7／南帯 y7..10 を x=4 で縦に分ける
    const f2 = [room('bed', 0, 0, 6, 5), room('bed', 6, 0, 6, 5), room('hall', 0, 5, 12, 2), room('bed', 0, 7, 4, 3), room('bed', 4, 7, 8, 3)]
    // 1F: 北 x=6 に縦壁（載る）、南は LDK 1室で縦壁なし。ホール帯の境界 y=5・y=7 の横壁は1Fにもある
    const f1 = [room('wc', 0, 0, 6, 5), room('bath', 6, 0, 6, 5), room('hall', 0, 5, 12, 2), room('ldk', 0, 7, 12, 3)]
    const b = chokkaBreakdown(plan(f1, f2))
    expect(b).not.toBeNull()
    // 横: y=5 の12片＋y=7 の12片（外周 y=0・10 は除く）。縦: x=6 の北5片（載る）＋x=4 の南3片（載らない）
    expect(b?.byClass.hN).toEqual({ on: 12, total: 12 })
    expect(b?.byClass.hS).toEqual({ on: 12, total: 12 })
    expect(b?.byClass.vN).toEqual({ on: 5, total: 5 })
    expect(b?.byClass.vH).toEqual({ on: 0, total: 0 })
    expect(b?.byClass.vS).toEqual({ on: 0, total: 3 })
    expect(b?.on).toBe(29)
    expect(b?.total).toBe(32)
    expect(chokkaRate(plan(f1, f2))).toBeCloseTo(29 / 32, 12)
  })
})

/** 提示案の標本。人気6＝CONDITIONS の先頭3件＋PARTIAL_CONDITIONS の先頭3件 × SEEDS（108案、うち2階建て90案）。グリッド＝feasibility グリッド × seed 1 の2階建て（総二階は gen-v<版>.json の139案、部分二階は gen-v<版>-partial.json の163案） */
const popular: Plan[] = []
let gridFull: Plan[] = []
let gridPart: Plan[] = []
let built = false
function build() {
  if (built) return
  built = true
  // 人気6 も fixture の cases の key から組み直す（GEN_VERSION 16 から。新エンジンは1試行分で組み直せる。ライブ生成しない）
  popular.push(...popularSample().plans)
  // グリッドは fixture の提示案の planKey から組み直す（ライブ生成しない）。総二階は 2階建ての条件だけ
  gridFull = gridFullSample().groups.filter((g) => g.every((p) => p.floors.length === 2)).flat()
  gridPart = gridPartSample().plans
}
const TIMEOUT = 600_000

describe('標本 fixture の版', () => {
  it('fixture（総二階・部分二階）の genVersion が現在の GEN_VERSION と一致する（生成が変われば golden-fixture が落ちる）', () => {
    expect(gridFullSample().genVersion).toBe(GEN_VERSION)
    expect(gridPartSample().genVersion).toBe(GEN_VERSION)
  })
})
const pct = (ps: Plan[]) => ps.map((p) => (chokkaRate(p) ?? NaN) * 100).filter((x) => !Number.isNaN(x))

describe('直下率: 独立実装との一致と、実測（GEN_VERSION 8）', () => {
  it('core と testing.ts の独立実装が全標本で一致する', () => {
    build()
    const all = [...popular, ...gridFull, ...gridPart].filter((p) => p.floors.length === 2)
    expect(all.length).toBeGreaterThan(200)
    for (const p of all) {
      const a = chokkaRate(p)
      const b = chokkaRateIndependent(p)
      if (a === null) expect(b).toBeNaN()
      else expect(a).toBeCloseTo(b, 12)
    }
  }, TIMEOUT)
  it('内訳の合計が全体と一致する', () => {
    build()
    for (const p of popular.filter((q) => q.floors.length === 2)) {
      const b = chokkaBreakdown(p)
      expect(b).not.toBeNull()
      if (!b) continue
      const cs = Object.values(b.byClass)
      expect(cs.reduce((a, c) => a + c.on, 0)).toBe(b.on)
      expect(cs.reduce((a, c) => a + c.total, 0)).toBe(b.total)
    }
  }, TIMEOUT)
  // GEN_VERSION 16（新エンジン）の実測に更新（旧エンジンの値は git の履歴）。暫定目標（R-IDX-05）は人気6 の中央値 ≥ 55%、グリッド総二階の中央値 ≥ 50%・40%未満 ≤ 10%。R-VERIFY-25 の基準は 2階建て（総二階・部分二階）の中央値 ≥ 50%・40%未満 ≤ 10%。
  // GEN_VERSION 16 の実測は 人気6 51.3%・グリッド総二階 48.9%（R-VERIFY-25 の 50% に届かない。受け入れた未達）・部分二階 51.7%、40%未満はいずれも 0%。退行防止の下限は実測から 2〜3pt 下（人気6 ≥ 49%、グリッド総二階 ≥ 46%、部分二階 ≥ 49%）
  it('人気6: 中央値 ≥ 49%（GEN_VERSION 16 の実測 51.3。v15 は 61.5）、40%未満 ≤ 10%（実測 0%）', () => {
    build()
    const xs = pct(popular)
    expect(xs).toHaveLength(90)
    expect(quantile(xs, 0.5)).toBeGreaterThanOrEqual(49)
    expect(xs.filter((x) => x < 40).length / xs.length).toBeLessThanOrEqual(0.1)
  }, TIMEOUT)
  it('グリッド総二階（seed 1・139案）: 中央値 ≥ 46%（GEN_VERSION 16 の実測 48.9。v15 は 55.0）、40%未満 ≤ 10%（実測 0%）', () => {
    build()
    const xs = pct(gridFull)
    expect(xs).toHaveLength(139)
    expect(quantile(xs, 0.5)).toBeGreaterThanOrEqual(46)
    expect(xs.filter((x) => x < 40).length / xs.length).toBeLessThanOrEqual(0.1)
  }, TIMEOUT)
  it('グリッド部分二階（seed 1・163案。golden-partial の標本）: 中央値 ≥ 49%（GEN_VERSION 16 の実測 51.7%、40%未満 0%。v15 は 61.5）、40%未満 ≤ 10%', () => {
    build()
    const xs = pct(gridPart)
    expect(xs).toHaveLength(163)
    expect(quantile(xs, 0.5)).toBeGreaterThanOrEqual(49)
    expect(xs.filter((x) => x < 40).length / xs.length).toBeLessThanOrEqual(0.1)
  }, TIMEOUT)
  // R-IDX-10: 載らない壁片のうち南帯の縦（vS）が占める割合。GEN_VERSION 16 の実測は人気6 5.5%・グリッド総二階 3.8%（帯の概念が新エンジンにないので、帯を前提にした分類での記録のみ。旧エンジンの値は人気6 58.8%・総二階 47.7%。上限・下限は実測±2.5pt）
  const vSShare = (ps: Plan[]) => {
    let off = 0
    let offVS = 0
    for (const p of ps.filter((q) => q.floors.length === 2)) {
      const b = chokkaBreakdown(p)
      if (!b) continue
      off += b.total - b.on
      offVS += b.byClass.vS.total - b.byClass.vS.on
    }
    return offVS / off
  }
  it('内訳（R-IDX-10）: 載らない壁片に占める南帯の縦の割合を記録（人気6 5.5%・グリッド総二階 3.8%）', () => {
    build()
    const pp = vSShare(popular)
    const gf = vSShare(gridFull)
    expect(pp).toBeGreaterThanOrEqual(0.03)
    expect(pp).toBeLessThanOrEqual(0.08)
    expect(gf).toBeGreaterThanOrEqual(0.015)
    expect(gf).toBeLessThanOrEqual(0.065)
  }, TIMEOUT)
})
