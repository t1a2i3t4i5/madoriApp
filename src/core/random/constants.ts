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

/**
 * PR4 の品質改善の調整値（seed 1〜3 の計測で確定。GEN_VERSION 15 の本番とは別。値を変えると同じ (cfg, seed, t) から別の案が出る）。
 *
 * 位置の引き方（place.ts）: 候補位置の重み = exp(CONTACT_BIAS × 接触率 + ALIGN_BIAS × 1F の壁との一致率 + FLUSH_BIAS × ぴったり接する辺の数)。
 *   接触率 = 部屋の外周のうち、既に置いた部屋・予約・板の外に接する割合（隙間を作りにくくする）。
 *   一致率（2F だけ）= 外周のうち、1F の部屋の辺（壁）の真上に乗る割合。
 *   辺の数 = 外側がすべて塞がっている辺（既存の部屋・予約・板の外）の数（0〜4）。
 */
export const CONTACT_BIAS = 1
export const ALIGN_BIAS = 40
export const FLUSH_BIAS = 2

/** 圧縮フェーズ（repair.ts）: 反復の上限と、短辺 2 以下のホールの面積の重み（費用 = ホール面積 + 重み × 細いホールの面積） */
export const COMPACT_ITER = 12
export const THIN_HALL_W = 1

/**
 * ホール片の収納化（repair.ts）: 余りのホールを、収納のない個室のクローゼット（奥行 2・長さ 4〜8）か、持ち主のない納戸（面積 6〜16）にする。
 * 面積 16 を超えるホールは角から納戸の大きさを切り出す。1 階分に作る納戸の上限は STORE_MAX
 */
export const STORE_MAX = 2
/** 収納化を行う条件: その階のホールが、階段の口 + 床面積のこの比を超える（0 なら常に試す） */
export const STORE_EXCESS = 0.06

/** 直下率（chokka.ts の chokkaRate）がこれ未満の 2 階建ての試行は候補にしない（生成側の絞り込み。採点・ハード制約ではない） */
export const CHOKKA_MIN = 0.4

/** 実験値の置き場（env で上書きできる。計測用。確定した値は既定値） */
const envNum = (k: string, d: number) => (typeof process !== 'undefined' && process.env[k] !== undefined ? Number(process.env[k]) : d)
/** 居室（HABITABLE）を板の角（南北と東西の外壁の両方に接する位置）に寄せる重み。exp(CORNER_BIAS × 角)。0 で無効（二面採光のため） */
export const CORNER_BIAS = envNum('CORNER', 2)
/** 板の余裕に応じて部屋の面積の上限を最大面積の側へ寄せる強さ（place.ts の drawSize）。0 で無効 */
export const ADAPT_GROW = envNum('ADAPT', 2)
