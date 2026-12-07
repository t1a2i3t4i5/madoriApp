import { describe, expect, it } from 'vitest'
import { computeDoors } from './derive'
import { planFromKey } from './enumerate'
import { gridFullSample, gridPartSample, popularSample } from './fixtureSamples'
import { GEN_VERSION } from './generate'
import { hasHouseworkLoop } from './loop'
import { ENTRY_HALL, ROOM } from './rooms'
import { houseworkLoopIndependent } from './testing'
import type { Plan, PlanConfig, Room, RoomType } from './types'

const room = (type: RoomType, x: number, y: number, w: number, h: number, name: string = type): Room => ({
  type, name, x, y, w, h, area: w * h, target: ROOM[type].target, minArea: ROOM[type].minArea,
})
const flat = (rooms: Room[]): Plan => ({ W: 12, H: 10, arch: 0, totalArea: 120, floors: [{ label: '1F', rooms }] })
const both = (p: Plan) => {
  const a = hasHouseworkLoop(p)
  expect(houseworkLoopIndependent(p, computeDoors)).toBe(a)
  return a
}

describe('hasHouseworkLoop: 手計算の例', () => {
  // 北に洗面と LDK（互いに接する）、南に全幅のホール
  const wash = room('wash', 0, 0, 4, 5)
  const ldk = room('ldk', 4, 0, 8, 5)
  const hall = room('hall', 0, 5, 12, 3)

  it('LDK⇄洗面⇄ホール⇄LDK は家事回遊', () => {
    expect(both(flat([wash, ldk, hall]))).toBe(true)
  })
  it('一本道（ホールがない）は回遊ではない', () => {
    expect(both(flat([wash, ldk]))).toBe(false)
  })
  it('つながるホール・玄関ホール・玄関は1つの空間: LDK から2か所入れるだけでは回遊ではない', () => {
    // 洗面はホールと玄関ホールの両方に接する。まとめなければ LDK⇄ホール⇄洗面⇄玄関ホール⇄LDK の閉路になるが、まとめると洗面への辺は1本
    const rooms = [room('ldk', 0, 0, 12, 5), room('hall', 0, 5, 6, 3), room('hall', 6, 5, 6, 3, ENTRY_HALL), room('wash', 4, 8, 4, 2), room('entry', 8, 8, 4, 2)]
    expect(both(flat(rooms))).toBe(false)
  })
  it('まとめた空間を通ってはじめて閉路になる: LDK と洗面が別々のホールに接する', () => {
    // LDK はホールだけ、洗面は玄関ホールだけに接する。LDK⇄洗面⇄玄関ホール⇄ホール⇄LDK で一周する
    const rooms = [room('wash', 0, 0, 4, 5), ldk, room('hall', 0, 5, 4, 3, ENTRY_HALL), room('hall', 4, 5, 8, 3)]
    expect(both(flat(rooms))).toBe(true)
  })
  it('洗面・ランドリーを含まない閉路（LDK⇄キッチン⇄ホール）は数えない', () => {
    expect(both(flat([room('kitchen', 0, 0, 4, 5), ldk, hall]))).toBe(false)
  })
  it('トイレは経路に入れない', () => {
    expect(both(flat([wash, ldk, room('wc', 0, 5, 12, 3)]))).toBe(false)
  })
  it('2F は対象にしない', () => {
    const p = flat([wash, ldk])
    expect(both({ ...p, floors: [...p.floors, { label: '2F', rooms: [wash, ldk, hall] }] })).toBe(false)
  })
})

/** 提示案の標本は fixture の planKey から組み直す（fixtureSamples.ts）。人気6 × SEEDS と、feasibility グリッド × seed 1 */
const TIMEOUT = 600_000
const count = (ps: Plan[]) => [ps.filter(hasHouseworkLoop).length, ps.length]

describe('家事回遊の観測（GEN_VERSION 16 の提示案）', () => {
  it('標本 fixture の genVersion が現在の GEN_VERSION と一致する', () => {
    for (const s of [popularSample(), gridFullSample(), gridPartSample()]) expect(s.genVersion).toBe(GEN_VERSION)
  }, TIMEOUT)
  it('core と testing.ts の独立実装が全標本で一致する', () => {
    const all = [...popularSample().plans, ...gridFullSample().plans, ...gridPartSample().plans]
    expect(all).toHaveLength(584)
    for (const p of all) expect(hasHouseworkLoop(p)).toBe(houseworkLoopIndependent(p, computeDoors))
  }, TIMEOUT)
  // 値は GEN_VERSION 16（新エンジン）の実測（v15 は 人気6 0/108・総二階 12/93・平屋 0/114・部分二階 27/132）。生成が変わったら測り直す。新エンジンは家事回遊を生成で狙わない（こだわり『回遊動線』を選んだときだけ必須化）が、配置のランダム性で平屋の約3割に家事回遊ができる
  it('人気6: 9.3%（10/108）', () => {
    expect(count(popularSample().plans)).toEqual([10, 108])
  }, TIMEOUT)
  it('グリッド総二階: 20.9%（29/139）', () => {
    expect(count(gridFullSample().plans.filter((p) => p.floors.length === 2))).toEqual([29, 139])
  }, TIMEOUT)
  it('グリッド平屋: 27.6%（48/174）', () => {
    expect(count(gridFullSample().plans.filter((p) => p.floors.length === 1))).toEqual([48, 174])
  }, TIMEOUT)
  it('グリッド部分二階: 44.2%（72/163）', () => {
    expect(count(gridPartSample().plans)).toEqual([72, 163])
  }, TIMEOUT)
  // 件数が合ったまま中身が入れ替わる退行を拾う
  const doma: PlanConfig = { area: 40, floors: 2, rooms: 2, parking: 1, garden: 1, feats: ['doma'] }
  const washitsu: PlanConfig = { area: 40, floors: 2, rooms: 2, parking: 1, garden: 1, feats: ['washitsu', 'laundry', 'pantry', 'wic'] }
  const partial: PlanConfig = { area: 32, floors: 2, rooms: 2, parking: 1, garden: 1, feats: ['laundry', 'pantry', 'wic'], story: 'partial' }
  // 旧エンジンの planKey は復元できないので、新エンジンの案（seed 1 の候補で家事回遊のある最上位）の r- 形式の key に差し替えた。
  // 同じ条件の seed 1 の候補中の陽性数: doma 62/300・washitsu 23/77・partial 87/202（v16 実測）
  it.each([
    [doma, 'r-40.2.2.doma-1-544'],
    [washitsu, 'r-40.2.2.laundry+pantry+washitsu+wic-1-4670'],
    [partial, 'r-32.2.2.laundry+pantry+wic.p-1-289'],
  ])('陽性の案: %o %s', (cfg, key) => {
    const p = planFromKey(cfg, key)
    if (!p) throw new Error(`planFromKey が再構築できません: ${key}`)
    expect(both(p)).toBe(true)
  }, TIMEOUT)
})
