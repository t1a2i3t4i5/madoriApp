import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { planKey } from './enumerate'
import { gridFullSample, gridPartSample, popularSample } from './fixtureSamples'
import { GEN_VERSION, candidatePool, generatePlans } from './generate'
import { ENTRY_HALL, NAME_ENTRY_DOMA } from './rooms'
import { independentViolations, ownerViolations, quantile } from './testing'
import type { PlanConfig, Room, ScoredPlan } from './types'

/** 玄関の形（GEN_VERSION 14。R-SPACE-50〜54） */

const ratio = (r: Room) => Math.max(r.w, r.h) / Math.min(r.w, r.h)
const ground = (p: ScoredPlan) => p.floors[0]?.rooms ?? []
const entrances = (p: ScoredPlan) => ground(p).filter((r) => r.type === 'entry' || r.type === 'doma')

const SAMPLES = [
  // over: 奥行を切れずに残る室の上限（別々のセルの 4×5 でない玄関・土間と、縦横比が 2 を超える結合セルのそれぞれ。平屋の土間 4×11・結合セル 4×10）
  { name: '人気6', plans: () => popularSample().plans, over: 0 },
  { name: 'グリッド総二階・平屋', plans: () => gridFullSample().plans, over: 1 },
  { name: 'グリッド部分二階', plans: () => gridPartSample().plans, over: 0 },
]

describe('玄関の形（R-SPACE-50〜52）', () => {
  for (const s of SAMPLES) {
    it(`${s.name}: 別々のセルの玄関・土間は 4×5、結合セルは 2.0 以下。こだわりなしではフォールバックしない`, () => {
      const plans = s.plans()
      expect(plans.length).toBeGreaterThan(100)
      expect(plans.filter((p) => p.variant?.oldEntry).map(planKey)).toEqual([])
      const rooms = plans.flatMap(entrances)
      const single = rooms.filter((r) => r.name !== NAME_ENTRY_DOMA)
      expect(single.every((r) => r.w === 4)).toBe(true)
      expect(single.filter((r) => r.h !== 5).length).toBeLessThanOrEqual(s.over)
      expect(single.filter((r) => r.type === 'entry' && r.h !== 5)).toEqual([])
      const merged = rooms.filter((r) => r.name === NAME_ENTRY_DOMA)
      expect(merged.every((r) => r.w >= 4)).toBe(true)
      expect(merged.filter((r) => ratio(r) > 2).length).toBeLessThanOrEqual(s.over)
      const main = plans.map((p) => ground(p).find((r) => r.type === 'entry') ?? ground(p).find((r) => r.type === 'doma'))
      expect(quantile(main.map((r) => (r ? ratio(r) : Infinity)), 0.5)).toBe(1.25)
    })

    it(`${s.name}: 玄関収納は幅2で持ち主が玄関・土間。付属の持ち主と WIC の独立検証を満たす`, () => {
      let stores = 0
      for (const p of s.plans()) {
        const rs = ground(p)
        expect(ownerViolations(p), planKey(p)).toEqual([])
        expect(independentViolations(p), planKey(p)).toEqual([])
        for (const hall of rs.filter((r) => r.name === ENTRY_HALL)) {
          const beside = rs.find((r) => r.type === 'store' && r.y === hall.y && r.h === hall.h && (r.x + r.w === hall.x || hall.x + hall.w === r.x) && r.of)
          const owner = beside?.of && rs.find((q) => q.x === beside.x + (beside.of?.dx ?? 0) && q.y === beside.y + (beside.of?.dy ?? 0))
          if (beside && (owner?.type === 'entry' || owner?.type === 'doma')) {
            stores++
            expect(beside.w, planKey(p)).toBe(2)
          }
        }
      }
      expect(stores).toBeGreaterThan(20)
    })
  }
})

/** こだわりのグリッドの fixture で、以前の玄関の規則（-o）で3案がそろう条件 */
function fallbackThree(name: string): string[] {
  const json = JSON.parse(readFileSync(new URL(`./__fixtures__/gen-v${GEN_VERSION}${name}.json`, import.meta.url), 'utf8')) as { genVersion: number; grid: Record<string, string[]> }
  expect(json.genVersion).toBe(GEN_VERSION)
  return Object.entries(json.grid)
    .filter(([, keys]) => keys.length === 3 && keys.every((k) => k.endsWith('-o')))
    .map(([id]) => {
      const c = JSON.parse(id) as PlanConfig
      return `${c.area}/${c.floors}F/${c.rooms}/${c.feats.join('+')}${c.story === 'partial' ? '/部分' : ''}`
    })
}

describe('条件単位のフォールバック（R-SPACE-53）', () => {
  it('こだわりなしのグリッドには、以前の玄関の規則で3案がそろう条件がない', () => {
    expect(fallbackThree('')).toEqual([])
    expect(fallbackThree('-partial')).toEqual([])
  })

  it('フォールバックで3案がそろう条件の一覧（リビング階段 1・回遊動線 4・シューズクローク 5・シューズクローク＋回遊動線 6）', () => {
    expect(fallbackThree('-living')).toEqual(['32/2F/3/void+livingStair/部分'])
    expect(fallbackThree('-kaiyu')).toEqual([
      '26/1F/4/kaiyu',
      '36/1F/4/washitsu+laundry+pantry+wic+kaiyu',
      '36/1F/5/kaiyu',
      '40/1F/5/kaiyu',
    ])
    expect(fallbackThree('-shoes')).toEqual([
      '23/1F/3/shoeCloak',
      '28/2F/2/void+shoeCloak/部分',
      '28/2F/3/shoeCloak/部分',
      '28/2F/3/doma+shoeCloak/部分',
      '32/2F/3/void+shoeCloak/部分',
      '23/1F/3/shoeCloak+kaiyu',
      '40/1F/4/washitsu+laundry+pantry+wic+shoeCloak+kaiyu',
      '28/2F/2/void+shoeCloak+kaiyu/部分',
      '28/2F/3/shoeCloak+kaiyu/部分',
      '28/2F/3/doma+shoeCloak+kaiyu/部分',
      '32/2F/3/void+shoeCloak+kaiyu/部分',
    ])
  })

  it('シューズクローク＋リビング階段（グリッドの fixture にない組）は、部分二階の4条件がフォールバックで3案になる', () => {
    const base = { floors: 2 as const, parking: 1, garden: 1, story: 'partial' as const }
    const cfgs: PlanConfig[] = ([[28, 2, ['void']], [28, 3, []], [28, 3, ['doma']], [32, 3, ['void']]] as const).map(
      ([area, rooms, feats]) => ({ ...base, area, rooms, feats: [...feats, 'shoeCloak', 'livingStair'] }),
    )
    for (const cfg of cfgs) {
      const plans = generatePlans(cfg, 1)
      expect(plans, JSON.stringify(cfg)).toHaveLength(3)
      expect(candidatePool(cfg).every((p) => p.variant?.oldEntry), JSON.stringify(cfg)).toBe(true)
    }
  })
})
