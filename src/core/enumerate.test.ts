import { describe, expect, it } from 'vitest'
import { generateRandom } from './random'
import { isPlanKey, parsePlanKey, planFromKey, planKey } from './enumerate'
import { CANONICAL } from './types'
import { CONDITIONS, asOldPlan, defined } from './testing'

/**
 * 旧エンジン（GEN_VERSION 15 以前）の key の形式。旧版のお気に入り（保存済みの旧案）の検証（favorites.ts の isPlanKey・planKey）のために形式の読み書きは残している。
 * 旧 key から案は復元しない（planFromKey は null）。新エンジンの key（r-）の往復は random/key.test.ts が見る
 */
describe('planKey の -h（GEN_VERSION 6: 2階建ての北帯の高さ）', () => {
  it('key は変種の後ろに -h5 / -h6 を持ち（-p・-k の前）、parsePlanKey で往復する', () => {
    for (const { cfg } of CONDITIONS.slice(0, 3)) {
      for (const p of generateRandom(cfg, 1).plans) {
        const old = asOldPlan(p)
        const k = planKey(old)
        expect(/^[0-2]-\d+x\d+-[EW][01]{4}[m012](-h[56])?(-k)?$/.test(k), k).toBe(true)
        expect(defined(parsePlanKey(k)).variant?.hN, k).toBe(5)
      }
    }
    expect(planKey({ arch: 1, W: 16, H: 14, variant: { stairEnd: 'E', rev: [false, true, false, false], bedShift: 0, hN: 5 } })).toBe('1-16x14-E01000-h5')
    expect(planKey({ arch: 1, W: 18, H: 14, variant: { stairEnd: 'E', rev: [false, true, false, false], bedShift: 0, hN: 6, closet: 'hard' }, floors: [{}, { fp: { x: 0, y: 0, W: 12, H: 14 } }] })).toBe('1-18x14-E01000-h6-p12x14-k')
    expect(parsePlanKey('1-18x14-E01000-h6-p12x14-k')).toMatchObject({ W: 18, fp2: { W2: 12, H2: 14 }, variant: { hN: 6, closet: 'hard' } })
    expect(isPlanKey('1-16x14-E01000-h7')).toBe(false)
  })
})

describe('planKey', () => {
  it('形式の検査（v1 形式とバリアント付き）', () => {
    expect(parsePlanKey('2-18x14')).toEqual({ arch: 2, W: 18, H: 14 })
    expect(parsePlanKey('1-16x14-E01000')).toEqual({
      arch: 1, W: 16, H: 14, variant: { stairEnd: 'E', rev: [false, true, false, false], bedShift: 0 },
    })
    expect(parsePlanKey('0-16x14-W1011m')?.variant).toEqual({ stairEnd: 'W', rev: [true, false, true, true], bedShift: -1 })
    for (const bad of ['3-1x1', '1-0x5', '1-5x0', '', 'a', null, 12, '1-123x4', ' 1-5x5', '1-16x14-X01000', '1-16x14-E0100', '1-16x14-E01003', '1-16x14-E01000x']) {
      expect(isPlanKey(bad), String(bad)).toBe(false)
    }
  })
  it('planKey は variant なしなら従来形式、ありなら接尾辞つき', () => {
    expect(planKey({ arch: 1, W: 16, H: 14 })).toBe('1-16x14')
    expect(planKey({ arch: 1, W: 16, H: 14, variant: CANONICAL })).toBe('1-16x14-E00000')
  })
  it('旧 key は planFromKey で復元しない（null）。平屋の arch 2・不正な key・別の条件の r- key も null', () => {
    const one = defined(CONDITIONS.find((c) => c.cfg.floors === 1)).cfg
    const two = defined(CONDITIONS[0]).cfg
    expect(planFromKey(one, '2-16x16-E00000')).toBeNull()
    expect(planFromKey(one, 'zzz')).toBeNull()
    expect(planFromKey(two, '0-20x12-E00000-h5')).toBeNull()
    expect(planFromKey(two, '2-18x14')).toBeNull()
  })
})
