import type { Alt, Feasibility, FeatureKey, PlanConfig } from '../types'
import { isPartial } from '../types'
import { ROOM } from '../rooms'
import { buildProgram, type Item } from './program'
import { MOUTH_D, STAIR_HS, STAIR_W, VOID_D, VOID_W } from './constants'

/**
 * 新エンジンの実現可能性判定（R-INFEAS-13）。配置を試さず、面積の計算と組合せ規則だけで決定的に行う（同期・軽量。App が同期で使う）。
 * - 組合せ規則: 平屋 + 吹抜（R-INFEAS-01）、平屋 + リビング階段（R-INFEAS-11）
 * - 面積の計算: 階ごとの部屋の最小面積の合計と、その階の床面積を比べる。部分二階は R-SPACE-22 の下限（2階の最小合計 × 1.18 ≤ 延床 × 0.45）
 * 新エンジンの部屋のプログラム（buildProgram）の最小面積から作る。階段は両階とも 4×5 + 口の前（4×2）。ホールは含めない（余りとして生じる）。
 * `legacy/index.html` の判定とは比べない（R-INFEAS-17）。
 */

/** 階段まわりの最小面積（4×5 の階段 + 口の前 4×2）。1階・2階とも */
export const STAIR_AREA = STAIR_W * STAIR_HS[0] + STAIR_W * MOUTH_D
/** 吹抜の最小面積（2階の床から抜ける矩形の最小） */
const VOID_AREA = VOID_W[0] * VOID_D[0]
/** 部分二階の 2階の板の面積割合の上限・下限（R-SPACE-21）と、下限の詰め込みロス（R-SPACE-22） */
const P_MAX = 0.45
const P_MIN = 0.35
const PACK_LOSS = 1.18

const itemMin = (it: Item): number => (it.kind === 'void' ? VOID_AREA : ROOM[it.type].minArea)
const sum = (items: readonly Item[]): number => items.reduce((s, it) => s + itemMin(it), 0)

/** 階ごとの最小面積の合計（セル²）。f2 は平屋で 0。書斎の階は2通りのうち、合計の大きい方の階が小さくなる方 */
export function floorNeeds(cfg: PlanConfig): { f1: number; f2: number } {
  const two = cfg.floors === 2
  const calc = (studyOn2F: boolean) => {
    const p = buildProgram(cfg, studyOn2F)
    return { f1: sum(p.f1) + (two ? STAIR_AREA : 0), f2: two ? sum(p.f2) + STAIR_AREA : 0 }
  }
  const a = calc(false)
  if (!cfg.feats.includes('study') || !two) return a
  const b = calc(true)
  return Math.max(a.f1, a.f2) <= Math.max(b.f1, b.f2) ? a : b
}

/** 階の床面積（セル²）。部分二階の 1階は最大 0.65（2階の板が最小の 0.35 のとき） */
export function floorCells(cfg: PlanConfig): { c1: number; c2: number } {
  const total = cfg.area * 16
  if (cfg.floors === 1) return { c1: total, c2: 0 }
  if (isPartial(cfg)) return { c1: total * (1 - P_MIN), c2: total * P_MAX }
  return { c1: total / 2, c2: total / 2 }
}

/** 必要な延床（坪、小数）。詰め込みロス loss を掛ける。部分二階は 1階の板の上限・2階の板の上限の両方から */
function needArea(cfg: PlanConfig, loss: number): number {
  const { f1, f2 } = floorNeeds(cfg)
  if (cfg.floors === 1) return (f1 * loss) / 16
  if (isPartial(cfg)) return Math.max((f1 * loss) / (1 - P_MIN), (f2 * PACK_LOSS) / P_MAX) / 16
  return (Math.max(f1, f2) * loss * 2) / 16
}

/** どの階が足りないか（足りなければ）。部分二階は 2階の下限で判定 */
export type ShortFloor = 'single' | 'f1' | 'f2' | 'both'

/** 面積の計算の結果: 足りない階と、各階の（最小面積の合計 ÷ 床面積） */
export function areaCheck(cfg: PlanConfig): { short: ShortFloor | null; r1: number; r2: number; f1: number; f2: number; c1: number; c2: number } {
  const { f1, f2 } = floorNeeds(cfg)
  const { c1, c2 } = floorCells(cfg)
  const loss2 = isPartial(cfg) ? PACK_LOSS : 1
  const over1 = f1 > c1
  const over2 = cfg.floors === 2 && f2 * loss2 > c2
  const short: ShortFloor | null = cfg.floors === 1 ? (over1 ? 'single' : null) : over1 && over2 ? 'both' : over1 ? 'f1' : over2 ? 'f2' : null
  return { short, r1: f1 / c1, r2: c2 > 0 ? (f2 * loss2) / c2 : 0, f1, f2, c1, c2 }
}

const tsubo = (cells: number): string => `約${Math.round(cells / 16)}坪`
const pct = (r: number): string => `${Math.round(r * 100)}%`

/** 足りないときの理由文 */
function shortReason(cfg: PlanConfig, c: ReturnType<typeof areaCheck>, need: number): string {
  const part = isPartial(cfg)
  const where =
    c.short === 'single' ? `部屋の最小面積の合計は${tsubo(c.f1)}で、床面積（${cfg.area}坪）に収まりません。`
    : c.short === 'f1' ? `1階の部屋の最小面積の合計が${tsubo(c.f1)}で、1階の床面積（${tsubo(c.c1)}）に入りきりません。`
    : c.short === 'f2' ? (part
      ? `部分二階では2階の板が延床の${Math.round(P_MAX * 100)}%以下に限られ、2階の部屋（最小面積の合計${tsubo(c.f2)}）が乗り切りません。`
      : `2階の部屋（個室・主寝室・階段。最小面積の合計${tsubo(c.f2)}）が、2階の床面積（${tsubo(c.c2)}）に入りきりません。`)
    : `1階・2階とも、部屋の最小面積の合計（1階${tsubo(c.f1)}・2階${tsubo(c.f2)}）が床面積に入りきりません。`
  return `${where}計算上は延床が約${Math.ceil(need)}坪以上必要です（指定は${cfg.area}坪）。要素を黙って落とす代わりに、条件の調整案を出します。`
}

export function feasibility(cfg: PlanConfig): Feasibility {
  const has = (k: FeatureKey) => cfg.feats.includes(k)
  const without = (k: FeatureKey) => cfg.feats.filter((f) => f !== k)
  if (cfg.floors === 1 && has('void')) {
    return {
      ok: false,
      reason: '吹き抜けは2階建てでないと作れません（平屋には上の階がないため）。',
      alts: [
        { label: '2階建てに変える', patch: { floors: 2 } },
        { label: '吹き抜けを外す', patch: { feats: without('void') } },
      ],
    }
  }
  if (cfg.floors === 1 && has('livingStair')) {
    return {
      ok: false,
      reason: 'リビング階段は2階建てでないと作れません（平屋には階段がないため）。',
      alts: [
        { label: '2階建てに変える', patch: { floors: 2 } },
        { label: 'リビング階段を外す', patch: { feats: without('livingStair') } },
      ],
    }
  }
  const c = areaCheck(cfg)
  if (c.short === null) return { ok: true }
  const need = needArea(cfg, 1)
  const alts: Alt[] = []
  if (isPartial(cfg)) alts.push({ label: '総二階にする', patch: { story: 'full' } })
  // 延床の目安は詰め込みロスを見込んだ値（計算上の下限ちょうどでは配置が成り立たないことが多い）
  const suggest = Math.ceil(needArea(cfg, PACK_LOSS))
  if (suggest <= 40 && suggest > cfg.area) alts.push({ label: `延床を約${suggest}坪にする`, patch: { area: suggest } })
  for (let r = cfg.rooms - 1; r >= 2; r--) {
    if (areaCheck({ ...cfg, rooms: r }).short === null) {
      alts.push({ label: `個室を${r}室にする`, patch: { rooms: r } })
      break
    }
  }
  const drop: [FeatureKey, string][] = [['washitsu', '和室を外す'], ['study', '書斎を外す'], ['void', '吹抜を外す'], ['doma', '土間を外す']]
  for (const [k, label] of drop) {
    if (has(k) && areaCheck({ ...cfg, feats: without(k) }).short === null) alts.push({ label, patch: { feats: without(k) } })
  }
  return { ok: false, reason: shortReason(cfg, c, need), alts }
}

/**
 * 0案のときの理由（R-INFEAS-18）。生成の結果ではなく、面積の計算から決定的に作る（同期。診断の1段目に出す）。
 * 面積に余裕がないほど配置が成功しにくいので、階ごとの「最小面積の合計 ÷ 床面積」を出す。
 * こだわりが原因かどうか（外すと3案出るか）は、再生成で確かめる代替案（diagnoseEmpty）が示す
 */
export function zeroReason(cfg: PlanConfig): string {
  const c = areaCheck(cfg)
  const tight = Math.max(c.r1, c.r2)
  const feats = cfg.feats.filter((f) => f !== 'kitchenFace')
  const featNote = feats.length >= 3 ? 'こだわりの部屋が多いほど、置く場所が限られます。' : ''
  if (cfg.floors === 1) {
    return `平屋の部屋の最小面積の合計は床面積の${pct(c.r1)}を占め、部屋を置く余白が少なく、全室への動線・採光・水回りの隣接を満たす配置がほとんど見つかりませんでした。${featNote}個室を減らすか、延床を広げてください。`
  }
  const which = c.r1 >= c.r2 ? `1階（最小面積の合計は床面積の${pct(c.r1)}）` : `2階（最小面積の合計は床面積の${pct(c.r2)}）`
  if (tight >= 0.8) {
    return `${which}に部屋を置く余白が少なく、全室への動線・採光・水回りの隣接・階段の上下一致を満たす配置がほとんど見つかりませんでした。${featNote}個室を減らすか、延床を広げてください。`
  }
  return `面積は足りていますが、階段の位置と、全室への動線・採光・水回りの隣接を同時に満たす配置がほとんど見つかりませんでした（1階は床面積の${pct(c.r1)}、2階は${pct(c.r2)}を最小面積で占めます）。${featNote}個室や設備を減らすか、延床を広げてください。`
}
