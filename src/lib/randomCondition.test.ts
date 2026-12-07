import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../core/rng'
import { generatePlans } from '../core/generate'
import { feasibility } from '../core/random/feasibility'
import { RANDOM_FEATURE_KEYS } from './features'
import { randomConfig } from './randomCondition'

describe('おまかせ条件', () => {
  it('常に実現可能で、範囲内・再現可能（3案が出ることは randomConfig が内部で確かめている）', () => {
    // 生成をやり直さず randomConfig だけを回す
    for (let seed = 1; seed <= 60; seed++) {
      const cfg = randomConfig(mulberry32(seed))
      expect(cfg, `seed=${seed}`).not.toBeNull()
      if (!cfg) continue
      expect(feasibility(cfg).ok).toBe(true)
      expect(cfg.feats).not.toContain('livingStair')
      expect(cfg.feats).not.toContain('kaiyu')
      expect(cfg.feats).not.toContain('shoeCloak')
      expect(cfg.area).toBeGreaterThanOrEqual(20)
      expect(cfg.area).toBeLessThanOrEqual(40)
      expect(cfg.rooms).toBeGreaterThanOrEqual(2)
      expect(cfg.rooms).toBeLessThanOrEqual(5)
      expect(randomConfig(mulberry32(seed))).toEqual(cfg)
    }
  }, 360_000)
  it('選ぶ候補にリビング階段・回遊動線・シューズクロークを含まない（noRandom）', () => {
    expect(RANDOM_FEATURE_KEYS).not.toContain('livingStair')
    expect(RANDOM_FEATURE_KEYS).not.toContain('kaiyu')
    expect(RANDOM_FEATURE_KEYS).not.toContain('shoeCloak')
    expect(RANDOM_FEATURE_KEYS).toEqual(['kitchenFace', 'doma', 'study', 'wic', 'pantry', 'void', 'washitsu', 'laundry'])
  })
  it('呼び出し側が指定した seed でも3案が出る（randomConfig の3案確認は指定 seed で行われるので、1件だけ生成して確かめる）', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const cfg = randomConfig(mulberry32(seed), 200, 777)
      expect(cfg, `seed=${seed}`).not.toBeNull()
      if (cfg && seed === 1) expect(generatePlans(cfg, 777)).toHaveLength(3)
    }
  }, 180_000)
  it('試行回数が尽きたら null（常に同じ作れない条件を引く rng で、実際に試行を使い切る）', () => {
    // rng が常に 0: 22坪/2階/個室2/こだわり全部 → 実現不可能。毎回棄却される
    const stuck = { area: 22, floors: 2 as const, rooms: 2, parking: 0, garden: 0, feats: ['kitchenFace', 'doma', 'study', 'wic', 'pantry', 'void', 'washitsu', 'laundry'] as const }
    expect(feasibility({ ...stuck, feats: [...stuck.feats] }).ok, '前提: この条件は作れない').toBe(false)
    let calls = 0
    const rng = () => { calls++; return 0 }
    expect(randomConfig(rng, 5)).toBeNull()
    // 1回の試行で引く乱数は、面積・階数・個室数・駐車場・庭の5回＋こだわり8回。noRandom のこだわりを足しても変わらない（同じ乱数列から同じ条件になる）
    expect(calls, '5回の試行がすべて使われた').toBe(5 * (5 + 8))
    // 試行回数を増やしても同様に尽きる（上限が効いている）
    const calls5 = calls
    calls = 0
    expect(randomConfig(rng, 10)).toBeNull()
    expect(calls).toBeGreaterThan(calls5)
  })
  it('条件が散らばる（毎回同じではない）', () => {
    const set = new Set(Array.from({ length: 10 }, (_, i) => JSON.stringify(randomConfig(mulberry32(i + 1)))))
    expect(set.size).toBeGreaterThan(6)
  }, 180_000)
})
