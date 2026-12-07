import { describe, expect, it } from 'vitest'
import { applyVariant, bandsFor, buildPlan } from './archetypes'
import { guardViolations, mouthRuleOk } from './circulation'
import { computeDoors } from './derive'
import { planFromKey, planKey, parsePlanKey } from './enumerate'
import { candidatePool } from './generate'
import { livingStair } from './living'
import { diagnoseEmptyLegacy as diagnoseEmpty, feasibilityLegacy as feasibility } from './program'
import { NAME_SC } from './rooms'
import { validatePlan, validateRooms } from './validate'
import { CONDITIONS, defined, livingStairViolations } from './testing'
import { CANONICAL, type Cell, type PlanConfig, type Room, type RoomType, type Variant } from './types'

const base = defined(CONDITIONS[0]).cfg // 30坪/2階/個室3（対面キッチン）
const cfg: PlanConfig = { ...base, feats: [...base.feats, 'livingStair'] }
const R = (type: RoomType, x: number, y: number, w: number, h: number): Room => ({ type, name: type, x, y, w, h, area: w * h, target: 0, minArea: 0 })
const plate = { x: 0, y: 0, W: 16, H: 14 }
/** 北帯: 洗面・浴室・トイレ・階段（東端） / ホール / 南帯: 玄関・SC・LDK */
const floor = [R('wc', 0, 0, 3, 5), R('wash', 3, 0, 5, 5), R('bath', 8, 0, 4, 5), R('stair', 12, 0, 4, 5), R('hall', 0, 5, 16, 2), R('entry', 0, 7, 3, 7), R('store', 3, 7, 9, 7), R('ldk', 12, 7, 4, 7)]

describe('livingStair（R-STAIR-10）', () => {
  const south = [...floor.slice(0, 5), R('entry', 0, 7, 3, 7), R('store', 3, 7, 3, 7), R('ldk', 6, 7, 10, 7)]
  const out = defined(livingStair(south, plate))

  it('LDK が階段の口の前のホール帯を高さ +2 で吸収し、ホールは短くなる。入力は書き換えない', () => {
    expect(out.find((r) => r.type === 'ldk')).toMatchObject({ y: 5, h: 9, area: 90 })
    expect(out.find((r) => r.type === 'hall')?.w).toBe(12 - 6)
    expect(south.find((r) => r.type === 'ldk')?.h).toBe(7)
  })
  it('G4 の置き換えと口の全幅の緩和は、規則を渡したときだけ効く（部屋の形だけでは緩まない）', () => {
    expect(guardViolations(out)).toContain('玄関から LDK を通らずに階段へ行けない')
    expect(guardViolations(out, computeDoors(out), { livingStair: true })).toEqual([])
    expect(validateRooms(out, plate)).toBe(false)
    expect(validateRooms(out, plate, { livingStair: true })).toBe(true)
    expect(mouthRuleOk(out)).toBe(false)
    expect(mouthRuleOk(out, { livingStair: true })).toBe(true)
  })
  it('LDK が階段の側の端にない・ホールが4セル残らないときは null', () => {
    expect(livingStair(floor.map((r) => (r.type === 'ldk' ? { ...r, type: 'bed' as const } : r)), plate)).toBeNull()
    expect(livingStair([...floor.slice(0, 5), R('entry', 0, 7, 3, 7), R('ldk', 3, 7, 13, 7)], plate)).toBeNull()
  })
})

describe('applyVariant（リビング階段）', () => {
  const southTypes = (v: Variant, living: boolean) => (defined(applyVariant(defined(bandsFor(cfg, 0, 1, 16)), 1, v, false, living))[2]?.cells ?? []).map((c: Cell) => c.type)
  it('LDK ユニットを階段側の端に置き、LDK を階段側にする（rev でも動かない）', () => {
    for (const r of [false, true]) {
      const rev: Variant['rev'] = [false, r, false, false]
      expect(southTypes({ ...CANONICAL, rev }, true).at(-1)).toBe('ldk')
      expect(southTypes({ ...CANONICAL, stairEnd: 'W', rev }, true)[0]).toBe('ldk')
    }
  })
  it('SC は玄関の隣に足す。選んでいない条件では LDK を寄せず、SC の変種も組まない', () => {
    const t = southTypes({ ...CANONICAL, sc: true }, true)
    expect(Math.abs(t.indexOf('store') - t.indexOf('entry'))).toBe(1)
    expect(southTypes({ ...CANONICAL, stairEnd: 'W', sc: true }, false).filter((x) => x !== 'store')).toEqual(southTypes({ ...CANONICAL, stairEnd: 'W' }, false))
    expect(buildPlan(base, 0, { W: 18, H: 14 }, { ...CANONICAL, hN: 5, sc: true })).toBeNull()
  })
})

describe('リビング階段の生成', () => {
  it('選んだ条件のプールはリビング階段の案だけ。選ばない条件には1件もない', () => {
    const pool = candidatePool(cfg)
    expect(pool.length).toBeGreaterThan(0)
    expect(pool.filter((p) => livingStairViolations(p).length > 0)).toEqual([])
    expect(candidatePool(base).filter((p) => p.livingStair || p.variant?.sc || p.floors[0]?.rooms.some((r) => r.name === NAME_SC))).toEqual([])
  })
  it('validatePlan は案の印（Plan.livingStair）で 1F の G4 を置き換える', () => {
    const p = defined(candidatePool(cfg)[0])
    expect(validatePlan(p)).toBe(true)
    const { livingStair: _, ...plain } = p
    expect(validatePlan(plain)).toBe(false)
  })
  it('SC の案の planKey は末尾 -s（強モードは -k-s）で、往復する。対面キッチンの条件は SC ありで成立する', () => {
    const pool = candidatePool(cfg)
    const sc = defined(pool.find((p) => p.variant?.sc))
    expect(planKey(sc).endsWith('-s')).toBe(true)
    expect(parsePlanKey(planKey(sc))?.variant?.sc).toBe(true)
    expect(parsePlanKey('0-16x14-E00000-h5-k-s')?.variant).toMatchObject({ closet: 'hard', sc: true })
    expect(planFromKey(cfg, planKey(sc))).toEqual(sc)
    expect(planFromKey(base, planKey(sc))).toBeNull()
    expect(sc.floors[0]?.rooms.filter((r) => r.name === NAME_SC)).toHaveLength(1)
  })
  it('平屋では選べない: 実現可能性が不可で、「リビング階段を外す」を代替に出す', () => {
    const flat: PlanConfig = { ...cfg, floors: 1 }
    const f = feasibility(flat)
    expect(f.ok).toBe(false)
    if (!f.ok) expect(f.alts.map((a) => a.label)).toContain('リビング階段を外す')
    expect(candidatePool(flat)).toEqual([])
    expect(diagnoseEmpty(flat).alts.map((a) => a.label)).toContain('リビング階段を外す')
  })
})
