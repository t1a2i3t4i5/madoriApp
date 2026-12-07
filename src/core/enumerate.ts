import type { ArchId, FloorRect, PlanConfig, PlanKey, Plan, ScoredPlan, Variant } from './types'
import { generateWithStats } from './generate'
import { planDistance } from './diversity'
import { parseRandomKey, randomCfgToken, randomKey } from './random/key'
import { scoredPlan } from './random/engine'
import { runTrial } from './random/trial'

/** 変種の key 部分: stairEnd + rev4桁(0/1) + shift(m=-1 / 0 / 1 / 2)。2階建て（v6）は続けて "-h" + 北帯の高さ */
function variantSuffix(v: Variant): string {
  return v.stairEnd + v.rev.map((r) => (r ? '1' : '0')).join('') + (v.bedShift === -1 ? 'm' : String(v.bedShift)) + (v.hN ? `-h${v.hN}` : '')
}

/** 強モード（クローゼットを必ず付ける）の案だけ末尾に付く印 */
const HARD_SUFFIX = '-k'
/** SC あり（リビング階段の変種。GEN_VERSION 11。シューズクロークを選んだ条件の案は全部。GEN_VERSION 13）の案だけ末尾（-k の後）に付く印 */
const SC_SUFFIX = '-s'
/** 端寄せ（回遊動線の変種。GEN_VERSION 12）の案だけ末尾に付く印（リビング階段と両方のときは組み合わせない。シューズクロークと回遊動線を両方選ぶと組み合わさって -s-e になる） */
const END_SUFFIX = '-e'
/** 以前の玄関の規則で組んだ案（条件単位のフォールバック。GEN_VERSION 14）だけ末尾（ほかの印の後）に付く印 */
const OLD_ENTRY_SUFFIX = '-o'

/**
 * 案の key。variant なし（GEN_VERSION 1 の案）は従来の "a-WxH"、v2 は "a-WxH-" + 変種（v6 の2階建ては変種の後ろに "-h5" / "-h6"）。
 * 部分二階（2F に fp がある案）は末尾に "-p<W2>x<H2>"（2Fの板の寸法。オフセットは配置ルールから復元できるので入れない）。
 * 注意: 変種なしの案は部分二階でも -p を付けない（変種なし = GEN_VERSION 1 の案で、部分二階は v3 以降にしか存在しないため
 * 実際には起きない。parsePlanKey も変種なしの -p は不正として弾く）。変種なしの部分二階案を作るなら、ここと KEY_RE を両方直すこと。
 */
export function planKey(plan: Pick<Plan, 'arch' | 'W' | 'H' | 'variant'> & { floors?: readonly { fp?: FloorRect }[] }): PlanKey {
  const base = `${plan.arch}-${plan.W}x${plan.H}` as const
  if (!plan.variant) return base
  const fp2 = plan.floors?.[1]?.fp
  const v = `${base}-${variantSuffix(plan.variant)}` as const
  const withFp = fp2 ? (`${v}-p${fp2.W}x${fp2.H}` as const) : v
  return `${withFp}${plan.variant.closet === 'hard' ? HARD_SUFFIX : ''}${plan.variant.sc ? SC_SUFFIX : ''}${plan.variant.endAlign ? END_SUFFIX : ''}${plan.variant.oldEntry ? OLD_ENTRY_SUFFIX : ''}` as PlanKey
}

const KEY_RE = /^([0-2])-(\d{1,2})x(\d{1,2})(?:-([EW])([01]{4})([m012])(?:-h([56]))?(?:-p(\d{1,2})x(\d{1,2}))?(-k)?(-s)?(-e)?(-o)?)?$/

/** 文字列が planKey の形式か（形式のみ。実在する案かは planFromKey で確かめる） */
export function parsePlanKey(s: unknown): { arch: ArchId; W: number; H: number; variant?: Variant; fp2?: { W2: number; H2: number } } | null {
  if (typeof s !== 'string') return null
  const m = KEY_RE.exec(s)
  if (!m) return null
  const arch = Number(m[1]) as ArchId
  const W = Number(m[2])
  const H = Number(m[3])
  if (W < 1 || H < 1) return null
  const [, , , , se, bits, sh, hn, w2, h2, hard, sc, end, old] = m
  if (se === undefined || bits === undefined || sh === undefined) return { arch, W, H }
  const rev: Variant['rev'] = [bits[0] === '1', bits[1] === '1', bits[2] === '1', bits[3] === '1']
  const bedShift = (sh === 'm' ? -1 : Number(sh)) as Variant['bedShift']
  const variant: Variant = { stairEnd: se as Variant['stairEnd'], rev, bedShift, ...(hard ? { closet: 'hard' as const } : {}), ...(hn ? { hN: Number(hn) as 5 | 6 } : {}), ...(sc ? { sc: true as const } : {}), ...(end ? { endAlign: true as const } : {}), ...(old ? { oldEntry: true as const } : {}) }
  if (w2 === undefined || h2 === undefined) return { arch, W, H, variant }
  if (Number(w2) < 1 || Number(h2) < 1) return null
  return { arch, W, H, variant, fp2: { W2: Number(w2), H2: Number(h2) } }
}

/** 新方式（`r-`）か旧エンジンの key の形式か。旧形式はお気に入り（保存済みの旧版の案）の検証のために残している */
export function isPlanKey(s: unknown): s is PlanKey {
  return parsePlanKey(s) !== null || parseRandomKey(s) !== null
}

/**
 * 案の key（条件つき）。新エンジンの案（Plan.trial あり）は `r-<条件>-<seed>-<t>`、旧エンジンの案（お気に入りに残る旧版）は planKey。
 * 新エンジンの案は planKey（アーキタイプ・外形）だけでは区別できないので、key を作るときはこちらを使う
 */
export function keyOfPlan(plan: Pick<Plan, 'arch' | 'W' | 'H' | 'variant' | 'trial'> & { floors?: readonly { fp?: FloorRect }[] }, cfg: PlanConfig): PlanKey {
  return plan.trial ? randomKey(cfg, plan.trial.seed, plan.trial.t) : planKey(plan)
}

/** ギャラリーの表示上限 */
export const GALLERY_LIMIT = 24

/**
 * 本番のギャラリー（GEN_VERSION 16 から。新エンジン）: 1回の生成（cfg + seed）の候補から、多様性優先の貪欲選択（最良案から始め、選択済みとの最小距離が最大の案を足していく）で上位 limit 件。
 * 各案は Plan.trial を持つので、keyOfPlan で key になる
 */
export function randomGalleryPlans(cfg: PlanConfig, seed: number, limit = GALLERY_LIMIT): ScoredPlan[] {
  return diversePick(generateWithStats(cfg, seed)?.candidates.map((c) => c.plan) ?? [], limit)
}

function diversePick(pool: readonly ScoredPlan[], limit: number): ScoredPlan[] {
  if (pool.length <= limit) return pool.slice()
  const minDist = pool.map(() => Infinity)
  const chosen: number[] = []
  const taken = new Set<number>()
  let next = 0
  while (chosen.length < limit) {
    chosen.push(next)
    taken.add(next)
    const added = pool[next]
    if (!added) break
    let bestI = -1
    let bestD = -1
    for (const [i, p] of pool.entries()) {
      if (taken.has(i)) continue
      minDist[i] = Math.min(minDist[i] ?? Infinity, planDistance(added, p))
      const d = minDist[i] ?? 0
      if (d > bestD) {
        bestD = d
        bestI = i
      }
    }
    if (bestI < 0) break
    next = bestI
  }
  return chosen.sort((a, b) => a - b).flatMap((i) => (pool[i] ? [pool[i]] : []))
}

/**
 * key から案を再構築する（URL 共有用）。`r-<条件>-<seed>-<t>` は新エンジンの1試行から組み直す（条件が cfg と違う・その試行が棄却されるときは null）。
 * 旧エンジン（GEN_VERSION 15 以前）の key は再構築しない（null）。旧版の共有 URL は版違いで入口（hash.ts）が捨て、
 * 旧お気に入りは保存済みの案そのものを表示するので、この経路に旧 key は来ない
 */
export function planFromKey(cfg: PlanConfig, key: unknown): ScoredPlan | null {
  const rk = parseRandomKey(key)
  if (!rk || rk.token !== randomCfgToken(cfg)) return null
  const r = runTrial(cfg, rk.seed, rk.t)
  return r.plan ? scoredPlan(r.plan) : null
}
