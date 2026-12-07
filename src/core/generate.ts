import { cfgId, isKaiyuCfg, isLivingStairCfg, isPartial, isShoeCloakCfg } from './types'
import type { ArchId, PlanConfig, Plan, ScoredPlan, Variant } from './types'
import { applyVariant, bandsFor, buildPlan, f1MemoKey } from './archetypes'
import type { F1Memo } from './archetypes'
import { withCarveMemo } from './carve'
import { footprintList, footprintPairs } from './slicing'
import { STAIR_HS } from './stair'
import { validateFloor, validatePlan } from './validate'
import { scorePlan } from './score'
import { planSignature } from './diversity'
import { selectPlans } from './select'
import { feasibility } from './random/feasibility'
import { generateRandomCached, type RandomResult } from './random/engine'

export { selectPlans }

/** 生成ロジックのバージョン。アルゴリズムを変えたら上げる（URLハッシュに保存） */
export const GEN_VERSION = 16

/** 外形候補の件数（縦横比 0.62〜1.62 の制限は footprintList 側で不変） */
export const FOOTPRINT_LIMIT = 10

/** スコア付きの案にする（sig は左右反転の重複検出用） */
export function scored(plan: Plan): ScoredPlan {
  return { ...plan, score: scorePlan(plan), sig: planSignature(plan, false), sigM: planSignature(plan, true) }
}

/**
 * 変種の列挙順（正規形が先頭）: stairEnd → rev（1F北が最上位ビット）→ bedShift → クローゼットのモード（弱 → 強）→ 北帯の高さ hN（2階建てのみ。GEN_VERSION 6）。
 * リビング階段を選んだ条件は、この列の全体を SC なし → あり の順に2回並べる（最も外側の軸。GEN_VERSION 11）。
 * 回遊動線だけを選んだ条件は、同じように端寄せ なし → あり の順に2回並べる（GEN_VERSION 12。リビング階段と両方なら端寄せは振らない）。
 * シューズクロークを選んだ条件は、SC ありの変種だけを並べる（SC なしは作らない。GEN_VERSION 13）。リビング階段と両方なら SC ありの1回分、
 * 回遊動線と両方なら SC ありの列に端寄せ なし → あり を掛ける
 */
const STAIR_ENDS: Variant['stairEnd'][] = ['E', 'W']
const BED_SHIFTS: Variant['bedShift'][] = [0, 1, 2, -1]

function variantsFor(cfg: PlanConfig): Variant[] {
  const out: Variant[] = []
  // 平屋は 2F・階段・個室配分に関係する項目を振らない（buildPlan も正規形以外を棄却する）
  const ends = cfg.floors === 1 ? STAIR_ENDS.slice(0, 1) : STAIR_ENDS
  const shifts = cfg.floors === 1 ? BED_SHIFTS.slice(0, 1) : BED_SHIFTS
  const revCount = cfg.floors === 1 ? 4 : 16
  for (const stairEnd of ends) {
    for (let m = 0; m < revCount; m++) {
      // 平屋は 1F北・1F南だけを振る（m の下位2ビット）。2階建ては4帯すべて
      const rev: Variant['rev'] =
        cfg.floors === 1
          ? [(m & 2) !== 0, (m & 1) !== 0, false, false]
          : [(m & 8) !== 0, (m & 4) !== 0, (m & 2) !== 0, (m & 1) !== 0]
      // クローゼットのモード（弱 → 強）は最内側の軸。同じ部屋配置になった案は重複除去で先着（弱）が残る
      for (const bedShift of shifts) {
        for (const closet of [undefined, 'hard'] as const) {
          // 2階建ては、北帯の高さ（= 階段の長さ）を両階で共通にして 5・6 を振る。平屋は階段がないので振らない
          for (const hN of cfg.floors === 1 ? [undefined] : STAIR_HS) {
            out.push({ stairEnd, rev, bedShift, ...(closet ? { closet } : {}), ...(hN ? { hN } : {}) })
          }
        }
      }
    }
  }
  const withSc = () => out.map((v): Variant => ({ ...v, sc: true }))
  const shoes = isShoeCloakCfg(cfg)
  if (isLivingStairCfg(cfg)) return shoes ? withSc() : [...out, ...withSc()]
  const base = shoes ? withSc() : out
  return isKaiyuCfg(cfg) ? [...base, ...base.map((v): Variant => ({ ...v, endAlign: true }))] : base
}

/**
 * arch の変種のうち、適用後の帯構成（両階）が正規形の列挙順で先に出たものと同一になるものを省く。
 * 動かせるユニットが1つ以下の帯での rev など、結果が変わらない変種は buildPlan まで回しても
 * 同一の案（同じ sig）になって重複除去で捨てられるだけなので、列挙前に落としてプール構築を速くする。
 * 先着を残すので、プールの中身・順序は変わらない（golden-fixture が検証）。
 */
function distinctVariants(cfg: PlanConfig, arch: ArchId, variants: Variant[]): Variant[] {
  const hasVoid = cfg.feats.indexOf('void') >= 0
  const base = [bandsFor(cfg, arch, 1), cfg.floors === 2 ? bandsFor(cfg, arch, 2) : null]
  const seen = new Set<string>()
  const out: Variant[] = []
  // クローゼットを切り出す個室セルが1つもない構成では、強モードは弱モードと同じ案になるので省く
  const hasClosetCell = base.some((b) => b?.some((band) => band.cells.some((c) => c.closet)))
  for (const v of variants) {
    if (v.closet && !hasClosetCell) continue
    const key = JSON.stringify([
      v.closet ?? '',
      v.hN ?? '',
      ...base.map((b, i) => (b ? applyVariant(b, i + 1, v, hasVoid, isLivingStairCfg(cfg)) : null)),
    ])
    if (seen.has(key)) continue
    seen.add(key)
    out.push(v)
  }
  return out
}

const POOL_CACHE_MAX = 8
const poolCache = new Map<string, readonly ScoredPlan[]>()

/**
 * 先着順に、sig または sigM（左右反転）が既出の案を除く。
 * 注: 現行の実データでは「反転のみが違う重複」が0件で、この除去は発動しない。
 * 発動条件は合成データのテスト（generate.test.ts）で検証している。
 */
export function dedupeBySig(plans: readonly ScoredPlan[]): ScoredPlan[] {
  const seen = new Set<string>()
  const out: ScoredPlan[] = []
  for (const sp of plans) {
    if (seen.has(sp.sig)) continue
    seen.add(sp.sig)
    seen.add(sp.sigM)
    out.push(sp)
  }
  return out
}

/** プール構築の作業量（テスト用。時間でなく回数で性能の退行を見る） */
export interface PoolStats {
  /** buildPlan の呼び出し回数 */
  assembled: number
  /** 1F の割り付けを実際に行った回数（メモのミスの数。部分二階のみ） */
  f1Layouts: number
  /** 1F の検証を実際に行った回数（部分二階のみ） */
  f1Validations: number
}

/** 提示する案の数。候補プールがこれに満たない条件は、玄関の規則を戻して作り直す */
const PLAN_COUNT = 3

/**
 * 候補の組み立て（キャッシュを介さない）。candidatePool と診断（キャッシュを汚さない用途）が使う。
 * 条件単位のフォールバック（R-SPACE-53。GEN_VERSION 14）: 玄関の形の規則で組んだプール（重複除去の後）が3件に満たない条件だけ、
 * プール全体を以前の玄関の規則（Variant.oldEntry）で作り直す。判定はプールの件数だけで行い、seed に依存しない。
 * 診断専用の diag は、0案の条件（フォールバック後）の原因を調べるものなので、以前の玄関の規則だけで組む
 */
function buildPool(cfg: PlanConfig, stats?: PoolStats, diag?: { ignoreStairUnify: true }): readonly ScoredPlan[] {
  return withCarveMemo(() => {
    if (!diag) {
      const pool = buildPoolBody(cfg, variantsFor(cfg), stats)
      if (pool.length >= PLAN_COUNT) return pool
    }
    return buildPoolBody(cfg, variantsFor(cfg).map((v): Variant => ({ ...v, oldEntry: true })), stats, diag)
  })
}

function buildPoolBody(cfg: PlanConfig, allVariants: Variant[], stats?: PoolStats, diag?: { ignoreStairUnify: true }): readonly ScoredPlan[] {
  const archs: ArchId[] = cfg.floors === 1 ? [0, 1] : [0, 1, 2]
  const built: ScoredPlan[] = []
  const partial = isPartial(cfg)
  // 1F は (arch, 1Fの板, stairEnd, rev[0], rev[1], hN) で決まるので、割り付けを使い回す。検証の使い回しは部分二階のみ（総二階は plan 全体を検証する）
  const memo: F1Memo = new Map()
  const f1Valid = new Map<string, boolean>()
  const shapes: { W: number; H: number; W2?: number; H2?: number }[] = partial
    ? footprintPairs(cfg.area * 16)
    : footprintList((cfg.area * 16) / cfg.floors, FOOTPRINT_LIMIT)
  for (const arch of archs) {
    // 診断専用（階段の上下一致を外す）では hN は効かないので、hN = 6 の変種は省く（hN = 5 と同じ案になる）
    const variants = distinctVariants(cfg, arch, allVariants).filter((v) => !diag || v.hN !== 6)
    for (const fp of shapes) {
      for (const variant of variants) {
        if (stats) stats.assembled++
        const plan = buildPlan(cfg, arch, fp, variant, memo, diag)
        if (!plan) continue
        if (partial) {
          const key = f1MemoKey(cfg, arch, fp.W, fp.H, variant)
          let ok = f1Valid.get(key)
          if (ok === undefined) {
            if (stats) stats.f1Validations++
            ok = validateFloor(plan, 0)
            f1Valid.set(key, ok)
          }
          if (!ok || !validateFloor(plan, 1)) continue
        } else if (!validatePlan(plan)) continue
        built.push(scored(plan))
      }
    }
  }
  if (stats) stats.f1Layouts += memo.size
  return dedupeBySig(built).sort((a, b) => b.score.total - a.score.total)
}

/**
 * 診断専用: 階段を上下で同じ形にする制約（北帯の高さ hN の共通化。GEN_VERSION 6）を外したときの候補プールの件数（キャッシュを介さない）。
 * 0 でないのに通常のプールが空なら、0案の原因は階段（program.ts の emptyReason が使う）。生成では使わない
 */
export function poolSizeWithoutStairUnify(cfg: PlanConfig): number {
  return buildPool(cfg, undefined, { ignoreStairUnify: true }).length
}

/** プール構築を（キャッシュを介さず）1回行い、作業量を返す。テスト用 */
export function poolBuildStats(cfg: PlanConfig): PoolStats & { poolSize: number } {
  const stats: PoolStats = { assembled: 0, f1Layouts: 0, f1Validations: 0 }
  const pool = buildPool(cfg, stats)
  return { ...stats, poolSize: pool.length }
}

/**
 * 候補プール: seed と無関係に、アーキタイプ × 外形（総二階・平屋は上位10件、部分二階は footprintPairs の12組）× 変種を決まった順に全部組み立て、
 * 検証・スコアして、左右反転を含む重複（sig / sigM）は先着を残し、スコア降順（安定ソート）で返す。
 * cfg ごとにメモ化する（最大8件）。
 *
 * 注意: readonly は配列レベルだけ（push などは型で防ぐが、中の ScoredPlan は freeze していない）。
 * 返った案のオブジェクトを書き換えるとキャッシュを汚すので、触るなら複製すること
 * （深い freeze は挙動リスクがあるため入れていない）。
 */
export function candidatePool(cfg: PlanConfig): readonly ScoredPlan[] {
  const id = cfgId(cfg)
  const hit = poolCache.get(id)
  if (hit) return hit
  const pool = buildPool(cfg)
  if (poolCache.size >= POOL_CACHE_MAX) {
    const oldest = poolCache.keys().next().value
    if (oldest !== undefined) poolCache.delete(oldest)
  }
  poolCache.set(id, pool)
  return pool
}

/**
 * generatePlans と同じ結果を、プールのキャッシュを介さずに返す。
 * 診断（diagnoseEmpty）が代替条件を何件も試すときに、現在の条件のプールをキャッシュから追い出さないために使う。
 */
export function generatePlansUncached(cfg: PlanConfig, seed: number): ScoredPlan[] {
  const id = cfgId(cfg)
  return selectPlans(poolCache.get(id) ?? buildPool(cfg), seed)
}

/** 旧エンジン（帯・アーキタイプ。PR7 で削除）のパイプライン: 候補プール（seed 非依存）→ seed による多様性つき選抜で最大3案 */
export function generatePlansLegacy(cfg: PlanConfig, seed: number): ScoredPlan[] {
  return selectPlans(candidatePool(cfg), seed)
}

/**
 * 本番のパイプライン（GEN_VERSION 16 から。全形が新エンジン）: seed ごとに候補を作り（試行ごとの独立乱数・修復・検証・採点）、
 * seed による多様性つき選抜で最大3案。実現可能性（面積の計算と組合せ規則）を通らない条件は0案（平屋の吹抜・リビング階段は新エンジンが無視してしまうので入口で弾く。R-INFEAS-13）。
 * 提示案は Plan.trial を持つ。同じ条件・seed の再要求はメモ（generateRandomCached）
 */
export function generatePlans(cfg: PlanConfig, seed: number): ScoredPlan[] {
  return generateWithStats(cfg, seed)?.plans ?? []
}

/** generatePlans と同じ結果と、有効な候補（重複除去の後）の全体。実現可能でない条件は null。Worker の応答（poolCount）とギャラリーが使う */
export function generateWithStats(cfg: PlanConfig, seed: number): RandomResult | null {
  return feasibility(cfg).ok ? generateRandomCached(cfg, seed) : null
}

/** 有効な候補（重複除去の後。スコア降順）。実現可能でない条件は []。計測・fixture 用（旧 candidatePool の新エンジン版。seed ごとに変わる） */
export function candidatesOf(cfg: PlanConfig, seed: number): ScoredPlan[] {
  return generateWithStats(cfg, seed)?.candidates.map((c) => c.plan) ?? []
}
