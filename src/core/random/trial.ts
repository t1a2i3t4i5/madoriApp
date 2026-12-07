import type { Floor, FloorRect, FloorRules, Plan, PlanConfig, Room } from '../types'
import { isKaiyuCfg, isLivingStairCfg, isPartial, isShoeCloakCfg } from '../types'
import { hasHouseworkLoopIn } from '../loop'
import { ldkCoversMouth, opensToLdkOnly } from '../stair'
import { isShoeCloak } from '../rooms'
import { chokkaRate } from '../chokka'
import { CHOKKA_MIN, SC_LONG, SC_SHORT, STAIR_HS, STAIR_W, VOID_D, VOID_W } from './constants'
import { ROOM } from '../rooms'
import { floorViolations, stairEndViolations } from './check'
import { drawFootprint } from './footprint'
import { mk } from './grid'
import { placeFloor, stairRect } from './place'
import { buildProgram, type Item } from './program'
import { newRepairStats, repairFloor, type RepairStats } from './repair'
import { pick, rint } from './rng'
import { trialRng } from './rng'

/** 試行が候補にならなかった理由 */
export type TrialFail = 'footprint' | 'place1' | 'floor1' | 'place2' | 'floor2' | 'plan' | 'chokka'

export interface TrialResult {
  plan: Plan | null
  fail?: TrialFail
  /** 失敗した階の違反項目（floor1・floor2・plan のとき。診断・統計用） */
  violations?: string[]
  repair: RepairStats
}

/** 試行の調整（計測専用） */
export interface TrialOptions {
  /** 玄関の形（R-SPACE-59）を守る。既定 true。false は「守らない場合」との比較用 */
  entryShape?: boolean
}

/**
 * 事前検査（速度のため。結果は変えない）: その階に置く部屋の最小面積の合計 + 階段 + 口の前が板の面積を超えるなら、配置は必ず失敗する
 * （drawSize は最小面積以上しか引かず、部屋は重ならない）。吹抜は最小 VOID_W[0] × VOID_D[0]、SC は SC_SHORT[0] × SC_LONG[0]
 */
function minAreaSum(items: readonly Item[]): number {
  let n = 0
  for (const it of items) n += it.kind === 'void' ? VOID_W[0] * VOID_D[0] : it.kind === 'sc' ? SC_SHORT[0] * SC_LONG[0] : ROOM[it.type].minArea
  return n
}

/** 洋室のラベルを位置順（北→南、西→東）で「洋室1..n」に振り直す */
function relabelBeds(rooms: Room[]): Room[] {
  const beds = rooms.filter((r) => r.type === 'bed').sort((a, b) => a.y - b.y || a.x - b.x)
  const names = new Map(beds.map((r, i) => [r, '洋室' + (i + 1)]))
  return rooms.map((r) => ({ ...r, name: names.get(r) ?? r.name }))
}

/**
 * プラン全体の必須の検査（R-PROG-18 の V と階をまたぐ制約）。なければ空。
 * 各階の制約は floorViolations が持つ。ここは「選んだこだわりの部屋がある」「吹抜が LDK の直上」「リビング階段の形」「家事回遊」「SC」
 */
export function planViolations(plan: Plan, cfg: PlanConfig): string[] {
  const out: string[] = []
  const f1 = plan.floors[0]?.rooms ?? []
  const f2 = plan.floors[1]?.rooms ?? []
  const all = [...f1, ...f2]
  const count = (type: Room['type']) => all.filter((r) => r.type === type).length
  const has = (k: PlanConfig['feats'][number]) => cfg.feats.includes(k)
  if (has('doma') && !f1.some((r) => r.type === 'doma')) out.push('土間がない')
  if (has('study') && count('study') !== 1) out.push('書斎がない')
  if (has('wic') && count('wic') !== 1) out.push('WIC がない')
  if (has('pantry') && count('pantry') !== 1) out.push('パントリーがない')
  if (has('laundry') && count('laundry') !== 1) out.push('ランドリーがない')
  if (has('washitsu') && count('washitsu') !== 1) out.push('和室がない')
  if (has('kitchenFace') ? count('kitchen') !== 0 : count('kitchen') !== 1) out.push('キッチンの有無が対面キッチンの選択と合わない')
  if (isShoeCloakCfg(cfg) && f1.filter(isShoeCloak).length !== 1) out.push('SC がない')
  if (!isShoeCloakCfg(cfg) && all.some(isShoeCloak)) out.push('選ばないのに SC がある')
  out.push(...stairEndViolations(plan))
  if (cfg.floors === 2) {
    const s1 = f1.find((r) => r.type === 'stair')
    const s2 = f2.find((r) => r.type === 'stair')
    if (!s1 || !s2 || s1.x !== s2.x || s1.y !== s2.y || s1.w !== s2.w || s1.h !== s2.h) out.push('階段が両階で一致しない')
    if (has('void')) {
      const ldk = f1.find((r) => r.type === 'ldk')
      const vd = f2.find((r) => r.type === 'void')
      if (!ldk || !vd) out.push('吹抜がない')
      else if (vd.x < ldk.x || vd.x + vd.w > ldk.x + ldk.w || vd.y < ldk.y || vd.y + vd.h > ldk.y + ldk.h) out.push('吹抜が LDK の直上にない')
    }
    if (isLivingStairCfg(cfg) && !(ldkCoversMouth(f1) && opensToLdkOnly(f1))) out.push('リビング階段の形でない')
  }
  if (isKaiyuCfg(cfg) && !hasHouseworkLoopIn(f1)) out.push('家事回遊がない')
  return out
}

/** 階段と階の板の決め方（試行の乱数から）。2階建てだけ */
function drawStair(rng: () => number, plate2: FloorRect, end?: 'E' | 'W'): { stair: { x: number; y: number; w: number; h: number }; mouth: { x: number; y: number; w: number; h: number } } | null {
  const h = pick(rng, STAIR_HS) ?? 5
  const maxX = plate2.x + plate2.W - STAIR_W
  const maxY = plate2.y + plate2.H - h - 2
  if (maxX < plate2.x || maxY < plate2.y) return null
  // 部分二階は階段を板の東端か西端に置く（R-SPACE-19。板の寄せる側と同じ側）。総二階は板の中の任意の位置
  const x = end === 'E' ? maxX : end === 'W' ? plate2.x : rint(rng, plate2.x, maxX)
  return stairRect(x, rint(rng, plate2.y, maxY), h)
}

/**
 * 試行 t の1案を、その1試行分の計算だけで作る（R-GEN-15）。乱数は seed と t だけから作る（配置と修復は別のストリーム）。
 * 手順（R-GEN-14）: 外形 → 1F の配置 → 1F の吸収修復 → 1F の検証 → 2F（同）→ プラン全体の検査。どこかで失敗したら plan は null
 */
export function runTrial(cfg: PlanConfig, seed: number, t: number, opts: TrialOptions = {}): TrialResult {
  const entryShape = opts.entryShape !== false
  const rng = trialRng(seed, t, 0)
  const rrng = trialRng(seed, t, 1)
  const repair = newRepairStats()
  const fail = (f: TrialFail, violations?: string[]): TrialResult => ({ plan: null, fail: f, ...(violations ? { violations } : {}), repair })
  const fp = drawFootprint(rng, cfg)
  if (!fp) return fail('footprint')
  const { W, H } = fp
  const two = cfg.floors === 2
  const partial = isPartial(cfg)
  const living = isLivingStairCfg(cfg)
  const plate1: FloorRect = { x: 0, y: 0, W, H }
  // 乱数の消費の順は固定（書斎の階・階段の端・階段）。使わない条件でも引く
  const studyOn2F = rng() < 0.5
  const stairEastWest = rng() < 0.5
  let plate2: FloorRect = plate1
  if (partial && fp.W2 !== undefined && fp.H2 !== undefined) {
    // 2F の板は北寄せ（y=0）。東西下屋は階段側の端へ寄せ、階段はその端（建物の外壁側）に置く（R-SPACE-19・R-SPACE-60）。南下屋は西寄せ（x=0）で、階段は乱数の側の端
    plate2 = { x: fp.shape === 'ew' && stairEastWest ? W - fp.W2 : 0, y: 0, W: fp.W2, H: fp.H2 }
  }
  const st = two ? drawStair(rng, plate2, partial ? (stairEastWest ? 'E' : 'W') : undefined) : null
  if (two && !st) return fail('place1')
  const prog = buildProgram(cfg, studyOn2F)
  const stairOnly = st ? st.stair.w * st.stair.h : 0
  const mouthArea = st ? st.mouth.w * st.mouth.h : 0
  // 1F のリビング階段は口の前を LDK が覆う（予約しない）ので口の分を数えない
  if (minAreaSum(prog.f1) + stairOnly + (living ? 0 : mouthArea) > W * H) return fail('place1')
  // 2F も 1F の前に見る（結果は同じで、1F の修復の時間を省く。失敗の分類だけが place2 に寄る）
  if (two && minAreaSum(prog.f2) + stairOnly + mouthArea > plate2.W * plate2.H) return fail('place2')
  const stairRoom = st ? mk('stair', st.stair.x, st.stair.y, st.stair.w, st.stair.h) : null

  // 1F
  const rules1: FloorRules = living ? { livingStair: true } : {}
  const solid1 = placeFloor(
    rng,
    {
      W, H, plate: plate1, isFirst: true, entryShape,
      fixed: stairRoom ? [stairRoom] : [],
      reserved: st && !living ? [st.mouth] : [],
      ...(living && st ? { living: { stair: st.stair } } : {}),
    },
    prog.f1,
  )
  if (!solid1) return fail('place1')
  const rooms1 = repairFloor(rrng, solid1, { W, H, plate: plate1, mouth: st && !living ? st.mouth : null, rules: rules1, entryShape }, repair)
  const v1 = floorViolations(rooms1, plate1, rules1, entryShape)
  if (v1.length) return fail('floor1', v1)
  const floors: Floor[] = [{ label: two ? '1F' : '平屋', rooms: relabelBeds(rooms1) }]
  let totalArea = W * H

  if (two && st && stairRoom) {
    const ldk1 = rooms1.find((r) => r.type === 'ldk')
    const solid2 = placeFloor(
      rng,
      {
        W, H, plate: plate2, isFirst: false, entryShape,
        fixed: [stairRoom], reserved: [st.mouth],
        lower: rooms1.filter((r) => r.type !== 'void'),
        ...(ldk1 ? { ldk1: { x: ldk1.x, y: ldk1.y, w: ldk1.w, h: ldk1.h } } : {}),
      },
      prog.f2,
    )
    if (!solid2) return fail('place2')
    const rooms2 = repairFloor(rrng, solid2, { W, H, plate: plate2, mouth: st.mouth, rules: {}, entryShape, lower: rooms1.filter((r) => r.type !== 'void') }, repair)
    const v2 = floorViolations(rooms2, plate2, {}, entryShape)
    if (v2.length) return fail('floor2', v2)
    const floor2: Floor = { label: '2F', rooms: relabelBeds(rooms2) }
    if (partial) {
      floor2.fp = plate2
      totalArea = W * H + plate2.W * plate2.H
    } else totalArea = W * H * 2
    floors.push(floor2)
  }

  const plan: Plan = {
    W, H, floors, arch: 0, totalArea, trial: { seed, t },
    ...(living ? { livingStair: true as const } : {}),
    ...(isKaiyuCfg(cfg) ? { kaiyu: true as const } : {}),
    ...(isShoeCloakCfg(cfg) ? { shoeCloak: true as const } : {}),
  }
  const pv = planViolations(plan, cfg)
  if (pv.length) return fail('plan', pv)
  if (two) {
    const ck = chokkaRate(plan)
    if (ck !== null && ck < CHOKKA_MIN) return fail('chokka')
  }
  return { plan, repair }
}
