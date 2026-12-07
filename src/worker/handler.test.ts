import { describe, expect, it } from 'vitest'
import { randomGalleryPlans } from '../core/enumerate'
import { handleRequest } from './handler'
import { generatePlans, generateWithStats } from '../core/generate'
import { diagnoseEmpty } from '../core/random/diagnose'
import type { PlanConfig } from '../core/types'

const cfg = { area: 30, floors: 2, rooms: 3, parking: 1, garden: 1, feats: [] } as PlanConfig
const zero = { area: 20, floors: 2, rooms: 5, parking: 1, garden: 1, feats: [] } as PlanConfig
const voidFlat = { area: 30, floors: 1, rooms: 3, parking: 1, garden: 1, feats: ['void'] } as PlanConfig

describe('handleRequest（Worker の中身）は同期の呼び出しと同じ結果を返す', () => {
  it('generate は新エンジンの提示案と有効候補数（poolCount）を返す', () => {
    const g = handleRequest({ id: 1, type: 'generate', cfg, seed: 3 })
    expect(g.id).toBe(1)
    expect(g).toEqual({ id: 1, result: { plans: generatePlans(cfg, 3), poolCount: generateWithStats(cfg, 3)?.candidates.length } })
    const plans = generatePlans(cfg, 3)
    expect(plans).toHaveLength(3)
    expect(plans.every((p) => p.trial?.seed === 3)).toBe(true)
  })
  it('実現可能でない条件（平屋 + 吹抜）は入口で0案・poolCount 0（新エンジン単体は吹抜を無視して案を返してしまう）', () => {
    expect(handleRequest({ id: 1, type: 'generate', cfg: voidFlat, seed: 1 })).toEqual({ id: 1, result: { plans: [], poolCount: 0 } })
  })
  it('diagnose（固定 seed。面積の理由と再生成で確かめた代替案）', () => {
    const d = handleRequest({ id: 2, type: 'diagnose', cfg: zero })
    expect(d).toEqual({ id: 2, result: diagnoseEmpty(zero) })
  }, 60_000)
  it('gallery は seed の生成の候補から選ぶ', () => {
    expect(handleRequest({ id: 3, type: 'gallery', cfg, seed: 3 })).toEqual({ id: 3, result: randomGalleryPlans(cfg, 3) })
  })
  it('構造化複製で壊れない（Worker の postMessage 越しでも案が同じ）', () => {
    const g = handleRequest({ id: 1, type: 'generate', cfg, seed: 3 })
    expect(structuredClone(g)).toStrictEqual(g)
  })
})
