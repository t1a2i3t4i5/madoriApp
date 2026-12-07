import { describe, expect, it } from 'vitest'
import { carveFloor } from './carve'
import { computeDoors, doorOK } from './derive'
import { candidatesOf, generatePlans } from './generate'
import { explainPlan } from './explain'
import { planName, planTags } from './describe'
import { NAME_SC } from './rooms'
import { CONDITIONS, defined, scDoorViolations, shoeCloakViolations } from './testing'
import type { PlanConfig, Room, RoomType } from './types'

const base = defined(CONDITIONS[0]).cfg // 30坪/2階/個室3（対面キッチン）
const cfg: PlanConfig = { ...base, feats: [...base.feats, 'shoeCloak'] }
/** 個室と SC が同じ階に並ぶ平屋（付け替えを直す前は、SC が個室のクローゼットになって消える案があった） */
const flat: PlanConfig = { area: 23, floors: 1, rooms: 2, parking: 1, garden: 1, feats: ['shoeCloak'] }
const R = (type: RoomType, x: number, y: number, w: number, h: number, name: string = type): Room => ({ type, name, x, y, w, h, area: w * h, target: 0, minArea: 0 })
const sc = R('store', 3, 7, 2, 8, NAME_SC)
const hasSc = (rooms: readonly Room[]) => rooms.some((r) => r.type === 'store' && r.name === NAME_SC)

describe('SC の扉（R-DOOR-17）', () => {
  it('玄関・土間にだけ扉を付ける。ホール・LDK・洗面・個室には付けない', () => {
    for (const t of ['entry', 'doma'] as const) {
      expect(doorOK(sc, R(t, 0, 7, 3, 8))).toBe(true)
      expect(doorOK(R(t, 0, 7, 3, 8), sc)).toBe(true)
    }
    for (const t of ['hall', 'ldk', 'wash', 'master', 'kitchen'] as const) expect(doorOK(sc, R(t, 5, 7, 6, 8)), t).toBe(false)
  })
  it('SC でない収納の扉の規則は変えない', () => {
    expect(doorOK(R('store', 3, 7, 2, 8, '収納'), R('hall', 0, 5, 16, 2))).toBe(true)
  })
})

describe('carve（シューズクローク）', () => {
  it('持ち主のない収納でも、SC は個室のクローゼットに付け替えない', () => {
    const floor = (name: string) => [R('master', 0, 0, 8, 7), R('hall', 0, 7, 12, 2), R('entry', 0, 9, 6, 6), R('store', 8, 0, 2, 7, name), R('ldk', 6, 9, 6, 6)]
    expect(carveFloor(floor('収納')).some((r) => r.type === 'closet')).toBe(true)
    expect(hasSc(carveFloor(floor(NAME_SC)))).toBe(true)
  })
})

describe('シューズクロークの生成', () => {
  it('選んだ条件の候補は全部 SC ありで、扉は玄関・土間の1か所。選ばない条件には SC がない', () => {
    for (const c of [cfg, flat]) {
      const pool = candidatesOf(c, 1)
      expect(pool.length).toBeGreaterThan(0)
      expect(pool.filter((p) => !p.shoeCloak || !p.floors.some((f) => hasSc(f.rooms)) || shoeCloakViolations(p).length > 0 || scDoorViolations(p, computeDoors).length > 0)).toEqual([])
      const plain: PlanConfig = { ...c, feats: c.feats.filter((f) => f !== 'shoeCloak') }
      expect(candidatesOf(plain, 1).filter((p) => p.shoeCloak || p.floors.some((f) => hasSc(f.rooms)))).toEqual([])
    }
  })
  it('名前・タグ・解説文に反映する。シューズクロークを選んでいない条件（リビング階段）の案には付けない', () => {
    const p = defined(generatePlans(cfg, 1)[0])
    expect(planName(cfg, p).startsWith('シューズクロークのある')).toBe(true)
    expect(planTags(cfg, p)).toContain('シューズクローク')
    expect(explainPlan(cfg, p)).toContain('玄関から入るシューズクロークがあり')
    const living: PlanConfig = { ...base, feats: [...base.feats, 'livingStair'] }
    const qs = candidatesOf(living, 1)
    expect(qs.length).toBeGreaterThan(0)
    for (const q of qs) {
      expect(planTags(living, q)).not.toContain('シューズクローク')
      expect(explainPlan(living, q)).not.toContain('シューズクローク')
      expect(scDoorViolations(q, computeDoors)).toEqual([])
    }
  })
})
