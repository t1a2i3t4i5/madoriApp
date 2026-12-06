import { describe, expect, it } from 'vitest'
import { galleryPlans } from '../core/enumerate'
import { handleRequest } from './handler'
import { candidatePool, generatePlans } from '../core/generate'
import { diagnoseEmpty } from '../core/program'
import type { PlanConfig } from '../core/types'

const cfg = { area: 30, floors: 2, rooms: 3, parking: 1, garden: 1, feats: [] } as PlanConfig

describe('handleRequest（Worker の中身）は同期の呼び出しと同じ結果を返す', () => {
  it('generate / diagnose', () => {
    const g = handleRequest({ id: 1, type: 'generate', cfg, seed: 3 })
    expect(g.id).toBe(1)
    expect(g).toEqual({ id: 1, result: { plans: generatePlans(cfg, 3), poolCount: candidatePool(cfg).length } })
    expect(handleRequest({ id: 2, type: 'diagnose', cfg })).toEqual({ id: 2, result: diagnoseEmpty(cfg) })
  })
  it('gallery', () => {
    expect(handleRequest({ id: 3, type: 'gallery', cfg })).toEqual({ id: 3, result: galleryPlans(cfg) })
  })
  it('構造化複製で壊れない（Worker の postMessage 越しでも案が同じ）', () => {
    const g = handleRequest({ id: 1, type: 'generate', cfg, seed: 3 })
    expect(structuredClone(g)).toStrictEqual(g)
  })
})
