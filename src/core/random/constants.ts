/**
 * 新エンジン（ランダム配置＋吸収修復）の調整値。実測で調整できるよう、ここにまとめる（R-GEN-17 の値は［暫定］）。
 * 値を変えると同じ (cfg, seed, t) から別の案が出るので、本番につなぐ後は GEN_VERSION を上げる（R-COMPAT-22）。
 */

/** 打ち切り（件数ベース。時間で切らない。R-GEN-17）。階数で変える */
export interface Cutoff {
  /** 試行の上限（試行番号 0 .. maxTrials-1） */
  maxTrials: number
  /** 検証を通った試行（重複除去の前）がこの件数に達したら打ち切る */
  maxValid: number
}

/**
 * 実測（PR3）による確定: 2階建ての試行上限は設計書の暫定 10,000 でなく 5,000。総二階・部分二階とも、5,000 と 10,000 で3案がそろう条件の数が同じ
 * （総二階 13/24 → 13/24、部分二階 15/20 → 15/20。1案以上は部分二階で +1 のみ）で、部分二階は 10,000 だと 1 seed 4.5〜6 秒かかる（5,000 なら約半分）ため。
 * 上の値は PR3 の時点。階段を板の端に結びつけ（R-SPACE-60）・玄関と SC を修復で動かさない（R-EVAL-25）変更の後の 5,000（seed 1）の実測は、
 * 3案がそろう条件 平屋 21/24・総二階 13/24・部分二階 14/20（変更の前は 21・13・15）。10,000 の測り直しはしていない（5,000 で足りる判断は変えない）。
 * 1条件の平均時間は 平屋 約1.1秒・総二階 約0.95秒・部分二階 約1.5秒（最大 3.7秒）で、変更の前と同じ。
 */
export const CUTOFF: Readonly<{ single: Cutoff; double: Cutoff }> = Object.freeze({
  single: Object.freeze({ maxTrials: 5000, maxValid: 300 }),
  double: Object.freeze({ maxTrials: 5000, maxValid: 300 }),
})

/** 1部屋の大きさと位置を引き直す最大回数 */
export const SIZE_ATTEMPTS = 40

/** 部屋の面積を引く上限: 最小面積 + (目標 − 最小) × この比（最大面積で頭打ち）。R-SPACE-55 の［暫定］ */
export const TARGET_BIAS = 0.8

/** 外形の面積許容: 目標（セル）からの相対差 */
export const FOOTPRINT_TOL = 0.05

/** 階段（4×5 / 4×6 の折り返し。両階で同じ矩形）と、口の前に空ける高さ */
export const STAIR_W = 4
export const STAIR_HS = [5, 6] as const
export const MOUTH_D = 2

/** 吹抜の矩形（2F。LDK の範囲内。R-PROG-17。［暫定］） */
export const VOID_W: readonly [number, number] = [5, 8]
export const VOID_D: readonly [number, number] = [4, 7]

/** シューズクロークの寸法（2〜3 × 3〜5。R-PROG-17。［暫定］） */
export const SC_SHORT: readonly [number, number] = [2, 3]
export const SC_LONG: readonly [number, number] = [3, 5]

/** 玄関・土間の縦横比の上限（R-SPACE-59） */
export const ENTRY_MAX_RATIO = 1.5

/** 吸収修復: 1階分で吸収を試す最大反復、違反が残る階を見切る反復、1回の検証にまとめる拡張の数 */
export const ABSORB_ITER = 60
export const FIX_BUDGET = 6
export const BATCH = 3

/** 個室のクローゼットの厚さと、切り出せる辺の長さの範囲（slicing.ts と同じ見た目: 厚さ 2、長さ 4〜8） */
export const CLOSET_DEPTH = 2
export const CLOSET_LEN: readonly [number, number] = [4, 8]
