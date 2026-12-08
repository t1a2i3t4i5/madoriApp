import { describe, expect, it } from 'vitest'
import { carveFloor } from './carve'
import { privateStorageCount, storageOf, storageRatio } from './closets'
import { computeDoors, sharedEdge } from './derive'
import { GEN_VERSION, candidatesOf, generatePlans } from './generate'
import { gridFullSample } from './fixtureSamples'
import { randomIndependentViolations } from './random/independent'
import { ROOM } from './rooms'
import { SCORE_WEIGHTS, scorePlan } from './score'
import {
  CONDITIONS, PARTIAL_CONDITIONS, SEEDS, defined, ownerViolations,
  privateStorageIndependent, storageRatioIndependent,
} from './testing'
import type { Plan, Room, RoomType } from './types'

const ALL = [...CONDITIONS, ...PARTIAL_CONDITIONS]
const POPULAR = [...CONDITIONS.slice(0, 3), ...PARTIAL_CONDITIONS.slice(0, 3)]
const label = (p: Plan) => `seed${p.trial?.seed}-t${p.trial?.t}`
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0

function room(type: RoomType, x: number, y: number, w: number, h: number, extra: Partial<Room> = {}): Room {
  return { type, name: type, x, y, w, h, area: w * h, target: ROOM[type].target, minArea: ROOM[type].minArea, ...extra }
}

describe('GEN_VERSION 5: 付属収納の不変条件（全候補）', () => {
  it('全候補（seed 1）の案で、独立検証（持ち主の関係を含む）の違反が0', () => {
    let n = 0
    const bad: string[] = []
    for (const { name, cfg } of ALL) {
      for (const p of candidatesOf(cfg, 1)) {
        n++
        // 新エンジンの独立検証（持ち主の関係 ownerViolations を含む。帯のホール規則は外してある）
        const v = randomIndependentViolations(p, cfg)
        if (v.length && bad.length < 10) bad.push(`${name} ${label(p)}: ${v[0]}`)
      }
    }
    expect(n).toBeGreaterThan(1000)
    expect(bad).toEqual([])
  }, 120_000)

  it('of を持つ部屋のドアは1枚だけで、相手は持ち主、種類は折れ戸。クローゼットを持つ個室は短辺・最小面積・外壁接触を満たす', () => {
    let owned = 0
    const bad: string[] = []
    for (const { name, cfg } of ALL) {
      for (const p of candidatesOf(cfg, 1)) {
        for (const fl of p.floors) {
          const doors = computeDoors(fl.rooms)
          for (const r of fl.rooms) {
            if (!r.of) continue
            owned++
            const mine = doors.filter((d) => d.a === r || d.b === r)
            const partner = mine[0] && (mine[0].a === r ? mine[0].b : mine[0].a)
            const ok = mine.length === 1 && mine[0]?.kind === 'fold' && !!partner && partner.x === r.x + r.of.dx && partner.y === r.y + r.of.dy
            if (!ok && bad.length < 10) bad.push(`${name} ${label(p)} ${r.name}: ドア ${mine.length} 枚`)
            // クローゼットを持つ個室には、ホール（GEN_VERSION 6 から玄関・土間・LDK も。動線のガード G3）へのドアがある（切り出しで個室の接続を失っていない）
            const circ = new Set(['hall', 'entry', 'doma', 'ldk'])
            if (r.type === 'closet' && partner && fl.rooms.some((q) => q.type === 'hall') && !doors.some((d) => (d.a === partner && circ.has(d.b.type)) || (d.b === partner && circ.has(d.a.type))) && bad.length < 10) {
              bad.push(`${name} ${label(p)} 持ち主 ${partner.name} にホール・玄関・土間・LDK へのドアがない`)
            }
            if (r.type === 'closet' && partner) {
              if ((Math.min(partner.w, partner.h) < (partner.type === 'master' ? 6 : 5) || partner.area < partner.minArea - 1) && bad.length < 10) bad.push(`${name} ${label(p)} 持ち主 ${partner.name} が小さい`)
            }
          }
        }
      }
    }
    expect(owned).toBeGreaterThan(1000)
    expect(bad).toEqual([])
  }, 120_000)

  it('closets.ts（本体）と testing.ts（独立実装）の収納率・個室付属が一致する', () => {
    for (const { cfg } of POPULAR) {
      for (const p of generatePlans(cfg, 1)) {
        expect(storageRatio(p)).toBeCloseTo(storageRatioIndependent(p), 12)
        expect(privateStorageCount(p)).toEqual(privateStorageIndependent(p))
      }
    }
  }, 120_000)
})

describe('収納率の退行防止（人気6条件 × 6 seed、feasibility グリッド seed 1）', () => {
  // 実測（GEN_VERSION 5。階段の前を塞ぐホール帯の行き止まりの切り出しをやめた後）: 収納率の中央値 9.6%、10%未満 55.6%、個室付属 82.5%、全個室付属 63.0%。
  // 実測（GEN_VERSION 6）: 個室付属 74.9%、全個室付属 48.1%（v5 から低下。階段を 4×5/4×6 にそろえて北帯の高さを 5・6 に固定したため、北帯の洋室が幅 7 以上でないとクローゼットを切り出せない）。
  // 下限は実測の少し下に置く（仕様 9.4 の表の試作値は 10.8%・40%・87%・67% で、行き止まりの切り出しが減った分だけ下がった）
  const plans = POPULAR.flatMap(({ cfg }) => SEEDS.flatMap((s) => generatePlans(cfg, s)))
  const ratios = plans.map(storageRatioIndependent)

  it('人気: 収納率の中央値 ≥ 9%、10%未満の案 ≤ 60%', () => {
    expect(plans).toHaveLength(POPULAR.length * SEEDS.length * 3)
    expect(median(ratios)).toBeGreaterThanOrEqual(0.09)
    expect(ratios.filter((r) => r < 0.1).length / ratios.length).toBeLessThanOrEqual(0.6)
  })

  it('人気: 個室の収納付属率 ≥ 72%、全個室に収納がある案 ≥ 45%', () => {
    let w = 0
    let t = 0
    let all = 0
    for (const p of plans) {
      const s = privateStorageIndependent(p)
      w += s.with
      t += s.total
      if (s.with === s.total) all++
    }
    expect(w / t).toBeGreaterThanOrEqual(0.72)
    expect(all / plans.length).toBeGreaterThanOrEqual(0.45)
  })

  it('グリッド（fixture と同じ条件）: 収納率の中央値 ≥ 8%。洗面の最大面積超過は実測（91室／240案）以下', () => {
    // fixture の提示案の planKey から組み直す（ライブ生成しない）
    expect(gridFullSample().genVersion).toBe(GEN_VERSION)
    const grid: number[] = []
    let washOver = 0
    for (const p of gridFullSample().plans) {
      grid.push(storageRatioIndependent(p))
      for (const f of p.floors) for (const r of f.rooms) if (r.type === 'wash' && r.area > ROOM.wash.maxArea) washOver++
    }
    expect(grid.length).toBeGreaterThan(200)
    // 実測（seed 1、3案が出る69条件の207案）: 中央値 8.6%。下限 0.08 はその少し下
    expect(median(grid)).toBeGreaterThanOrEqual(0.08)
    expect(washOver).toBeLessThanOrEqual(91)
  })
})

describe('スコア: 個室収納', () => {
  it('重みの合計は1。個室収納は0.10、既存7項目は従来の ×0.9', () => {
    const w = SCORE_WEIGHTS
    expect(Object.values(w).reduce((s, v) => s + v, 0)).toBeCloseTo(1, 12)
    expect(w.個室収納).toBe(0.1)
    expect(w.二面採光).toBeCloseTo(0.2 * 0.9, 12)
    expect(w.縦横比).toBeCloseTo(0.15 * 0.9, 12)
    expect(w['910モジュール']).toBeCloseTo(0.05 * 0.9, 12)
  })

  it('個室収納の項目は、付属率と一致する（個室がなければ 1）', () => {
    for (const { cfg } of POPULAR) {
      for (const p of generatePlans(cfg, 2)) {
        const s = privateStorageCount(p)
        expect(p.score.parts.個室収納).toBeCloseTo(s.total ? s.with / s.total : 1, 12)
        expect(scorePlan(p).total).toBe(p.score.total)
      }
    }
  }, 120_000)
})

describe('carveFloor（割り付け後の収納化）', () => {
  /** 北帯（個室2・階段）/ ホール帯 / 南帯（玄関・LDK）の20×18 */
  const floor = (extra: Room[] = []): Room[] => [
    room('bed', 0, 0, 8, 8), room('bed', 8, 0, 8, 8), room('stair', 16, 0, 4, 8),
    room('hall', 0, 8, 20, 2),
    room('entry', 0, 10, 4, 8), room('ldk', 4, 10, 16, 8),
    ...extra,
  ]

  it('ホール帯の行き止まりをクローゼットにする（持ち主は上の個室）。入力は書き換えない', () => {
    const input = floor()
    const snapshot = JSON.stringify(input)
    const out = carveFloor(input)
    expect(JSON.stringify(input)).toBe(snapshot)
    const cl = defined(out.find((r) => r.type === 'closet'))
    expect(cl.y).toBe(8)
    expect(cl.h).toBe(2)
    expect(cl.w).toBeGreaterThanOrEqual(4)
    expect(cl.w).toBeLessThanOrEqual(6)
    // 階段（東端）の前は塞がない: 階段はホールと辺を共有し続け、クローゼットは階段のない西端に切る
    expect(cl.x).toBe(0)
    const stair = defined(out.find((r) => r.type === 'stair'))
    expect(sharedEdge(stair, defined(out.find((r) => r.type === 'hall')))).not.toBeNull()
    const owner = defined(out.find((r) => r.x === cl.x + defined(cl.of).dx && r.y === cl.y + defined(cl.of).dy))
    expect(owner.type).toBe('bed')
    // 面積は保存され、ホールはその分だけ減る
    expect(out.reduce((s, r) => s + r.area, 0)).toBe(input.reduce((s, r) => s + r.area, 0))
    expect(ownerViolations({ W: 20, H: 18, arch: 0, totalArea: 360, floors: [{ label: '1F', rooms: out }] } as Plan)).toEqual([])
  })

  it('階段がホールの端にあり、両端とも切ると階段の前を塞ぐ形では、階段の側の端を切らない', () => {
    // 階段（東端 x16〜20）がホール（y8〜10）と辺を共有している。東端を切ると階段の前を塞ぐ
    const rooms = [
      room('bed', 0, 0, 8, 8), room('bed', 8, 0, 8, 8), room('stair', 16, 0, 4, 8),
      room('hall', 0, 8, 20, 2), room('entry', 0, 10, 4, 8), room('ldk', 4, 10, 16, 8),
    ]
    const out = carveFloor(rooms)
    const hall = defined(out.find((r) => r.type === 'hall'))
    expect(sharedEdge(defined(out.find((r) => r.type === 'stair')), hall)).not.toBeNull()
    expect(out.filter((r) => r.type === 'closet').every((r) => r.x + r.w <= 16)).toBe(true)
    // 西の個室が先に切られ、東の個室には切れない（階段の側）。ホールの東端は階段の下まで残る
    expect(hall.x + hall.w).toBe(20)
  })

  it('吸収で太った収納（持ち主がなく奥行が2を超える store）は「納戸」と表示する。奥行2の収納・持ち主のある収納は「収納」のまま', () => {
    const rooms = [
      room('bed', 0, 0, 6, 8), room('store', 6, 0, 4, 8), room('bed', 10, 0, 6, 8), room('stair', 16, 0, 4, 8),
      room('hall', 0, 8, 20, 2), room('entry', 0, 10, 4, 8), room('ldk', 4, 10, 16, 8),
    ]
    const out = carveFloor(rooms)
    expect(out.find((r) => r.x === 6 && r.y === 0)?.name).toBe('納戸')
    // 奥行2の持ち主のない収納は付け替わる（クローゼット）か、収納のまま
    const thin = carveFloor([
      room('bed', 0, 0, 8, 8), room('store', 8, 0, 2, 8, { name: '収納' }), room('bed', 10, 0, 6, 8), room('stair', 16, 0, 4, 8),
      room('hall', 0, 8, 20, 2), room('entry', 0, 10, 4, 8), room('ldk', 4, 10, 16, 8),
    ])
    expect(thin.some((r) => r.name === '納戸')).toBe(false)
  })

  it('全候補（seed 1）で、「納戸」は持ち主のない store だけ。持ち主のない奥行3以上の store は必ず「納戸」', () => {
    // v16 実測: 新エンジンの repair.ts（ホール片の収納化 1c）が持ち主のない納戸（面積 6〜16・短辺 2 以上）を直接作るので、
    // 奥行 2 の持ち主のない store も「納戸」になる（seed 1・全 ALL 条件で 1838 室）。旧基準は「持ち主のない奥行3以上だけが納戸」。
    // 持ち主のない奥行 2 の store は納戸・収納のどちらもありうるので、名前の一致は見ない（納戸は持ち主なしに限る、で固定）
    // なお旧検査「持ち主のある store は『収納』」は復活させていない。seed 1・全 ALL 条件の全候補（candidatesOf）で
    // 持ち主のある store は 0 室（持ち主の付く収納は repair・carve で closet になるため type が store のまま残らない）で、検査が空振りになるため。
    // 番兵（ownedStore）で 0 を固定する。将来の版で持ち主のある store が出たらここが落ちるので、旧検査を復活させる
    let nando = 0
    let fatSeen = 0
    let ownedStore = 0
    for (const { cfg } of ALL) {
      for (const p of candidatesOf(cfg, 1)) {
        for (const fl of p.floors) {
          for (const r of fl.rooms) {
            if (r.type !== 'store') continue
            const msg = `${label(p)} ${r.x},${r.y},${r.w},${r.h}`
            if (r.of) ownedStore++
            if (r.name === '納戸') {
              nando++
              expect(r.of, msg).toBeUndefined()
            }
            if (!r.of && r.name !== 'SC' && Math.min(r.w, r.h) > 2) {
              fatSeen++
              expect(r.name, msg).toBe('納戸')
            }
          }
        }
      }
    }
    expect(nando).toBeGreaterThan(0)
    expect(fatSeen).toBeGreaterThan(0)
    // 番兵: 持ち主のある store は全候補で 0 室（出てきたら「持ち主のある store は『収納』」の旧検査を復活させる）
    expect(ownedStore).toBe(0)
  }, 120_000)

  it('持ち主のない収納（奥行2・2×4 以上）を、収納のない個室のクローゼットに付け替える', () => {
    const rooms = [
      room('bed', 0, 0, 8, 8), room('store', 8, 0, 2, 8), room('bed', 10, 0, 6, 8), room('stair', 16, 0, 4, 8),
      room('hall', 0, 8, 20, 2), room('entry', 0, 10, 4, 8), room('ldk', 4, 10, 16, 8),
    ]
    const out = carveFloor(rooms)
    const cl = defined(out.find((r) => r.x === 8 && r.y === 0))
    expect(cl.type).toBe('closet')
    expect(cl.name).toBe('CL')
    // 付け替えた個室は、収納を持つ
    const bed = defined(out.find((r) => r.x === 0 && r.y === 0))
    expect(storageOf(out, bed)).toBe(cl)
  })

  it('奥行が2を超える収納は付け替えない（吸収で太った収納をクローゼットと呼ばない）', () => {
    const rooms = [
      room('bed', 0, 0, 6, 8), room('store', 6, 0, 4, 8), room('bed', 10, 0, 6, 8), room('stair', 16, 0, 4, 8),
      room('hall', 0, 8, 20, 2), room('entry', 0, 10, 4, 8), room('ldk', 4, 10, 16, 8),
    ]
    const out = carveFloor(rooms)
    expect(out.find((r) => r.x === 6 && r.y === 0)?.type).toBe('store')
  })

  it('個室がなければ何もしない（個室のない階は入力と同じ）', () => {
    const rooms = [room('wash', 0, 0, 4, 6), room('stair', 16, 0, 4, 8), room('hall', 0, 8, 20, 2), room('entry', 0, 10, 4, 8), room('ldk', 4, 10, 16, 8)]
    expect(carveFloor(rooms)).toEqual(rooms)
  })
})

describe('解説文との整合（収納）', () => {
  it('全個室に収納がある案は「すべての個室にクローゼットがあり」を含み、ない案は弱点に触れる', async () => {
    const { explainPlan } = await import('./explain')
    let all = 0
    let some = 0
    for (const { cfg } of POPULAR) {
      for (const p of candidatesOf(cfg, 1).slice(0, 80)) {
        const s = privateStorageCount(p)
        const text = explainPlan(cfg, p)
        if (s.with === s.total) {
          all++
          expect(text).toContain('すべての個室にクローゼットがあり')
          expect(text).not.toContain('クローゼットのない個室')
        } else {
          some++
          expect(text).toContain('クローゼットのない個室があること')
          expect(text).not.toContain('すべての個室にクローゼット')
        }
      }
    }
    expect(all).toBeGreaterThan(0)
    expect(some).toBeGreaterThan(0)
  }, 120_000)
})
