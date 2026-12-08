import { describe, expect, it } from 'vitest'
import { candidatesOf, generatePlans } from './generate'
import { diagnoseEmpty } from './random/diagnose'
import { feasibility } from './random/feasibility'
import { planTags } from './describe'
import { explainPlan } from './explain'
import { randomIndependentViolations } from './random/independent'
import { PARTIAL_CONDITIONS, SEEDS, defined } from './testing'
import type { Plan, PlanConfig } from './types'
import { floorRect, isPartial } from './types'

const POPULAR = PARTIAL_CONDITIONS.slice(0, 3)
const base = { parking: 1, garden: 1 }
const cfgOf = (area: number, rooms: number, feats: PlanConfig['feats'], story?: PlanConfig['story'], floors: 1 | 2 = 2): PlanConfig =>
  ({ ...base, area, floors, rooms, feats, ...(story ? { story } : {}) })

describe('部分二階の生成', () => {
  for (const { name, cfg } of PARTIAL_CONDITIONS) {
    it(`${name}: 実効 story は partial で、生成案が不変条件を満たす`, () => {
      expect(isPartial(cfg)).toBe(true)
      expect(feasibility(cfg).ok).toBe(true)
      let n = 0
      for (const seed of SEEDS) {
        for (const p of generatePlans(cfg, seed)) {
          n++
          // 新エンジンの独立検証（帯のホール規則を外し、ホール片・玄関の形・階段が板の端などを足した版）
          expect(randomIndependentViolations(p, cfg), `seed=${seed} ${`seed${p.trial?.seed}-t${p.trial?.t}`}`).toEqual([])
          // 2F ⊂ 1F、2Fだけに fp、板の内側は完全充填
          const [f1, f2] = p.floors
          expect(f1?.fp).toBeUndefined()
          const rc = defined(f2?.fp)
          expect(rc.x >= 0 && rc.y >= 0 && rc.x + rc.W <= p.W && rc.y + rc.H <= p.H).toBe(true)
          expect(floorRect(p, 1)).toEqual(rc)
          expect(defined(f2).rooms.reduce((s, r) => s + r.w * r.h, 0)).toBe(rc.W * rc.H)
          expect(defined(f1).rooms.reduce((s, r) => s + r.w * r.h, 0)).toBe(p.W * p.H)
          expect(p.totalArea).toBe(p.W * p.H + rc.W * rc.H)
          // 階段の両階一致
          const [s1, s2] = p.floors.map((f) => defined(f.rooms.find((r) => r.type === 'stair')))
          expect([s1?.x, s1?.y, s1?.w]).toEqual([s2?.x, s2?.y, s2?.w])
          // 吹抜 ⊂ LDK（x・y）
          const vd = f2?.rooms.find((r) => r.type === 'void')
          if (cfg.feats.includes('void')) {
            const ldk = defined(f1?.rooms.find((r) => r.type === 'ldk'))
            const v = defined(vd)
            expect(v.x >= ldk.x && v.x + v.w <= ldk.x + ldk.w && v.y >= ldk.y && v.y + v.h <= ldk.y + ldk.h).toBe(true)
          }
        }
      }
      expect(n).toBeGreaterThan(0)
    }, 300_000)
  }

  for (const { name, cfg } of POPULAR) {
    it(`${name}: 複数 seed とも3案、再現性あり`, () => {
      for (const seed of SEEDS) {
        const a = generatePlans(cfg, seed)
        expect(a, `seed=${seed}`).toHaveLength(3)
        expect(JSON.stringify(a)).toBe(JSON.stringify(generatePlans({ ...cfg, feats: [...cfg.feats] }, seed)))
      }
    }, 120_000)
  }

  it('総二階の cfg（story 省略・full）とは候補が混ざらず、平屋では story は無視される', () => {
    const cfg = cfgOf(32, 3, ['kitchenFace'])
    const full = candidatesOf(cfg, 1)
    const part = candidatesOf({ ...cfg, story: 'partial' }, 1)
    expect(part).not.toBe(full)
    expect(full.length).toBeGreaterThan(0)
    expect(part.length).toBeGreaterThan(0)
    expect(full.every((p) => !p.floors[1]?.fp)).toBe(true)
    expect(part.every((p) => !!p.floors[1]?.fp)).toBe(true)
    expect(JSON.stringify(candidatesOf({ ...cfg, story: 'full' }, 1))).toBe(JSON.stringify(full))
    const flat = cfgOf(30, 3, ['kitchenFace'], undefined, 1)
    expect(isPartial({ ...flat, story: 'partial' })).toBe(false)
    expect(JSON.stringify(generatePlans({ ...flat, story: 'partial' }, 1))).toBe(JSON.stringify(generatePlans(flat, 1)))
  })
})

describe('部分二階の feasibility / 診断', () => {
  // 部分二階の診断の固定値（26坪/個室3/吹抜）は golden-partial の diagnoses が持つ。診断の本体は random/diagnose.ts
  // v16 実測: 26坪/個室4 は feasibility が不可（2F の板が延床の 45% 以下に限られ、2階の部屋の最小面積の合計が乗らない。延床は約 27 坪以上必要）。
  // 28坪は可になるので、旧入力（28坪）ではこの検査は成り立たない
  it('2F の最低面積が 延床×0.45 に収まらなければ不可。代替の先頭は総二階（総二階なら可）', () => {
    const cfg = cfgOf(26, 4, [], 'partial')
    const f = feasibility(cfg)
    expect(f.ok).toBe(false)
    if (!f.ok) {
      expect(f.reason).toContain('部分二階')
      expect(f.alts[0]).toEqual({ label: '総二階にする', patch: { story: 'full' } })
    }
    expect(feasibility({ ...cfg, story: 'full' }).ok).toBe(true)
  })

  it('総二階（story 省略・full）・平屋の feasibility は部分二階の下限に影響されない', () => {
    for (const c of [cfgOf(28, 4, []), cfgOf(20, 5, []), cfgOf(30, 3, [], undefined, 1), cfgOf(26, 3, ['void'], undefined, 1)]) {
      expect(feasibility({ ...c, story: 'full' })).toEqual(feasibility(c))
      if (c.floors === 1) expect(feasibility({ ...c, story: 'partial' })).toEqual(feasibility(c))
    }
  })

  // v16 実測（seed 1）: 32坪/個室4/吹抜/部分二階は 0 案（3案に満たない）。34坪は 3 案そろうので、旧入力（34坪）ではこの検査は成り立たない
  it('部分二階で3案に満たないとき、診断の代替の先頭は総二階（3案が出ると確かめ済み）', () => {
    const cfg = cfgOf(32, 4, ['void'], 'partial')
    expect(feasibility(cfg).ok).toBe(true)
    expect(generatePlans(cfg, 1).length).toBeLessThan(3)
    const d = diagnoseEmpty(cfg)
    // 新エンジンの理由は面積ベース（zeroReason）で「部分二階」の語は出ない。旧エンジンの診断は語を含めていた。
    // 部分二階に固有の検査として、2F の板がボトルネックであること（2階の最小面積の合計が床面積の 92%）を理由の文言で確かめる。
    // 実質的な検証は次の alts[0]（代替の先頭が総二階）のほう
    expect(d.reason).toContain('2階（最小面積の合計は床面積の92%）')
    expect(d.alts[0]?.patch.story).toBe('full')
    expect(d.alts.length).toBeLessThanOrEqual(3)
    for (const a of d.alts) expect(generatePlans({ ...cfg, feats: [...cfg.feats], ...a.patch }, 1), a.label).toHaveLength(3)
  }, 120_000)

  it('総二階の診断の文言・代替には部分二階が出ない', () => {
    const d = diagnoseEmpty(cfgOf(28, 3, ['void']))
    expect(d.reason).not.toContain('部分二階')
    expect(d.alts.every((a) => a.patch.story === undefined)).toBe(true)
  })
})

describe('部分二階の describe / explain', () => {
  const cfg = defined(PARTIAL_CONDITIONS[0]).cfg
  const sideOf = (p: Plan) => {
    const fp = defined(p.floors[1]?.fp)
    return fp.y + fp.H < p.H ? '南' : fp.x > 0 ? '西' : '東'
  }

  it('タグの先頭は「部分二階」。総二階のタグには出ない', () => {
    for (const p of generatePlans(cfg, 1)) expect(planTags(cfg, p)[0]).toBe('部分二階')
    for (const p of generatePlans({ ...cfg, story: 'full' }, 1)) expect(planTags(cfg, p)).not.toContain('部分二階')
  })

  it('解説に2階の割合と下屋の方角が入る。総二階の解説には入らない', () => {
    for (const seed of SEEDS) {
      for (const p of generatePlans(cfg, seed)) {
        const text = explainPlan(cfg, p)
        const fp = defined(p.floors[1]?.fp)
        const tenths = Math.round(((fp.W * fp.H) / (p.W * p.H)) * 10)
        expect(text.startsWith(`2階は1階の約${tenths}割の部分二階で、${sideOf(p)}側に下屋がかかります。`)).toBe(true)
      }
    }
    for (const p of generatePlans({ ...cfg, story: 'full' }, 1)) expect(explainPlan(cfg, p)).not.toContain('部分二階')
  })
})
