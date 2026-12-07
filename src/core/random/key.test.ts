import { describe, expect, it } from 'vitest'
import type { PlanConfig } from '../types'
import { CONDITIONS, PARTIAL_CONDITIONS, asOldPlan, defined } from '../testing'
import { GALLERY_LIMIT, isPlanKey, keyOfPlan, planFromKey, planKey, randomGalleryPlans } from '../enumerate'
import { generateRandom } from './engine'
import { runTrial } from './trial'
import { isRandomKey, parseRandomKey, randomCfgToken, randomKey } from './key'

const base = { parking: 2, garden: 1 }
/** 平屋・総二階・部分二階・こだわりあり（リビング階段・回遊動線・SC を含む） */
const CASES: { name: string; cfg: PlanConfig }[] = [
  { ...defined(CONDITIONS[0]) }, // 総二階
  { ...defined(CONDITIONS[1]) }, // 平屋
  { ...defined(PARTIAL_CONDITIONS[0]) }, // 部分二階
  { name: '総二階/吹抜+土間+パントリー', cfg: { ...base, area: 33, floors: 2, rooms: 3, feats: ['void', 'doma', 'pantry'] } },
  { name: '総二階/リビング階段+SC+回遊', cfg: { ...base, area: 34, floors: 2, rooms: 3, feats: ['livingStair', 'shoeCloak', 'kaiyu'] } },
  { name: '平屋/回遊+SC', cfg: { ...base, area: 32, floors: 1, rooms: 3, feats: ['kaiyu', 'shoeCloak'] } },
]

describe('新 planKey（R-COMPAT-21）', () => {
  it('形式: r- で始まり、旧エンジンの key と区別される', () => {
    const k = randomKey({ ...base, area: 30, floors: 2, rooms: 3, feats: ['wic', 'kitchenFace'] }, 20261121, 57)
    expect(k).toBe('r-30.2.3.kitchenFace+wic-20261121-57')
    expect(parseRandomKey(k)).toEqual({ token: '30.2.3.kitchenFace+wic', seed: 20261121, t: 57 })
    expect(isPlanKey(k)).toBe(true)
    expect(isRandomKey('1-16x14-E01000')).toBe(false)
    expect(randomCfgToken({ ...base, area: 30, floors: 2, rooms: 3, feats: [], story: 'partial' })).toBe('30.2.3._.p')
    // 平屋では story を無視
    expect(randomCfgToken({ ...base, area: 30, floors: 1, rooms: 3, feats: [], story: 'partial' })).toBe('30.1.3._')
  })

  it('不正な形式は解析しない', () => {
    for (const s of ['r-', 'r-30.2.3.wic-1', 'r-30.2.3.wic-1-x', 'r-30.2.3.wic-1--2', 'r-30.2.3.wic-1.5-2', 'r-30.2.3.wic-99999999999999999-2', 'R-30.2.3.wic-1-2', 42, null]) {
      expect(parseRandomKey(s)).toBeNull()
    }
    // 負の seed は許す（isValidSeed は安全整数なら通る）
    expect(parseRandomKey('r-30.2.3.wic--5-2')).toMatchObject({ seed: -5, t: 2 })
  })

  for (const { name, cfg } of CASES) {
    it(`往復: key → 復元 → 元の案と完全一致（${name}）`, () => {
      let checked = 0
      for (const seed of [1, 2]) {
        const r = generateRandom(cfg, seed)
        expect(r.plans.length).toBeGreaterThan(0)
        for (const [i, p] of r.plans.entries()) {
          expect(p.trial).toEqual({ seed, t: r.trials[i] })
          const key = keyOfPlan(p, cfg)
          expect(key).toBe(randomKey(cfg, seed, r.trials[i] as number))
          expect(planFromKey(cfg, key)).toEqual(p)
          // こだわりの並び順が違う cfg でも同じ key
          expect(keyOfPlan(p, { ...cfg, feats: [...cfg.feats].reverse() })).toBe(key)
          checked++
        }
      }
      expect(checked).toBeGreaterThan(0)
    })
  }

  it('別条件の cfg では復元しない。棄却される試行の key も null', () => {
    const { cfg } = defined(CONDITIONS[0])
    const r = generateRandom(cfg, 1)
    const key = keyOfPlan(defined(r.plans[0]), cfg)
    expect(planFromKey({ ...cfg, rooms: cfg.rooms + 1 }, key)).toBeNull()
    expect(planFromKey({ ...cfg, floors: 1 }, key)).toBeNull()
    expect(planFromKey({ ...cfg, feats: [...cfg.feats, 'study'] }, key)).toBeNull()
    // 駐車・庭は試行に効かないので、違っていても復元できる
    expect(planFromKey({ ...cfg, parking: 0, garden: 0 }, key)).toEqual(r.plans[0])
    // 試行そのものが棄却される t（候補の重複除去で落ちた t ではない）
    let t = 0
    while (runTrial(cfg, 1, t).plan !== null && t < 1000) t++
    expect(runTrial(cfg, 1, t).plan).toBeNull()
    expect(planFromKey(cfg, randomKey(cfg, 1, t))).toBeNull()
  })

  it('部分二階の key を総二階の条件で開くと null（トークン不一致）', () => {
    const { cfg: partial } = defined(PARTIAL_CONDITIONS[0])
    const key = keyOfPlan(defined(generateRandom(partial, 1).plans[0]), partial)
    expect(planFromKey(partial, key)).not.toBeNull()
    expect(planFromKey({ ...partial, story: 'full' }, key)).toBeNull()
    expect(planFromKey({ ...partial, story: undefined }, key)).toBeNull()
  })

  it('旧エンジンの key は形式として読めるが、案は復元しない（旧版の URL は入口で捨てられ、旧お気に入りは保存済みの案を表示する）', () => {
    const { cfg } = defined(CONDITIONS[0])
    for (const p of generateRandom(cfg, 1).plans) {
      const old = asOldPlan(p)
      expect(old.trial).toBeUndefined()
      expect(keyOfPlan(old, cfg)).toBe(planKey(old))
      expect(isPlanKey(planKey(old))).toBe(true)
      expect(planFromKey(cfg, planKey(old))).toBeNull()
    }
    // 新エンジンの形式でないものは解釈しない
    expect(planFromKey(cfg, 'r-nonsense')).toBeNull()
  })
})

describe('新エンジンのギャラリー', () => {
  const { cfg } = defined(CONDITIONS[0])
  it('1回の生成の候補から上位 N 件（多様性優先）。各案は key で復元できる', () => {
    const g = randomGalleryPlans(cfg, 1, 8)
    const cand = generateRandom(cfg, 1).candidates
    expect(g).toHaveLength(Math.min(8, cand.length))
    expect(g.map((p) => p.score.total)).toEqual([...g.map((p) => p.score.total)].sort((a, b) => b - a))
    // 先頭は候補の最良案（galleryPlans と同じ最良案から始まる貪欲選択）
    const best = defined(cand[0]).plan
    expect(g.some((p) => p === best || p.sig === best.sig)).toBe(true)
    expect(new Set(g.map((p) => p.sig)).size).toBe(g.length)
    for (const p of g.slice(0, 3)) expect(planFromKey(cfg, keyOfPlan(p, cfg))).toEqual(p)
    // 決定的
    expect(randomGalleryPlans(cfg, 1, 8).map((p) => p.sig)).toEqual(g.map((p) => p.sig))
  })

  it('候補が上限以下なら全件。既定の上限は GALLERY_LIMIT', () => {
    const all = generateRandom(cfg, 1).candidates.length
    expect(randomGalleryPlans(cfg, 1, all + 5)).toHaveLength(all)
    expect(randomGalleryPlans(cfg, 1).length).toBeLessThanOrEqual(GALLERY_LIMIT)
  })
})
