import { describe, expect, it } from 'vitest'
import { applyVariant, bandsFor, buildPlan, canonicalFor } from './archetypes'
import { carveFloor } from './carve'
import { computeDoors, doorOK } from './derive'
import { planFromKey, planKey } from './enumerate'
import { candidatePool, generatePlansLegacy as generatePlans } from './generate'
import { explainPlan } from './explain'
import { planName, planTags } from './describe'
import { diagnoseEmptyLegacy as diagnoseEmpty, feasibilityLegacy as feasibility } from './program'
import { NAME_SC } from './rooms'
import { CONDITIONS, defined, scDoorViolations, shoeCloakViolations } from './testing'
import { CANONICAL, type Cell, type PlanConfig, type Room, type RoomType, type Variant } from './types'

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

describe('applyVariant（シューズクローク）', () => {
  it('平屋の 1F 南帯でも、玄関の隣に SC を足す', () => {
    for (const arch of [0, 1] as const) {
      const bands = defined(applyVariant(defined(bandsFor(flat, arch, 1, 12)), 1, { ...CANONICAL, sc: true }, false))
      const south: Cell[] = bands[2]?.cells ?? []
      const names = south.map((c) => c.name)
      expect(Math.abs(names.indexOf(NAME_SC) - south.findIndex((c) => c.type === 'entry'))).toBe(1)
    }
  })
})

describe('シューズクロークの生成', () => {
  it('選んだ条件のプールは全部 SC ありで、扉は玄関・土間の1か所。選ばない条件には SC がない', () => {
    for (const c of [cfg, flat]) {
      const pool = candidatePool(c)
      expect(pool.length).toBeGreaterThan(0)
      expect(pool.filter((p) => !p.variant?.sc || shoeCloakViolations(p).length > 0 || scDoorViolations(p, computeDoors).length > 0)).toEqual([])
      const plain: PlanConfig = { ...c, feats: c.feats.filter((f) => f !== 'shoeCloak') }
      expect(candidatePool(plain).filter((p) => p.shoeCloak || p.variant?.sc || p.floors.some((f) => hasSc(f.rooms)))).toEqual([])
    }
  })
  it('planKey は -s を含み、往復する。選んでいない条件・-s のない key は組まない', () => {
    const p = defined(candidatePool(cfg)[0])
    const key = planKey(p)
    expect(key.endsWith('-s')).toBe(true)
    expect(planFromKey(cfg, key)).toEqual(p)
    expect(planFromKey(base, key)).toBeNull()
    expect(planFromKey(cfg, key.replace(/-s$/, ''))).toBeNull()
  })
  it('SC なしの変種は組まない', () => {
    const v: Variant = { ...CANONICAL, hN: 5 }
    expect(buildPlan(cfg, 0, { W: 18, H: 14 }, v)).toBeNull()
    expect(canonicalFor(cfg).sc).toBe(true)
    // 診断の正規形は、0案の条件の候補プールと同じ以前の玄関の規則で組む（R-SPACE-53）
    expect(canonicalFor(base)).toEqual({ ...CANONICAL, oldEntry: true })
  })
  it('名前・タグ・解説文に反映する。リビング階段の SC の案には付けない', () => {
    const p = defined(generatePlans(cfg, 1)[0])
    expect(planName(cfg, p).startsWith('シューズクロークのある')).toBe(true)
    expect(planTags(cfg, p)).toContain('シューズクローク')
    expect(explainPlan(cfg, p)).toContain('玄関から入るシューズクロークがあり')
    const living: PlanConfig = { ...base, feats: [...base.feats, 'livingStair'] }
    const q = defined(candidatePool(living).find((x) => x.variant?.sc))
    expect(planTags(living, q)).not.toContain('シューズクローク')
    expect(explainPlan(living, q)).not.toContain('シューズクローク')
    expect(scDoorViolations(q, computeDoors)).toEqual([])
  })
  it('平屋の0案の条件も、シューズクロークを原因に挙げ、「シューズクロークを外す」を代替に出す', () => {
    const zero: PlanConfig = { area: 36, floors: 1, rooms: 4, parking: 1, garden: 1, feats: ['washitsu', 'laundry', 'pantry', 'wic', 'shoeCloak'] }
    expect(feasibility(zero).ok).toBe(true)
    expect(candidatePool(zero)).toHaveLength(0)
    const d = diagnoseEmpty(zero)
    expect(d.reason).toContain('シューズクローク')
    expect(d.alts[0]?.label).toBe('シューズクロークを外す')
  }, 60_000)
  it('0案の条件は、シューズクロークを原因に挙げ、「シューズクロークを外す」を代替に出す', () => {
    const zero: PlanConfig = { area: 30, floors: 2, rooms: 3, parking: 1, garden: 1, feats: ['shoeCloak'] }
    expect(candidatePool(zero)).toEqual([])
    const d = diagnoseEmpty(zero)
    expect(d.reason).toContain('シューズクローク')
    expect(d.alts.map((a) => a.label)).toContain('シューズクロークを外す')
  })
})
