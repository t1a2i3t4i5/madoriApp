import { describe, expect, it } from 'vitest'
import type { Plan, Room, RoomType } from './types'
import { wetViolations, validatePlan, shortSideViolations, validateRooms } from './validate'
import { guardViolations, mouthRuleOk } from './circulation'
import { computeDoors } from './derive'
import { candidatesOf } from './generate'
import { MIN_SHORT, ROOM } from './rooms'
import { CONDITIONS, LIVING, defined } from './testing'

function room(type: RoomType, x: number, y: number, w = 4, h = 4): Room {
  return { type, name: type, x, y, w, h, area: w * h, target: w * h, minArea: 8 }
}

describe('wetViolations（水回りの隣接）', () => {
  it('浴室・ランドリー・トイレが洗面や水回りに接していれば違反なし', () => {
    expect(wetViolations([room('laundry', 0, 0), room('wash', 4, 0), room('bath', 8, 0), room('wc', 4, 4)])).toEqual([])
  })
  it('浴室が洗面に接していなければ違反', () => {
    expect(wetViolations([room('wash', 0, 0), room('bath', 8, 0)])).toHaveLength(1)
  })
  it('ランドリーが洗面に接していなければ違反', () => {
    expect(wetViolations([room('laundry', 0, 0), room('wash', 8, 0)])).toHaveLength(1)
  })
  it('トイレは水回りのどれにも接していなければ違反。水回りがない階では対象外', () => {
    expect(wetViolations([room('wash', 0, 0), room('wc', 12, 0)])).toHaveLength(1)
    expect(wetViolations([room('wc', 12, 0), room('hall', 0, 0)])).toEqual([])
  })
  it('辺の共有が1セルだけ（角・短い辺）では接していない扱い', () => {
    expect(wetViolations([room('wash', 0, 0), room('bath', 4, 3)])).toHaveLength(1)
  })
  it('キッチン・パントリーは対象外', () => {
    expect(wetViolations([room('kitchen', 0, 0), room('pantry', 20, 0)])).toEqual([])
  })
})

describe('制約C: 水回りの隣接は新エンジンの候補（検証後）で違反0件', () => {
  const NAMES = ['30坪/2階/個室3', '40坪/2階/全部のせ', '34坪/平屋/ランドリー+書斎']
  for (const name of NAMES) {
    it(`${name}: seed 1・2 の全候補で wetViolations が空`, () => {
      const cfg = defined(CONDITIONS.find((c) => c.name === name)).cfg
      let built = 0
      for (const seed of [1, 2]) {
        for (const plan of candidatesOf(cfg, seed)) {
          built++
          for (const fl of plan.floors) expect(wetViolations(fl.rooms)).toEqual([])
        }
      }
      expect(built).toBeGreaterThan(0)
    })
  }

  it('違反のある Plan は validatePlan が false を返す', () => {
    const cfg = defined(CONDITIONS.find((c) => c.name === '34坪/平屋/ランドリー+書斎')).cfg
    const plan: Plan | undefined = candidatesOf(cfg, 1)[0] // 検証を通った候補の先頭を使う
    const ok = defined(plan, '検証を通る案')
    expect(validatePlan(ok)).toBe(true)
    // 洗面を取り除く → 浴室・ランドリーが洗面に接していない違反になる
    const broken: Plan = {
      ...ok,
      floors: ok.floors.map((fl) => ({ ...fl, rooms: fl.rooms.filter((r) => r.type !== 'wash') })),
    }
    expect(broken.floors.some((fl) => wetViolations(fl.rooms).length > 0)).toBe(true)
    expect(validatePlan(broken)).toBe(false)
  })
})

/** 期待する閾値（種別ごとのリテラル。MIN_SHORT から導出せず、表そのものの変更を検出する） */
const EXPECTED_MIN_SHORT: Partial<Record<RoomType, number>> = {
  master: 6, bed: 5, study: 5, washitsu: 5,
  bath: 3, wash: 3, wc: 2, laundry: 3,
  kitchen: 3, pantry: 2, wic: 3, closet: 2,
  entry: 3, doma: 3,
}

describe('shortSideViolations（最小の短辺）', () => {
  const at = (type: RoomType, w: number, h: number) => room(type, 0, 0, w, h)
  it('MIN_SHORT は期待する閾値表と一致する（種別ごとのリテラル）', () => {
    expect(MIN_SHORT).toEqual(EXPECTED_MIN_SHORT)
  })
  it('閾値ちょうどは通り、1 小さいと落ちる（縦横どちらの向きでも）', () => {
    for (const [type, need] of Object.entries(EXPECTED_MIN_SHORT) as [RoomType, number][]) {
      expect(shortSideViolations([at(type, need, 12)]), `${type} ちょうど`).toEqual([])
      expect(shortSideViolations([at(type, 12, need)]), `${type} ちょうど(縦)`).toEqual([])
      expect(shortSideViolations([at(type, need - 1, 12)]), `${type} -1`).toHaveLength(1)
      expect(shortSideViolations([at(type, 12, need - 1)]), `${type} -1(縦)`).toHaveLength(1)
    }
  })
  it('メッセージは「洋室の短辺 4 が最小 5 未満」の形', () => {
    expect(shortSideViolations([{ ...at('bed', 4, 9), name: '洋室1' }])).toEqual(['洋室1の短辺 4 が最小 5 未満'])
  })
  it('hall・void・stair・ldk・store は対象外', () => {
    for (const t of ['hall', 'void', 'stair', 'ldk', 'store'] as RoomType[]) expect(shortSideViolations([at(t, 1, 1)]), t).toEqual([])
  })
  // 結合セルは残る種別（玄関+土間→doma、キッチン+パントリー→kitchen）の閾値で判定する。
  // パントリー（2）だけを満たす幅 2 のキッチン結合セルも、玄関と同じ 3 を満たさない土間結合セルも落ちる
  it('結合セルは残る種別の閾値で判定する（doma は 3、kitchen は pantry より厳しい 3）', () => {
    expect(shortSideViolations([at('doma', 2, 12)])).toHaveLength(1)
    expect(shortSideViolations([at('doma', 3, 12)])).toEqual([])
    expect(shortSideViolations([at('kitchen', 2, 12)])).toHaveLength(1)
    expect(shortSideViolations([at('kitchen', 3, 12)])).toEqual([])
    expect(shortSideViolations([at('pantry', 2, 12)])).toEqual([])
  })
})

describe('testing.ts の独立定義', () => {
  it('居室の定義が rooms.ts の ROOM カテゴリと矛盾しない（独立定義のずれ検出）', () => {
    for (const t of LIVING) expect(['living', 'bed']).toContain(ROOM[t as keyof typeof ROOM].cat)
  })
})

describe('リビング階段の規則（R-STAIR-10）は、規則を渡したときだけ効く', () => {
  // 北帯: 洗面・浴室・トイレ・階段（東端） / ホール（西端を LDK が吸収済みで 6 幅） / 南帯: 玄関・SC・LDK（階段の口の前まで +2 で伸びる）
  const plate = { x: 0, y: 0, W: 16, H: 14 }
  const out: Room[] = [
    room('wc', 0, 0, 3, 5), room('wash', 3, 0, 5, 5), room('bath', 8, 0, 4, 5), room('stair', 12, 0, 4, 5),
    room('hall', 0, 5, 6, 2),
    room('entry', 0, 7, 3, 7), room('store', 3, 7, 3, 7),
    room('ldk', 6, 5, 10, 9),
  ]
  it('G4（玄関から LDK を通らずに階段へ行けない）の置き換えは livingStair を渡したときだけ', () => {
    expect(guardViolations(out)).toContain('玄関から LDK を通らずに階段へ行けない')
    expect(guardViolations(out, computeDoors(out), { livingStair: true })).toEqual([])
  })
  it('validateRooms・mouthRuleOk の口の全幅の緩和も、部屋の形だけでは効かない', () => {
    expect(validateRooms(out, plate)).toBe(false)
    expect(validateRooms(out, plate, { livingStair: true })).toBe(true)
    expect(mouthRuleOk(out)).toBe(false)
    expect(mouthRuleOk(out, { livingStair: true })).toBe(true)
  })
})
