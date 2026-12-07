import type { Alt, FeatureKey, PlanConfig } from '../types'
import { isPartial } from '../types'
import { generateRandom, generateRandomCached } from './engine'
import { feasibility, zeroReason } from './feasibility'

/**
 * 新エンジンの0案・3案未満の診断（R-INFEAS-14〜18）。
 * - 判定は固定の seed（DIAG_SEED = 1）で行い、表示中の seed と切り離す（R-INFEAS-15）
 * - 理由は面積の計算から決定的に作る（zeroReason。R-INFEAS-18）。1〜2案のときは案の少なさを書く
 * - 代替案は、固定 seed で実際に生成し直して3案が出たものだけを最大3件（R-INFEAS-14）。1変更で出ないときだけ2変更の組合せ。
 *   確認の再生成は本体と同じ打ち切り（試行を減らさない）
 */
export const DIAG_SEED = 1
export const DIAG_MAX_ALTS = 3

export interface Diagnosis {
  reason: string
  alts: Alt[]
  /** 固定 seed での提示案の数（表示中の seed の件数ではない）。3 なら「この seed だけ3案未満」 */
  fixedCount: number
}

/** 1〜2案だけのときの理由 */
export function fewReason(count: number): string {
  return `条件に合う案が全${count}案しかなく、顔ぶれの違う3案を選べませんでした。`
}

const SEED_ONLY_REASON = 'この条件は成り立ちますが、この seed では3案そろいませんでした。'

/**
 * 画面に出す理由文。表示中の seed の生成結果（案の数 shownPlans・有効候補の数 shownCandidates）に合わせる。
 * 診断（diagnoseEmpty）は固定 seed の結果なので、件数の食い違う文を出さないように理由だけここで作る。
 */
export function shownReason(cfg: PlanConfig, d: Diagnosis, shownPlans: number, shownCandidates: number): string {
  if (d.fixedCount >= 3) return SEED_ONLY_REASON
  if (shownPlans === 0) return zeroReason(cfg)
  return shownCandidates > 0 && shownCandidates < 3 ? fewReason(shownCandidates) : `この seed では顔ぶれの違う3案を選べませんでした。`
}

const DROP_LABEL: Partial<Record<FeatureKey, string>> = {
  shoeCloak: 'シューズクロークを外す',
  livingStair: 'リビング階段を外す',
  kaiyu: '回遊動線を外す',
  void: '吹抜を外す',
  doma: '土間を外す',
  washitsu: '和室を外す',
  pantry: 'パントリーを外す',
  laundry: 'ランドリーを外す',
  study: '書斎を外す',
  wic: 'WICを外す',
}
/** こだわりを外す順（間取りの形を固定するものが先） */
const DROP_ORDER: FeatureKey[] = ['shoeCloak', 'livingStair', 'kaiyu', 'void', 'doma', 'washitsu', 'laundry', 'pantry', 'study', 'wic']

/** 代替案の候補（R-INFEAS-14 の順: こだわりを1つ外す → 個室を1減らす → 延床を増やす → 階数を変える）。部分二階は総二階を先頭（R-INFEAS-05）、吹抜は2番目（R-INFEAS-06） */
export function altCandidates(cfg: PlanConfig): Alt[] {
  const has = (k: FeatureKey) => cfg.feats.includes(k)
  const without = (k: FeatureKey) => cfg.feats.filter((f) => f !== k)
  const out: Alt[] = []
  const drop = (k: FeatureKey) => {
    const label = DROP_LABEL[k]
    if (has(k) && label) out.push({ label, patch: { feats: without(k) } })
  }
  if (isPartial(cfg)) out.push({ label: '総二階にする', patch: { story: 'full' } })
  const voidFirst = isPartial(cfg) && has('void')
  if (voidFirst) drop('void')
  for (const k of DROP_ORDER) if (!(voidFirst && k === 'void')) drop(k)
  if (cfg.rooms > 2) out.push({ label: `個室を${cfg.rooms - 1}室にする`, patch: { rooms: cfg.rooms - 1 } })
  for (const d of [2, 4]) if (cfg.area + d <= 40) out.push({ label: `延床を${cfg.area + d}坪にする`, patch: { area: cfg.area + d } })
  if (cfg.floors === 1) out.push({ label: '2階建てにする', patch: { floors: 2 } })
  else out.push({ label: '平屋にする', patch: { floors: 1, feats: cfg.feats.filter((f) => f !== 'void' && f !== 'livingStair') } })
  if (!has('kitchenFace')) out.push({ label: '対面キッチンにする', patch: { feats: [...cfg.feats, 'kitchenFace'] } })
  return out
}

/** 2変更の組合せ（同じ項目どうし・同じこだわりの重複は除く）。候補の順 */
function pairAlts(candidates: readonly Alt[]): Alt[] {
  const pairs: Alt[] = []
  for (const [i, a] of candidates.entries()) {
    for (const b of candidates.slice(i + 1)) {
      if (a.patch.area !== undefined && b.patch.area !== undefined) continue
      if (a.patch.rooms !== undefined && b.patch.rooms !== undefined) continue
      if (a.patch.floors !== undefined && b.patch.floors !== undefined) continue
      // feats は両方が外した集合にする（吹抜を外す＋土間を外す など）。片方が足す（対面キッチン）ときは組まない
      const feats = a.patch.feats && b.patch.feats ? a.patch.feats.filter((f) => b.patch.feats?.includes(f)) : (b.patch.feats ?? a.patch.feats)
      pairs.push({ label: `${a.label}＋${b.label}`, patch: { ...a.patch, ...b.patch, ...(feats ? { feats } : {}) } })
    }
  }
  return pairs
}

/** 固定 seed で3案が出る条件か（実現可能性を通るものだけ生成する） */
function worksAt(cfg: PlanConfig, patch: Partial<PlanConfig>): boolean {
  const patched: PlanConfig = { ...cfg, feats: [...cfg.feats], ...patch }
  return feasibility(patched).ok && generateRandom(patched, DIAG_SEED).plans.length === 3
}

/** 診断の本体（Worker で動かす。0案なら数秒かかる）。代替の確認は generateRandom（メモを介さない）で行う */
export function diagnoseEmpty(cfg: PlanConfig, onAlt?: (alt: Alt) => void): Diagnosis {
  const base = generateRandomCached(cfg, DIAG_SEED)
  const fixedCount = base.plans.length
  const count = base.candidates.length
  const alts: Alt[] = []
  // 固定 seed で3案が出る条件は、この seed だけが3案未満。確かめた seed（DIAG_SEED）へ飛ぶ案だけを出す（patch は空。App の applyAlt が seed を DIAG_SEED にする）
  if (fixedCount >= 3) {
    return { reason: SEED_ONLY_REASON, alts: [{ label: `3案が出る seed（${DIAG_SEED}）で開く`, patch: {} }], fixedCount }
  }
  const candidates = altCandidates(cfg)
  const take = (list: readonly Alt[]) => {
    for (const a of list) {
      if (alts.length >= DIAG_MAX_ALTS) break
      if (worksAt(cfg, a.patch)) {
        alts.push(a)
        onAlt?.(a)
      }
    }
  }
  take(candidates)
  if (alts.length === 0) take(pairAlts(candidates))
  return { reason: count > 0 ? fewReason(count) : zeroReason(cfg), alts, fixedCount }
}
