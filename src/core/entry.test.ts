import { describe, expect, it } from 'vitest'
import { gridFullSample, gridPartSample, popularSample } from './fixtureSamples'
import { candidatePool, generatePlansLegacy } from './generate'
import { entryShapeOk } from './random/check'
import { ownerViolations } from './testing'
import type { PlanConfig, Room, ScoredPlan } from './types'

/**
 * 玄関の形。GEN_VERSION 16 から本番は新エンジン（R-SPACE-59: 玄関・土間は幅 4 以上・奥行 5 以下・縦横比 1.5 以下）。
 * 旧エンジンの玄関の形（GEN_VERSION 14。R-SPACE-50〜53。別々のセル 4×5・結合セル・フォールバック）のテストは、標本の fixture が新エンジンになったので、
 * 旧エンジンを直接生成する最後のテスト（フォールバックの条件。PR7 で消える）だけを残した
 */

const ground = (p: ScoredPlan) => p.floors[0]?.rooms ?? []
const entrances = (p: ScoredPlan) => ground(p).filter((r: Room) => r.type === 'entry' || r.type === 'doma')

const SAMPLES = [
  { name: '人気6', plans: () => popularSample().plans },
  { name: 'グリッド総二階・平屋', plans: () => gridFullSample().plans },
  { name: 'グリッド部分二階', plans: () => gridPartSample().plans },
]

describe('玄関の形（R-SPACE-59。新エンジン）', () => {
  for (const s of SAMPLES) {
    it(`${s.name}: 玄関・土間はすべて形の規則（幅4以上・奥行5以下・縦横比1.5以下）を満たし、南辺に接する`, () => {
      const plans = s.plans()
      expect(plans.length).toBeGreaterThan(100)
      for (const p of plans) {
        const es = entrances(p)
        expect(es.length, keyLabel(p)).toBeGreaterThan(0)
        for (const r of es) expect(entryShapeOk(r), `${keyLabel(p)} ${r.name} ${r.w}x${r.h}`).toBe(true)
        expect(es.some((r) => r.y + r.h === p.H), keyLabel(p)).toBe(true)
      }
    })

    it(`${s.name}: 付属収納（玄関収納を含む）の持ち主の独立検証を満たす`, () => {
      for (const p of s.plans()) expect(ownerViolations(p), keyLabel(p)).toEqual([])
    })
  }
})

const keyLabel = (p: ScoredPlan) => `seed${p.trial?.seed}-t${p.trial?.t}`
describe('条件単位のフォールバック（R-SPACE-53。旧エンジン。PR7 で削除）', () => {
  it('シューズクローク＋リビング階段（グリッドの fixture にない組）は、部分二階の4条件がフォールバックで3案になる', () => {
    const base = { floors: 2 as const, parking: 1, garden: 1, story: 'partial' as const }
    const cfgs: PlanConfig[] = ([[28, 2, ['void']], [28, 3, []], [28, 3, ['doma']], [32, 3, ['void']]] as const).map(
      ([area, rooms, feats]) => ({ ...base, area, rooms, feats: [...feats, 'shoeCloak', 'livingStair'] }),
    )
    for (const cfg of cfgs) {
      const plans = generatePlansLegacy(cfg, 1)
      expect(plans, JSON.stringify(cfg)).toHaveLength(3)
      expect(candidatePool(cfg).every((p) => p.variant?.oldEntry), JSON.stringify(cfg)).toBe(true)
    }
  })
})
