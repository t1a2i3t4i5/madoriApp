import { describe, expect, it } from 'vitest'
import { generatePlans } from './generate'
import { hasHouseworkLoop } from './loop'
import { diagnoseEmpty } from './random/diagnose'
import { CONDITIONS, defined } from './testing'
import type { PlanConfig } from './types'

const kaiyu = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'kaiyu'] })
const both = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats, 'livingStair', 'kaiyu'] })

/** 人気6の先頭条件（30坪/2階/個室3。CONDITIONS[0]） */
const POPULAR: PlanConfig = defined(CONDITIONS[0]).cfg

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
  it('両方選んだ案には livingStair の印も付く', () => {
    for (const p of generatePlans(both(POPULAR), 1)) {
      expect(p.kaiyu).toBe(true)
      expect(p.livingStair).toBe(true)
    }
  }, 120_000)
  it('回遊を選ばない案には kaiyu の印が付かない', () => {
    const plans = generatePlans(POPULAR, 1)
    expect(plans.length).toBe(3)
    for (const p of plans) expect(p.kaiyu).toBeUndefined()
  }, 120_000)
  it('3案に満たないとき診断の代替に「回遊動線を外す」が出る（部分二階 32坪/個室4/ランドリー＋パントリー＋WIC）', () => {
    const cfg = kaiyu({ area: 32, floors: 2, story: 'partial', rooms: 4, parking: 1, garden: 1, feats: ['laundry', 'pantry', 'wic'] })
    expect(generatePlans(cfg, 1).length).toBeLessThan(3)
    const d = diagnoseEmpty(cfg)
    const alt = d.alts.find((a) => a.label === '回遊動線を外す')
    expect(alt).toBeDefined()
    expect(generatePlans({ ...cfg, ...alt?.patch }, 1)).toHaveLength(3)
  }, 180_000)
})

describe('診断の代替案: こだわりを外す（R-INFEAS-12）', () => {
  const base: PlanConfig = { area: 32, floors: 2, story: 'partial', rooms: 4, parking: 1, garden: 1, feats: ['laundry', 'pantry', 'wic'] }
  it.each([
    ['livingStair', 'リビング階段を外す'],
    ['shoeCloak', 'シューズクロークを外す'],
  ] as const)('3案に満たないとき「%s」を外す代替が出て、外すと3案になる', (feat, label) => {
    const cfg: PlanConfig = { ...base, feats: [...base.feats, feat] }
    expect(generatePlans(cfg, 1).length).toBeLessThan(3)
    const alt = diagnoseEmpty(cfg).alts.find((a) => a.label === label)
    expect(alt).toBeDefined()
    expect(generatePlans({ ...cfg, ...alt?.patch }, 1)).toHaveLength(3)
  }, 180_000)
})
