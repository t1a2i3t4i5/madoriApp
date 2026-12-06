import { describe, expect, it } from 'vitest'
import { handleRequest } from './handler'
import { generatePlans } from '../core/generate'
import { diagnoseEmpty } from '../core/program'
import type { PlanConfig } from '../core/types'

const cfg = { area: 30, floors: 2, rooms: 3, parking: 1, garden: 1, feats: [] } as PlanConfig

describe('handleRequest（Worker の中身）は同期の呼び出しと同じ結果を返す', () => {
  it('generate / diagnose', () => {
    const g = handleRequest({ id: 1, type: 'generate', cfg, seed: 3 })
    expect(g.id).toBe(1)
    expect('result' in g && (g.result as { plans: { sig: string }[] }).plans.map((p) => p.sig)).toEqual(generatePlans(cfg, 3).map((p) => p.sig))
    expect(handleRequest({ id: 2, type: 'diagnose', cfg })).toEqual({ id: 2, result: diagnoseEmpty(cfg) })
  })
  it('構造化複製で壊れない（Worker の postMessage 越しでも案が同じ）', () => {
    const g = handleRequest({ id: 1, type: 'generate', cfg, seed: 3 })
    expect(structuredClone(g)).toEqual(g)
  })
})
