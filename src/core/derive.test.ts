import { describe, expect, it } from 'vitest'
import { NO_DOOR_PAIRS, PAIR_OK_PAIRS, computeDoors, doorOK, openingPassage, pairKey } from './derive'
import type { Room, RoomType } from './types'

function room(type: RoomType, x: number): Room {
  return { type, name: type, x, y: 0, w: 4, h: 4, area: 16, target: 16, minArea: 8 }
}

describe('doorOK', () => {
  it('NO_DOOR の全ペアが両順序で false', () => {
    for (const [a, b] of NO_DOOR_PAIRS) {
      expect(doorOK(room(a, 0), room(b, 4)), `${a}-${b}`).toBe(false)
      expect(doorOK(room(b, 0), room(a, 4)), `${b}-${a}`).toBe(false)
    }
  })

  it('PAIR_OK の全ペアが両順序で true', () => {
    for (const [a, b] of PAIR_OK_PAIRS) {
      expect(doorOK(room(a, 0), room(b, 4)), `${a}-${b}`).toBe(true)
      expect(doorOK(room(b, 0), room(a, 4)), `${b}-${a}`).toBe(true)
    }
  })

  it('NO_DOOR の主要ペアは表に依存せず両順序で false', () => {
    const fixed: [RoomType, RoomType][] = [
      ['bath', 'entry'], ['bath', 'ldk'], ['bath', 'master'], ['bath', 'bed'],
      ['entry', 'wc'], ['ldk', 'wc'], ['bath', 'wc'], ['stair', 'void'],
    ]
    for (const [a, b] of fixed) {
      expect(doorOK(room(a, 0), room(b, 4)), `${a}-${b}`).toBe(false)
      expect(doorOK(room(b, 0), room(a, 4)), `${b}-${a}`).toBe(false)
    }
  })

  it('浴室のドアは洗面とだけ付く（ホール・階段・土間などとは付かない）', () => {
    expect(doorOK(room('bath', 0), room('wash', 4))).toBe(true)
    expect(doorOK(room('wash', 0), room('bath', 4))).toBe(true)
    for (const t of ['hall', 'stair', 'doma', 'laundry', 'wic', 'study'] as RoomType[]) {
      expect(doorOK(room('bath', 0), room(t, 4)), `bath-${t}`).toBe(false)
      expect(doorOK(room(t, 0), room('bath', 4)), `${t}-bath`).toBe(false)
    }
  })

  const expectDoor = (a: RoomType, b: RoomType, ok: boolean) => {
    expect(doorOK(room(a, 0), room(b, 4)), `${a}-${b}`).toBe(ok)
    expect(doorOK(room(b, 0), room(a, 4)), `${b}-${a}`).toBe(ok)
  }

  it('玄関・土間とキッチンの間は扉を付けない（R-DOOR-21）', () => {
    expectDoor('entry', 'kitchen', false)
    expectDoor('doma', 'kitchen', false)
  })

  it('WIC の扉は主寝室とだけ（R-DOOR-22）', () => {
    expectDoor('wic', 'master', true)
    for (const t of ['hall', 'ldk', 'entry', 'doma', 'bed', 'wash', 'stair', 'pantry'] as RoomType[]) expectDoor('wic', t, false)
  })

  it('パントリーの扉はキッチン・LDK・玄関・土間とだけ（R-DOOR-23）', () => {
    for (const t of ['kitchen', 'ldk', 'entry', 'doma'] as RoomType[]) expectDoor('pantry', t, true)
    for (const t of ['hall', 'wash', 'laundry', 'washitsu', 'study', 'master', 'bed', 'stair'] as RoomType[]) expectDoor('pantry', t, false)
  })

  it('定義の全エントリが正規形（pairKey と一致する形）であること', () => {
    for (const [a, b] of [...NO_DOOR_PAIRS, ...PAIR_OK_PAIRS]) {
      expect(`${a}-${b}`, `${a}-${b} は正規形でない`).toBe(pairKey(a, b))
    }
  })
})

describe('付属収納（Room.of）', () => {
  // 洋室(0,0,6x6) の東に closet(6,0,2x6)、その下（南）にホール
  const bed: Room = { type: 'bed', name: '洋室', x: 0, y: 0, w: 6, h: 6, area: 36, target: 46, minArea: 28 }
  const cl: Room = { type: 'closet', name: 'クローゼット', x: 6, y: 0, w: 2, h: 6, area: 12, target: 8, minArea: 8, of: { dx: -6, dy: 0 } }
  const hall: Room = { type: 'hall', name: 'ホール', x: 6, y: 6, w: 4, h: 2, area: 8, target: 0, minArea: 0 }

  it('持ち主とだけドアが付く（VIA のホールとは付かない）', () => {
    expect(doorOK(bed, cl)).toBe(true)
    expect(doorOK(cl, bed)).toBe(true)
    expect(doorOK(cl, hall)).toBe(false)
    expect(doorOK(hall, cl)).toBe(false)
  })

  it('持ち主でない部屋とは付かない', () => {
    const other: Room = { ...bed, x: 0, y: 6 }
    expect(doorOK(cl, other)).toBe(false)
  })

  it('of のない収納は従来どおり（VIA のホールとドアが付く）', () => {
    const { of: _of, ...plain } = cl
    expect(doorOK({ ...plain, type: 'store' }, hall)).toBe(true)
  })

  it('computeDoors は付属収納に折れ戸を1枚だけ付け、矩形は共有辺に沿って個室側へ出ない', () => {
    const doors = computeDoors([bed, cl, hall])
    const clDoors = doors.filter((d) => d.a === cl || d.b === cl)
    expect(clDoors).toHaveLength(1)
    const d = clDoors[0]
    expect(d?.kind).toBe('fold')
    expect(d?.swing.rect.x).toBeGreaterThanOrEqual(cl.x)
  })

  // 収納が持ち主の東・西・南・北にあるとき、折れ戸の矩形は共有辺に接する薄い帯（収納側）になる
  const own = (t: Room, owner: Room): Room => ({ ...t, of: { dx: owner.x - t.x, dy: owner.y - t.y } })
  const mkOwned = (x: number, y: number, w: number, h: number): Room => own({ ...cl, x, y, w, h }, { ...bed, x: 10, y: 10 })
  const owner: Room = { ...bed, x: 10, y: 10 }
  const cases: [string, Room, (r: { x: number; y: number; w: number; h: number }) => void][] = [
    ['東', mkOwned(16, 10, 2, 6), (r) => { expect(r.x).toBeCloseTo(16); expect(r.w).toBeCloseTo(0.3) }],
    ['西', mkOwned(8, 10, 2, 6), (r) => { expect(r.x).toBeCloseTo(10 - 0.3); expect(r.w).toBeCloseTo(0.3) }],
    ['南', mkOwned(10, 16, 6, 2), (r) => { expect(r.y).toBeCloseTo(16); expect(r.h).toBeCloseTo(0.3) }],
    ['北', mkOwned(10, 8, 6, 2), (r) => { expect(r.y).toBeCloseTo(10 - 0.3); expect(r.h).toBeCloseTo(0.3) }],
  ]
  for (const [name, closet, check] of cases) {
    it(`${name}側の収納: 折れ戸の矩形が共有辺に沿い、収納の内側に収まる`, () => {
      const d = computeDoors([owner, closet]).find((x) => x.kind === 'fold')
      if (!d) throw new Error('折れ戸がない')
      const r = d.swing.rect
      check(r)
      expect(r.x).toBeGreaterThanOrEqual(closet.x - 1e-9)
      expect(r.y).toBeGreaterThanOrEqual(closet.y - 1e-9)
      expect(r.x + r.w).toBeLessThanOrEqual(closet.x + closet.w + 1e-9)
      expect(r.y + r.h).toBeLessThanOrEqual(closet.y + closet.h + 1e-9)
    })
  }
})

describe('キッチンと LDK の間（開口）', () => {
  const kit: Room = { type: 'kitchen', name: 'キッチン', x: 0, y: 0, w: 4, h: 4, area: 16, target: 16, minArea: 8 }
  const ldk: Room = { type: 'ldk', name: 'LDK', x: 4, y: 0, w: 8, h: 4, area: 32, target: 32, minArea: 16 }
  const pantry: Room = { type: 'pantry', name: 'パントリー', x: 0, y: 4, w: 4, h: 2, area: 8, target: 8, minArea: 4 }
  const hall: Room = { type: 'hall', name: 'ホール', x: 4, y: 4, w: 4, h: 2, area: 8, target: 0, minArea: 0 }

  it('キッチン-LDK は扉でなく開口（弧なし）になる（両順序）', () => {
    for (const rooms of [[kit, ldk], [ldk, kit]]) {
      const d = computeDoors(rooms)
      expect(d).toHaveLength(1)
      expect(d[0]?.kind).toBe('open')
      expect(d[0]?.swing.r).toBe(0)
    }
  })

  it('開口の前の通路は、部屋の並び順に依らず LDK 側に取る', () => {
    for (const rooms of [[kit, ldk], [ldk, kit]]) {
      const [d] = computeDoors(rooms)
      expect(d && openingPassage(d)).toEqual({ x: 4, y: 1, w: 2, h: 2 })
    }
  })

  it('他のペア（キッチン-パントリー、ホール-キッチン）は開口にならない', () => {
    const doors = computeDoors([kit, ldk, pantry, hall])
    const kindOf = (a: Room, b: Room) => doors.find((d) => (d.a === a && d.b === b) || (d.a === b && d.b === a))?.kind
    expect(kindOf(kit, pantry)).not.toBe('open')
    expect(kindOf(hall, kit)).not.toBe('open')
    expect(kindOf(kit, ldk)).toBe('open')
  })
})

describe('扉の種別: 玄関まわりの開口（R-DOOR-19）と引き戸（R-DOOR-20）', () => {
  const left = (type: RoomType, name: string = type): Room => ({ ...room(type, 0), name })
  const right = (type: RoomType, name: string = type): Room => ({ ...room(type, 4), name })
  /** 両順序の kind（省略は 'swing'） */
  const kinds = (a: Room, b: Room) => [[a, b], [b, a]].map((rs) => {
    const ds = computeDoors(rs)
    expect(ds, `${a.name}-${b.name}`).toHaveLength(1)
    return ds[0]?.kind ?? 'swing'
  })

  it('玄関・土間（結合セル含む）とホール（帯のホール・玄関ホール）の間は開口', () => {
    for (const [t, name] of [['entry', '玄関'], ['doma', '土間'], ['doma', '玄関・土間']] as const) {
      for (const hall of ['ホール', '玄関ホール']) {
        expect(kinds(left(t, name), right('hall', hall)), `${name}-${hall}`).toEqual(['open', 'open'])
      }
    }
  })

  it('和室に接する扉は引き戸', () => {
    for (const t of ['hall', 'entry', 'doma', 'ldk', 'wash'] as RoomType[]) {
      expect(kinds(left('washitsu'), right(t)), `washitsu-${t}`).toEqual(['slide', 'slide'])
    }
  })

  it('キッチンとホール（玄関ホールを含む）・洗面の間は引き戸', () => {
    expect(kinds(left('kitchen'), right('hall', 'ホール'))).toEqual(['slide', 'slide'])
    expect(kinds(left('kitchen'), right('hall', '玄関ホール'))).toEqual(['slide', 'slide'])
    expect(kinds(left('kitchen'), right('wash'))).toEqual(['slide', 'slide'])
  })

  it('他の組は開き戸のまま', () => {
    for (const [a, b] of [['kitchen', 'pantry'], ['pantry', 'entry'], ['hall', 'bed'], ['hall', 'wash'], ['entry', 'ldk']] as const) {
      expect(kinds(left(a), right(b)), `${a}-${b}`).toEqual(['swing', 'swing'])
    }
  })

  it('引き戸の矩形は、開き戸と同じ側の部屋の中の、共有辺に沿う薄い帯', () => {
    for (const [a, b] of [[left('washitsu'), right('hall')], [left('hall'), right('washitsu')]] as const) {
      const [d] = computeDoors([a, b])
      if (!d) throw new Error('扉がない')
      const into = d.swing.opens === 'a' ? d.a : d.b
      expect(into.type).toBe('washitsu')
      expect(d.swing.rect.w).toBeCloseTo(0.3)
      expect(d.swing.rect.x).toBeCloseTo(into.x === 0 ? 4 - 0.3 : 4)
    }
  })
})

describe('階段の開口（R-DOOR-04・R-DOOR-13・R-DOOR-14）', () => {
  const R = (type: RoomType, x: number, y: number, w: number, h: number): Room => ({ type, name: type, x, y, w, h, area: w * h, target: w * h, minArea: 8 })
  /** 16×14 の2階: 北帯6（主寝室・トイレ・階段）、ホール帯2、南帯6（LDK・キッチン） */
  const floor16 = (): Room[] => [
    R('master', 0, 0, 8, 6), R('wc', 8, 0, 4, 6), R('stair', 12, 0, 4, 6),
    R('hall', 0, 6, 16, 2),
    R('ldk', 0, 8, 12, 6), R('kitchen', 12, 8, 4, 6),
  ]

  it('階段の相手がホール・玄関・土間・LDK のときだけ doorOK（両順序）。それ以外は不可', () => {
    const stair = R('stair', 0, 0, 4, 5)
    for (const t of ['hall', 'entry', 'doma', 'ldk'] as RoomType[]) {
      expect(doorOK(stair, R(t, 4, 0, 4, 5)), t).toBe(true)
      expect(doorOK(R(t, 4, 0, 4, 5), stair), t).toBe(true)
    }
    for (const t of ['master', 'bed', 'study', 'washitsu', 'wash', 'wc', 'bath', 'laundry', 'store', 'wic', 'pantry', 'kitchen', 'void'] as RoomType[]) {
      expect(doorOK(stair, R(t, 4, 0, 4, 5)), t).toBe(false)
      expect(doorOK(R(t, 4, 0, 4, 5), stair), t).toBe(false)
    }
  })
  it('computeDoors: 階段に付くのは kind open だけ。弧も葉もなく、通行点は共有区間の中点', () => {
    const st = computeDoors(floor16()).filter((d) => d.a.type === 'stair' || d.b.type === 'stair')
    expect(st).toHaveLength(1) // ホールだけ（トイレとは壁）
    const d = st[0]
    expect(d?.kind).toBe('open')
    expect(d?.swing.rect).toEqual({ x: 14, y: 6, w: 0, h: 0 })
    expect(d?.swing.center).toEqual({ x: 14, y: 6 })
    expect(d?.swing.r).toBe(0)
  })
  it('開口の前の通路（2×2）は階段と反対側の部屋の中に取る。開き戸には無い', () => {
    const doors = computeDoors(floor16())
    const open = doors.find((d) => d.kind === 'open')
    expect(open && openingPassage(open)).toEqual({ x: 13, y: 6, w: 2, h: 2 })
    const swing = doors.find((d) => d.kind === undefined)
    expect(swing).toBeDefined()
    expect(swing && openingPassage(swing)).toBeNull()
  })
  it('階段の隣に個室・収納・水回りがあっても扉は付かない', () => {
    const rooms = [R('stair', 0, 0, 4, 5), R('bed', 4, 0, 6, 5), R('wash', 10, 0, 4, 5), R('hall', 0, 5, 14, 2)]
    const adj = computeDoors(rooms).filter((d) => d.a.type === 'stair' || d.b.type === 'stair')
    expect(adj.map((d) => (d.a.type === 'stair' ? d.b.type : d.a.type))).toEqual(['hall'])
  })
})
