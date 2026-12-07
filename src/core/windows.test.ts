import { describe, expect, it } from 'vitest'
import { computeDoors, entryDoor } from './derive'
import { ROOM, findEntry } from './rooms'
import { ventLevelsIndependent, windowSidesIndependent } from './testing'
import type { Plan, Room, RoomType } from './types'
import { floorRect } from './types'
import { computeWindows, windowStats } from './windows'
import { gridFullSample, gridPartSample, popularSample } from './fixtureSamples'
import { GEN_VERSION } from './generate'

const room = (type: RoomType, x: number, y: number, w: number, h: number): Room => ({
  type, name: type, x, y, w, h, area: w * h, target: ROOM[type].target, minArea: ROOM[type].minArea,
})
const FP = { x: 0, y: 0, W: 20, H: 14 }
// 重い走査のテストは並列実行の負荷で既定の30秒を超えるので、明示的に延ばす
const GRID_TIMEOUT = 600_000

describe('computeWindows: 4方位・非居室・収納・玄関ドア', () => {
  it('居室は外壁に接する全ての面に付く（角部屋は両面）', () => {
    const ldk = room('ldk', 0, 6, 12, 8) // 西・南
    const w = computeWindows([ldk], FP).filter((x) => x.room === ldk)
    expect(w.map((x) => x.side).sort()).toEqual(['S', 'W'])
    expect(w.every((x) => x.kind === 'main')).toBe(true)
    const s = w.find((x) => x.side === 'S')
    expect(s && [s.a, s.b]).toEqual([3, 9]) // 長さ min(6, 12−2.4)=6 → 中央 6±3
  })
  it('東西だけに接する居室にも窓が付く', () => {
    const r = room('bed', 0, 4, 6, 5)
    const w = computeWindows([r], FP)
    expect(w.map((x) => x.side)).toEqual(['W'])
  })
  it('非居室は小窓（長さ ≤2）、収納・WIC・クローゼット・パントリーには付けない', () => {
    const rooms = [room('bath', 0, 0, 4, 5), room('wic', 4, 0, 4, 4), room('closet', 8, 0, 2, 5), room('pantry', 10, 0, 3, 3), room('wc', 13, 0, 3, 4)]
    const w = computeWindows(rooms, FP)
    expect(w.filter((x) => x.room.type === 'bath').map((x) => x.kind)).toEqual(['small', 'small'])
    expect(w.filter((x) => x.room.type === 'wc').length).toBe(1)
    for (const t of ['wic', 'closet', 'pantry'] as const) expect(w.some((x) => x.room.type === t)).toBe(false)
    expect(w.filter((x) => x.kind === 'small').every((x) => x.b - x.a <= 2)).toBe(true)
  })
  it('その階の板（fp）で外壁を判定する', () => {
    const fp = { x: 4, y: 0, W: 12, H: 10 }
    const r = room('bed', 4, 0, 6, 5)
    expect(computeWindows([r], fp).map((x) => x.side).sort()).toEqual(['N', 'W'])
  })
  it('玄関の南の小窓は外開きドアと重ならない', () => {
    const e = room('entry', 2, 10, 5, 4)
    const door = entryDoor(e, 14).rect
    for (const x of computeWindows([e], FP).filter((x) => x.side === 'S')) {
      expect(x.b <= door.x || x.a >= door.x + door.w).toBe(true)
    }
  })
  it('吹抜は高窓（high）で、二面採光の数に入れない', () => {
    const v = room('void', 0, 0, 4, 6)
    expect(computeWindows([v], FP).every((x) => x.kind === 'high')).toBe(true)
  })
  it('吹抜の高窓は、隣の居室の二面採光・通風の数に入らない', () => {
    // LDK は南（と西）だけ。北の外壁には吹抜がある。吹抜の高窓が数えられると LDK の方位が増えてしまう
    const ldk = room('ldk', 0, 6, 8, 8) // 西・南
    const v = room('void', 0, 0, 8, 6) // 西・北（高窓のみ）
    const plan: Plan = {
      W: 20, H: 14, arch: 1 as Plan['arch'], totalArea: 280,
      floors: [{ label: '2F', rooms: [v, ldk] }],
    }
    expect(computeWindows(plan.floors[0]?.rooms ?? [], FP).filter((x) => x.room === v).every((x) => x.kind === 'high')).toBe(true)
    const st = windowStats(plan)
    expect(st.rooms.map((r) => r.room)).toEqual([ldk]) // 吹抜は居室ではない
    expect([...(st.rooms[0]?.sides ?? [])].sort()).toEqual(['S', 'W']) // 北は入らない
    expect(st.twoFaceRate).toBe(1)
    // 窓が南の1面だけの居室は、吹抜の高窓があっても A にならない
    const ldk2 = room('ldk', 8, 6, 8, 8) // 南だけ
    const st2 = windowStats({ ...plan, floors: [{ label: '2F', rooms: [room('void', 8, 0, 8, 6), ldk2] }] })
    expect(st2.rooms[0]?.sides).toEqual(['S'])
    expect(st2.rooms[0]?.level).not.toBe('A')
  })
})

/** 独立実装との一致を測る標本: グリッドの提示案（総二階・平屋 207案＋部分二階 132案）＋人気6 × SEEDS（108案）。fixture の planKey から組み直す（ライブ生成しない） */
const crossCheckPlans = (): Plan[] => [...gridFullSample().plans, ...gridPartSample().plans, ...popularSample().plans]

describe('windowStats: 提示案の不変条件と実測', () => {
  const plans = popularSample().plans // 人気6 × SEEDS（108案）
  // 通風 C は観測のみ（R-WIN-03）。GEN_VERSION 16（新エンジン）の人気6 は居室の 10.4%（47/450）。旧エンジンは 0.3% 以下（帯構造で居室が2方位に接しやすかった）。退行防止の上限は 15%
  it('窓のない居室がなく、通風 C の居室は 15% 以下（GEN_VERSION 16 の実測 10.4%）', () => {
    const noWin: string[] = []
    let c = 0, n = 0
    for (const p of plans) {
      const st = windowStats(p)
      c += st.level.C
      n += st.rooms.length
      st.rooms.forEach((r) => { if (r.sides.length === 0) noWin.push(r.room.name) })
      expect(st.floorCross.every(Boolean)).toBe(true)
    }
    expect(noWin).toEqual([])
    expect(c / n).toBeLessThanOrEqual(0.15)
  })
  it('居室の窓の方位が独立実装と一致する（グリッド総二階・平屋・部分二階の提示案＋人気6）', () => {
    for (const p of crossCheckPlans()) {
      const st = windowStats(p)
      const ind = windowSidesIndependent(p)
      expect(st.rooms.map((r) => [...r.sides].sort().join(''))).toEqual(ind.map((r) => [...r.sides].sort().join('')))
    }
  }, GRID_TIMEOUT)
  // 仕様の試算（F3）は 74.4% で、実測 75.8% は +1.4pt 高い。標本は同じ人気6条件×6 seed なので標本差ではなく、試算方法の差
  // （試算は再スコア後の安定ソートと丸めで順位を決めており、本番の選抜〔Gumbel-top-k〕の同点・端数の扱いと違う）
  it('二面採光率の退行防止の下限（人気6条件 ≥0.70。GEN_VERSION 16 の実測 78.0%。v15 は 75.8%）', () => {
    let two = 0, n = 0
    for (const p of plans) { const st = windowStats(p); two += st.rooms.filter((r) => r.sides.length >= 2).length; n += st.rooms.length }
    expect(two / n).toBeGreaterThanOrEqual(0.70)
  })
  it('玄関の窓はドアと重ならない（全提示案）', () => {
    for (const p of plans) {
      p.floors.forEach((fl, i) => {
        const fp = floorRect(p, i)
        const e = findEntry(fl.rooms)
        if (!e || e.y + e.h !== fp.y + fp.H) return
        const d = entryDoor(e, fp.y + fp.H).rect
        for (const w of computeWindows(fl.rooms, fp)) {
          if (w.room === e && w.side === 'S') expect(w.b <= d.x || w.a >= d.x + d.w).toBe(true)
        }
      })
    }
  })
})

/** 提示案の標本（feasibility グリッド・seed 1）。総二階・平屋 207案（居室は GEN_VERSION 14 で 915室。以前の経緯: 918室。GEN_VERSION 10 では洗濯機の部屋の積み方の見直しで 918 に戻った。以前の説明: GEN_VERSION 7 までは 918室。v8 の寄せで2階のスコアが変わり選抜される案が入れ替わったため。案数は同じ 207）／部分二階 132案（543室）。仕様（window-spec.md）の部分二階の標本（99案・439室）とは別で、部分二階の値は仕様と比べない。総二階・平屋の 917室は仕様の 916室と 1室違う。fixture（gen-v<版>.json・gen-v<版>-partial.json）の提示案の planKey から組み直す（ライブ生成しない。人気6 も fixture の cases から）。版の一致は下で検査する */
function grid(): { full: Plan[]; part: Plan[] } {
  return { full: gridFullSample().plans, part: gridPartSample().plans }
}
const rate = (plans: Plan[]) => {
  let two = 0, n = 0, c = 0
  for (const p of plans) {
    const st = windowStats(p)
    two += st.rooms.filter((r) => r.sides.length >= 2).length
    c += st.level.C
    n += st.rooms.length
  }
  return { two: two / n, c: c / n, cCount: c, n }
}

describe('標本 fixture の版', () => {
  it('fixture（総二階・部分二階）の genVersion が現在の GEN_VERSION と一致する（生成が変われば golden-fixture が落ちる）', () => {
    expect(gridFullSample().genVersion).toBe(GEN_VERSION)
    expect(gridPartSample().genVersion).toBe(GEN_VERSION)
    expect(popularSample().genVersion).toBe(GEN_VERSION)
  })
})

describe('windowStats: feasibility グリッド（seed 1）の実測と退行防止', () => {
  it('総二階・平屋（313案・居室1459室）: 二面採光率 ≥0.65（GEN_VERSION 16 の実測 68.1%。v15 は 52.7%）、通風 C ≤19%（実測 15.6% = 227室。v15 は 0.3%）', () => {
    const r = rate(grid().full)
    expect(r.n).toBe(1459)
    expect(r.two).toBeGreaterThanOrEqual(0.65)
    expect(r.c).toBeLessThanOrEqual(0.19)
  }, GRID_TIMEOUT)
  it('部分二階（163案・居室667室）: 二面採光率 ≥0.64（GEN_VERSION 16 の実測 67.9%。v15 は 84.5%。未達は受け入れ済み）、通風 C ≤16%（実測 12.4% = 83室。v15 は 0）', () => {
    const r = rate(grid().part)
    expect(r.n).toBe(667)
    expect(r.c).toBeLessThanOrEqual(0.16)
    expect(r.two).toBeGreaterThanOrEqual(0.64)
  }, GRID_TIMEOUT)
  it('グリッドの総二階の C の居室は 18% 以下（実測 14.0%。v15 は 2階建てに出なかった）', () => {
    let c = 0, n = 0
    for (const p of grid().full) if (p.floors.length > 1) { const st = windowStats(p); c += st.level.C; n += st.rooms.length }
    expect(c / n).toBeLessThanOrEqual(0.18)
  }, GRID_TIMEOUT)
})

describe('通風レベル（A/B/C）の独立実装との一致', () => {
  const doorsOf = (rooms: Room[]) => computeDoors(rooms)
  const entryDoorX = (e: Room, bottom: number) => entryDoor(e, bottom).rect
  it('グリッド総二階・平屋・部分二階の提示案＋人気6で、居室ごとの A/B/C が windowStats と一致する', () => {
    for (const p of crossCheckPlans()) {
      const st = windowStats(p)
      const ind = ventLevelsIndependent(p, doorsOf, entryDoorX)
      expect(st.rooms.map((r) => r.level)).toEqual(ind.map((r) => r.level))
    }
  }, GRID_TIMEOUT)
})
