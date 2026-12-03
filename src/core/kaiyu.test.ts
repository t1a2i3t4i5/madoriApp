import { describe, expect, it } from 'vitest'
import { buildPlan } from './archetypes'
import { candidatePool, generatePlans } from './generate'
import { hasHouseworkLoop } from './loop'
import { diagnoseEmpty } from './program'
import { planFromKey, planKey, parsePlanKey } from './enumerate'
import { footprintList } from './slicing'
import { CONDITIONS, defined } from './testing'
import type { PlanConfig } from './types'

const kaiyu = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'kaiyu'] })
const both = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'livingStair', 'kaiyu'] })

/** 人気6の先頭条件（30坪/2階/個室3。CONDITIONS[0]） */
const POPULAR: PlanConfig = defined(CONDITIONS[0]).cfg

describe('回遊動線の変種（planKey の -e）', () => {
  it('parsePlanKey が -e を端寄せとして読む', () => {
    const k = parsePlanKey('1-16x14-E01000-e')
    expect(k?.variant?.endAlign).toBe(true)
    expect(parsePlanKey('1-16x14-E01000')?.variant?.endAlign).toBeUndefined()
  })
  it('端寄せの案は -e の key で組み直せ、回遊を選ばない条件では組まない（平屋の人気条件）', () => {
    const flat = defined(CONDITIONS[1]).cfg
    const pool = candidatePool(kaiyu(flat))
    const key = pool.map(planKey).find((k) => k.endsWith('-e'))
    expect(key).toBeDefined()
    const rebuilt = planFromKey(kaiyu(flat), key)
    expect(rebuilt).not.toBeNull()
    expect(planKey(rebuilt!)).toBe(key)
    expect(planFromKey(flat, key)).toBeNull()
  }, 120_000)
  it('端寄せとリビング階段は組み合わせない（両方選んだ案に endAlign は付かない）', () => {
    const plans = generatePlans(both(POPULAR), 1)
    expect(plans.length).toBe(3)
    for (const p of plans) {
      expect(p.kaiyu).toBe(true)
      expect(p.livingStair).toBe(true)
      expect(p.variant?.endAlign).toBeUndefined()
      expect(planKey(p).endsWith('-e')).toBe(false)
    }
    // buildPlan でも端寄せの変種は組まない
    const fp = footprintList((POPULAR.area * 16) / 2, 10)[0]
    expect(fp).toBeDefined()
    expect(buildPlan(both(POPULAR), 0, fp!, { stairEnd: 'E', rev: [false, false, false, false], bedShift: 0, endAlign: true })).toBeNull()
  }, 120_000)
})

describe('回遊動線を選んだ案（R-FLOW-09）', () => {
  const cfgs: PlanConfig[] = [
    kaiyu(POPULAR),
    kaiyu(defined(CONDITIONS[1]).cfg),
    both(POPULAR),
  ]
  it.each(cfgs)('提示案はすべて家事回遊があり、kaiyu の印が付く: %o', (cfg) => {
    const plans = generatePlans(cfg, 1)
    expect(plans.length).toBe(3)
    for (const p of plans) {
      expect(p.kaiyu).toBe(true)
      expect(hasHouseworkLoop(p)).toBe(true)
    }
  }, 120_000)
  it('回遊を選ばない案には kaiyu の印も -e も付かない', () => {
    const plans = generatePlans(POPULAR, 1)
    expect(plans.length).toBe(3)
    for (const p of plans) {
      expect(p.kaiyu).toBeUndefined()
      expect(planKey(p).endsWith('-e')).toBe(false)
    }
  }, 120_000)
  it('0案のとき診断の代替に「回遊動線を外す」が出る（平屋 26坪/個室2/和室＋ランドリー＋パントリー＋WIC）', () => {
    const cfg = kaiyu({ area: 26, floors: 1, rooms: 2, parking: 1, garden: 1, feats: ['washitsu', 'laundry', 'pantry', 'wic'] })
    expect(generatePlans(cfg, 1)).toHaveLength(0)
    const d = diagnoseEmpty(cfg)
    expect(d.alts.map((a) => a.label)).toContain('回遊動線を外す')
    const alt = d.alts.find((a) => a.label === '回遊動線を外す')
    expect(alt).toBeDefined()
    expect(generatePlans({ ...cfg, ...alt!.patch }, 1)).toHaveLength(3)
  }, 180_000)
})
