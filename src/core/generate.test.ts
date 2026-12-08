import { beforeAll, describe, expect, it } from 'vitest'
import { withoutGenCache } from '../test/genCache.setup'
import { generateRandom } from './random/engine'
import { candidatesOf, generatePlans, selectPlans } from './generate'
import { planSignature } from './diversity'
import { shortSideViolations } from './validate'
import { randomIndependentViolations } from './random/independent'
import { diagnoseEmpty, fewReason } from './random/diagnose'
import { feasibility } from './random/feasibility'
import { BOUNDARY, CONDITIONS, SEEDS, defined } from './testing'
import type { Plan, PlanConfig, Room, RoomType, ScoredPlan } from './types'

const label = (p: Plan) => `seed${p.trial?.seed}-t${p.trial?.t}`
const POPULAR = CONDITIONS.slice(0, 3).map(({ name, cfg }): [string, PlanConfig] => [name, cfg])

describe('人気条件での生成', () => {
  for (const [name, cfg] of POPULAR) {
    it(`${name}: 複数seedで3案生成できる`, () => {
      expect(feasibility(cfg).ok).toBe(true)
      for (const seed of SEEDS) {
        expect(generatePlans(cfg, seed), `seed=${seed}`).toHaveLength(3)
      }
    }, 120_000)

    it(`${name}: 生成プランがハード制約を満たす`, () => {
      for (const seed of SEEDS) {
        for (const p of generatePlans(cfg, seed)) {
          // validatePlan は旧エンジンの帯のホール規則（帯のホールは1個）を含むので、新エンジンの独立検証で見る
          expect(randomIndependentViolations(p, cfg), `seed=${seed} ${label(p)}`).toEqual([])
          for (const fl of p.floors) {
            const sum = fl.rooms.reduce((s, r) => s + r.w * r.h, 0)
            expect(sum).toBe(p.W * p.H)
          }
          if (cfg.floors === 2) {
            const [a, b] = p.floors.map((f) => f.rooms.find((r) => r.type === 'stair'))
            expect(a, '1Fに階段がある').toBeDefined()
            expect(b, '2Fに階段がある').toBeDefined()
            expect([a?.x, a?.y, a?.w]).toEqual([b?.x, b?.y, b?.w])
          }
        }
      }
    })

    it(`${name}: 同じseed+入力で同じ結果（再現性）`, () => {
      for (const seed of SEEDS) {
        // generatePlans は結果メモ・ファイルキャッシュを通るので、キャッシュを外して2回とも計算させた結果と比べる
        const [a, b] = withoutGenCache(() => [generateRandom(cfg, seed).plans, generateRandom(cfg, seed).plans] as const)
        expect(JSON.stringify(a)).toBe(JSON.stringify(b))
        expect(JSON.stringify(generatePlans(cfg, seed))).toBe(JSON.stringify(a))
      }
    }, 120_000)
  }

  // R-EVAL-24、R-VERIFY-06: 最小の短辺を入れても人気3条件が3案を保つ
  for (const [name, cfg] of POPULAR) {
    it(`${name}: seed 1〜20 すべてで3案。候補は seed ごとに3件以上。提示案の短辺・独立検証の違反は空`, () => {
      for (let seed = 1; seed <= 20; seed++) {
        expect(candidatesOf(cfg, seed).length, `seed=${seed}`).toBeGreaterThanOrEqual(3)
        const plans = generatePlans(cfg, seed)
        expect(plans, `seed=${seed}`).toHaveLength(3)
        for (const p of plans) {
          for (const f of p.floors) expect(shortSideViolations(f.rooms), `seed=${seed} ${label(p)}`).toEqual([])
          expect(randomIndependentViolations(p, cfg), `seed=${seed} ${label(p)}`).toEqual([])
        }
      }
    }, 300_000) // v16: 30 秒の既定に収まらない（seed 20 個分の生成。実測 40〜56 秒）
  }

  it('30坪/2階/個室3: seed 1..30 の3案の組がすべて異なる', () => {
    const { cfg } = defined(CONDITIONS[0])
    const sets = new Set<string>()
    for (let seed = 1; seed <= 30; seed++) {
      const keys = generatePlans(cfg, seed).map((p) => p.sig).sort()
      expect(keys, `seed=${seed}`).toHaveLength(3)
      sets.add(keys.join('+'))
    }
    expect(sets.size).toBe(30)
  }, 120_000)

  it('選抜は候補（pool）を書き換えない。同じ条件・seed の候補は同じ配列（メモ）', () => {
    const { cfg } = defined(CONDITIONS[0])
    const pool = candidatesOf(cfg, 1)
    const before = JSON.stringify(pool)
    for (const seed of [1, 2, 2 ** 40 + 5]) selectPlans(pool, seed)
    expect(JSON.stringify(candidatesOf(cfg, 1))).toBe(before)
    expect(candidatesOf({ ...cfg, parking: 0, feats: [...cfg.feats].reverse() }, 1)).toEqual(pool) // parking は生成に関係せず、feats の順序も無関係
  })

  it('selectPlans: 3案はプールの案で重複せず、最良から8点以内の窓から主に選ばれる', () => {
    const { cfg } = defined(CONDITIONS[0])
    const pool = candidatesOf(cfg, 1)
    const best = defined(pool[0]).score.total
    for (let seed = 1; seed <= 30; seed++) {
      const sel = selectPlans(pool, seed)
      expect(new Set(sel.map((p) => p.sig)).size).toBe(sel.length)
      for (const p of sel) expect(p.score.total).toBeGreaterThanOrEqual(best - 8)
    }
    expect(selectPlans([], 1)).toEqual([])
    expect(selectPlans(pool.slice(0, 2), 1)).toHaveLength(2)
  })

  it('洋室のラベルは位置順（北→南、西→東）で洋室1..n', () => {
    let beds = 0
    for (const { cfg } of CONDITIONS) {
      for (const p of candidatesOf(cfg, 1).slice(0, 60)) {
        for (const fl of p.floors) {
          const list = fl.rooms.filter((r) => r.type === 'bed').sort((a, b) => a.y - b.y || a.x - b.x)
          list.forEach((r, i) => expect(r.name).toBe('洋室' + (i + 1)))
          beds += list.length
        }
      }
    }
    expect(beds).toBeGreaterThan(0)
  }, 120_000)

  it('吹抜はLDK直上（x方向・y方向とも）に収まる', () => {
    const cfg: PlanConfig = { area: 32, floors: 2, rooms: 3, parking: 1, garden: 1, feats: ['void'] }
    let checked = 0
    for (const seed of SEEDS) {
      const plans = generatePlans(cfg, seed)
      // 空振り防止: 案が0だとループが回らず検証が素通りしてしまう
      expect(plans.length, `seed=${seed}`).toBeGreaterThan(0)
      for (const p of plans) {
        const ldk = p.floors[0]?.rooms.find((r) => r.type === 'ldk')
        const vd = p.floors[1]?.rooms.find((r) => r.type === 'void')
        expect(ldk, 'LDKがある').toBeDefined()
        expect(vd, '吹抜がある').toBeDefined()
        if (!ldk || !vd) continue
        expect(vd.x).toBeGreaterThanOrEqual(ldk.x)
        expect(vd.x + vd.w).toBeLessThanOrEqual(ldk.x + ldk.w)
        expect(vd.y).toBeGreaterThanOrEqual(ldk.y)
        expect(vd.y + vd.h).toBeLessThanOrEqual(ldk.y + ldk.h)
        checked++
      }
    }
    expect(checked).toBeGreaterThanOrEqual(SEEDS.length)
  })
})

describe('0案の診断 diagnoseEmpty', () => {
  // 実現可能だが全 seed で0案の境界条件（BOUNDARY。新エンジン用）
  const zeros = BOUNDARY.map(({ name, cfg }) => ({ name, cfg }))

  // diagnoseEmpty は重い（代替案ごとに生成を試す）ので、0案の条件ごとに1回だけ計算して各テストで共有する
  const diags = new Map<string, ReturnType<typeof diagnoseEmpty>>()
  const before = JSON.stringify(zeros)
  let after = ''
  const diagOf = (name: string) => defined(diags.get(name))
  beforeAll(() => {
    for (const { name, cfg } of zeros) diags.set(name, diagnoseEmpty(cfg))
    after = JSON.stringify(zeros)
  }, 300_000)

  it('0案の条件は実現可能と判定されるのに、全 seed で0案', () => {
    expect(zeros.length).toBeGreaterThanOrEqual(3)
    for (const { name, cfg } of zeros) {
      expect(feasibility(cfg).ok, name).toBe(true)
      for (const seed of SEEDS) expect(generatePlans(cfg, seed), `${name} seed=${seed}`).toHaveLength(0)
    }
  }, 300_000)

  it('理由が出て、代替案は最大3件で、どれを適用しても実際に3案出る', () => {
    for (const { name, cfg } of zeros) {
      const d = diagOf(name)
      expect(d.reason.length, name).toBeGreaterThan(10)
      expect(d.alts.length, name).toBeLessThanOrEqual(3)
      for (const a of d.alts) {
        const patched = { ...cfg, feats: [...cfg.feats], ...a.patch }
        expect(feasibility(patched).ok, `${name} → ${a.label}`).toBe(true)
        expect(generatePlans(patched, 1), `${name} → ${a.label}`).toHaveLength(3)
      }
    }
  }, 180_000)

  it('入力 cfg を破壊しない', () => {
    expect(after).toBe(before) // beforeAll の診断の前後で比べる
  })

  it('境界で不適切な提案をしない（40坪を超える延床・個室2からの減室を出さない）', () => {
    const { cfg } = defined(BOUNDARY[0])
    const labels = (c: PlanConfig) => diagnoseEmpty(c).alts.map((a) => a.label)
    expect(labels({ ...cfg, area: 40 }).some((l) => l.startsWith('延床を'))).toBe(false)
    expect(labels({ ...cfg, rooms: 2 }).some((l) => l.startsWith('個室を'))).toBe(false)
  }, 120_000)
})

describe('実現可能性', () => {
  it('20坪+個室5 は理由と代替案つきで不可になる', () => {
    const r = feasibility({ area: 20, floors: 2, rooms: 5, parking: 0, garden: 0, feats: [] })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toContain('坪')
      expect(r.alts.length).toBeGreaterThan(0)
    }
  })
  it('平屋+吹抜は不可', () => {
    expect(feasibility({ area: 30, floors: 1, rooms: 3, parking: 0, garden: 0, feats: ['void'] }).ok).toBe(false)
  })
})

/** 合成データ用: 部屋1つだけの1階プラン（score は指定値、sig は実際のシグネチャ） */
function synth(x: number, total: number, opts: { arch?: 0 | 1 | 2; y?: number } = {}): ScoredPlan {
  const room: Room = { type: 'ldk', name: 'LDK', x, y: opts.y ?? 0, w: 4, h: 4, area: 16, target: 16, minArea: 16 }
  const plan: Plan = { W: 10, H: 10, floors: [{ label: '1F', rooms: [room] }], arch: opts.arch ?? 0, totalArea: 100 }
  return {
    ...plan,
    score: {
      total,
      parts: { 二面採光: 0, 面積適合: 0, 縦横比: 0, 廊下の少なさ: 0, '動線・ドア': 0, 水回り集約: 0, '910モジュール': 0, 個室収納: 0 },
    },
    sig: planSignature(plan, false),
    sigM: planSignature(plan, true),
  }
}

describe('selectPlans の補充順（合成 pool）', () => {
  // 全案が同じ位置 → 多様性しきい値を満たす2案目が作れず、補充に回る。窓（最良から8点）の外は pool 順の補充でだけ入る
  const inWindow = [synth(0, 50, { y: 0 }), synth(0, 49, { y: 0 }), synth(0, 48, { y: 0 })]
  const outside = [synth(0, 30), synth(0, 20)]
  const pool = [...inWindow, ...outside]

  it('窓の中を抽選順で先に使い、窓の外は pool 順で最後に補充する', () => {
    for (const seed of SEEDS) {
      const r = selectPlans(pool, seed, 5)
      expect(r).toHaveLength(5)
      expect(new Set(r).size).toBe(5)
      expect(new Set(r.slice(0, 3))).toEqual(new Set(inWindow))
      expect(r.slice(3)).toEqual(outside) // pool 順（スコア降順）
    }
  })
  it('抽選順は pool 順とは限らない（seed で窓内の並びが変わる）', () => {
    const orders = new Set(SEEDS.map((seed) => selectPlans(pool, seed, 3).map((p) => inWindow.indexOf(p)).join('')))
    expect(orders.size).toBeGreaterThan(1)
  })
  it('pool が count 未満なら全部返し、pool を書き換えない', () => {
    const copy = pool.slice()
    expect(selectPlans(pool.slice(0, 2), 1)).toHaveLength(2)
    selectPlans(pool, 1)
    expect(pool).toEqual(copy)
    expect(selectPlans([], 1)).toEqual([])
  })
  it('多様な案は重なりのしきい値つきで先に選ばれる（床全体を覆う配置で、重なりが小さい案が窓内にあれば、同じ配置の案より優先）', () => {
    // synth は部屋が床の一部だけで、どの2案も重なりが小さく距離が常に大きい。ここでは床全体を覆う部屋で重なりを作る
    const full = (types: [RoomType, number][], total: number, arch: 0 | 1 | 2 = 0): ScoredPlan => {
      let x = 0
      const rooms: Room[] = types.map(([type, w]) => {
        const r: Room = { type, name: type, x, y: 0, w, h: 10, area: w * 10, target: w * 10, minArea: 1 }
        x += w
        return r
      })
      const base = synth(0, total, { arch })
      const plan: Plan = { W: 10, H: 10, floors: [{ label: '1F', rooms }], arch, totalArea: 100 }
      return { ...base, ...plan, sig: planSignature(plan, false), sigM: planSignature(plan, true) }
    }
    const same1 = full([['ldk', 10]], 50)
    const same2 = full([['ldk', 10]], 49.5)
    const far = full([['ldk', 5], ['entry', 5]], 49, 1) // same1 との重なり 0.5 → 距離 0.5 > 0.20
    const p = [same1, same2, far]
    for (const seed of SEEDS) expect(selectPlans(p, seed, 2)).toContain(far)
  })
  it('2^32 以上の seed は上位ビットを畳み込む（seed32 = 下位 ^ 上位）', () => {
    const big = Array.from({ length: 12 }, (_, i) => synth(0, 50 - i * 0.1))
    const ids = (seed: number) => selectPlans(big, seed, 3).map((p) => big.indexOf(p)).join(',')
    const hi = 2 ** 40 + 5
    expect(ids(hi)).toBe(ids((5 ^ (2 ** 8)) >>> 0)) // 2**40 の上位32bit側は 2**8
    expect(ids(hi)).not.toBe(ids(5)) // 上位ビットが無視されていれば seed 5 と同じになってしまう
  })
})

describe('診断', () => {
  it('1〜2案の理由文は0案前提の文言（「収まりませんでした」など）を含まない', () => {
    for (const n of [1, 2]) {
      const r = fewReason(n)
      expect(r).toContain(`全${n}案`)
      expect(r).not.toContain('収まりませんでした')
      expect(r).not.toContain('通過できませんでした')
    }
  })
})
