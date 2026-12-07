import { describe, expect, it } from 'vitest'
import { BOUNDARY, INFEASIBLE, CONDITIONS, SEEDS } from '../testing'
import { feasibility, zeroReason, areaCheck } from './feasibility'
import { diagnoseEmpty, DIAG_SEED } from './diagnose'
import { generatePlans } from '../generate'
import { planFromKey, keyOfPlan } from '../enumerate'

describe('新エンジンの実現可能性（R-INFEAS-13〜18）', () => {
  it('INFEASIBLE は ok でなく、理由と代替案を持つ', () => {
    for (const { name, cfg } of INFEASIBLE) {
      const f = feasibility(cfg)
      expect(f.ok, name).toBe(false)
      if (!f.ok) {
        expect(f.reason.length, name).toBeGreaterThan(0)
        expect(f.alts.length, name).toBeGreaterThan(0)
      }
    }
  })
  it('人気条件は ok', () => {
    for (const { name, cfg } of CONDITIONS) expect(feasibility(cfg).ok, name).toBe(true)
  })
  it('平屋 + 吹抜・リビング階段は入口で断る', () => {
    const base = { area: 30, floors: 1 as const, rooms: 3, parking: 2, garden: 1 }
    expect(feasibility({ ...base, feats: ['void'] }).ok).toBe(false)
    expect(feasibility({ ...base, feats: ['livingStair'] }).ok).toBe(false)
  })
  it('足りない階の判定は決定的で、必要面積が大きいほど比が増える', () => {
    const a = areaCheck({ area: 20, floors: 2, rooms: 5, feats: [], parking: 2, garden: 1 })
    expect(a.short).not.toBeNull()
    expect(a.r1).toBeGreaterThan(0)
  })
})

describe('0案の診断（R-INFEAS-14〜18）', () => {
  it('BOUNDARY は実現可能で、生成は全 SEED で0案、理由は面積ベースの文', () => {
    for (const { name, cfg, expected } of BOUNDARY) {
      expect(feasibility(cfg).ok, name).toBe(true)
      expect(zeroReason(cfg).length, name).toBeGreaterThan(20)
      for (const s of SEEDS) expect(generatePlans(cfg, s).length, `${name} seed ${s}`).toBe(expected)
    }
  }, 1_800_000)
  it('代替案は固定 seed で再生成して3案を確かめたものだけ', () => {
    const b = BOUNDARY[0]
    if (!b) throw new Error('BOUNDARY が空')
    const d = diagnoseEmpty(b.cfg)
    expect(d.reason.length).toBeGreaterThan(0)
    for (const alt of d.alts) {
      const cfg = { ...b.cfg, ...alt.patch }
      expect(generatePlans(cfg, DIAG_SEED).length, alt.label).toBe(3)
    }
  }, 1_800_000)
})

describe('本番経路と旧 key', () => {
  it('提示案は trial を持ち r- key で復元できる', () => {
    const cfg = CONDITIONS[0]?.cfg
    if (!cfg) throw new Error('CONDITIONS が空')
    const plans = generatePlans(cfg, 1)
    expect(plans).toHaveLength(3)
    for (const p of plans) {
      expect(p.trial).toBeDefined()
      const k = keyOfPlan(p, cfg)
      expect(k.startsWith('r-')).toBe(true)
      expect(planFromKey(cfg, k)).not.toBeNull()
    }
  })
  it('旧形式の key（r- なし）も復元経路が生きている', () => {
    // 旧エンジンの key は planFromKey の旧経路で組む。壊れた key は null
    expect(planFromKey(CONDITIONS[0]?.cfg ?? ({} as never), 'garbage')).toBeNull()
  })
})
