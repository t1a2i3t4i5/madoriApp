import { describe, expect, it } from 'vitest'
import { hallCoversMouth, stairGeom, stairMouthCovered } from './stair'
import type { Plan, Room, RoomType } from './types'

const R = (type: RoomType, x: number, y: number, w: number, h: number): Room => ({ type, name: type, x, y, w, h, area: w * h, target: w * h, minArea: 8 })

describe('階段の折り返しの形（stairGeom）', () => {
  const plan = (h: number, x = 12, f2h = h): Pick<Plan, 'W' | 'floors'> => ({
    W: 16,
    floors: [
      { label: '1F', rooms: [R('stair', x, 0, 4, h), R('hall', 0, h, 16, 2)] },
      { label: '2F', rooms: [R('stair', x, 0, 4, f2h), R('hall', 0, f2h, 16, 2)] },
    ],
  })
  it('4×5 は踊り場 4×2 と踏み段 2×3 が2列で、ぴったり埋まる。4×6 は口の側に 4×1 の溜まりが付く', () => {
    const g5 = stairGeom(plan(5), 0)
    const g6 = stairGeom(plan(6), 1)
    expect(g5?.landing).toEqual({ x: 12, y: 0, w: 4, h: 2 })
    expect(g5?.apron).toBeNull()
    expect(g6?.apron).toEqual({ x: 12, y: 5, w: 4, h: 1 })
    for (const [g, h] of [[g5, 5], [g6, 6]] as const) {
      expect(g).not.toBeNull()
      if (!g) continue
      const area = g.landing.w * g.landing.h + g.flights.reduce((s, f) => s + f.w * f.h, 0) + (g.apron ? g.apron.w * g.apron.h : 0)
      expect(area).toBe(4 * h)
      expect(g.kind).toBe('U')
      expect(g.mouth).toBe('S')
    }
  })
  it('上りの列は建物の中央に近い側（東端の階段は西列、西端の階段は東列）', () => {
    expect(stairGeom(plan(5, 12), 0)?.upCol).toBe('W')
    expect(stairGeom(plan(5, 0), 0)?.upCol).toBe('E')
    expect(stairGeom(plan(5, 12), 0)?.flights[0]?.x).toBe(12)
    expect(stairGeom(plan(5, 0), 0)?.flights[0]?.x).toBe(2)
  })
  it('成立しない矩形（4×4・上下の食い違い・平屋・口が覆われない）は null', () => {
    expect(stairGeom(plan(4), 0)).toBeNull()
    expect(stairGeom(plan(5, 12, 6), 0)).toBeNull()
    expect(stairGeom({ W: 16, floors: plan(5).floors.slice(0, 1) }, 0)).toBeNull()
    const blocked = plan(5)
    blocked.floors[0]?.rooms.splice(1, 1, R('hall', 0, 5, 6, 2)) // ホールが口の辺に届かない
    expect(stairGeom(blocked, 0)).toBeNull()
  })
})

describe('階段の口の辺の全幅', () => {
  it('stairMouthCovered: ホール・玄関・土間・LDK の和が全幅を覆えば真。個室や隙間は覆わない', () => {
    const stair = R('stair', 12, 0, 4, 5)
    expect(stairMouthCovered([stair, R('hall', 0, 5, 16, 2)])).toBe(true)
    expect(stairMouthCovered([stair, R('hall', 0, 5, 14, 2), R('entry', 14, 5, 2, 4)])).toBe(true)
    expect(stairMouthCovered([stair, R('hall', 0, 5, 14, 2), R('bed', 14, 5, 2, 4)])).toBe(false)
    expect(stairMouthCovered([stair, R('hall', 0, 5, 13, 2)])).toBe(false) // 共有 1 セルでは開口にならない
    expect(stairMouthCovered([R('hall', 0, 5, 14, 2)])).toBe(true) // 階段がなければ真
  })
  it('hallCoversMouth は玄関に覆われていてもホールが覆わなければ偽（厳しい版）', () => {
    const stair = R('stair', 12, 0, 4, 5)
    expect(hallCoversMouth([stair, R('hall', 0, 5, 14, 2), R('entry', 14, 5, 2, 4)])).toBe(false)
    expect(hallCoversMouth([stair, R('hall', 4, 5, 12, 2)])).toBe(true)
  })
})
