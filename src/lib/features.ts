import type { FeatureKey } from '../core/types'

export const FEATURES: { key: FeatureKey; label: string; noRandom?: true }[] = [
  { key: 'kitchenFace', label: '対面キッチン' },
  { key: 'doma', label: '土間' },
  { key: 'study', label: '書斎' },
  { key: 'wic', label: 'ウォークインクローゼット' },
  { key: 'pantry', label: 'パントリー' },
  { key: 'void', label: '吹き抜け' },
  { key: 'washitsu', label: '和室' },
  { key: 'laundry', label: 'ランドリー室' },
  // 間取りの形を強く固定するので、おまかせ条件では選ばない（R-INFEAS-07）
  { key: 'livingStair', label: 'リビング階段', noRandom: true },
  { key: 'kaiyu', label: '回遊動線', noRandom: true },
  // おまかせ条件では選ばない（R-INFEAS-07）。0案になる条件がある（総二階30坪など）ので試行が無駄になりやすく、抽選対象に加えると乱数の列が変わって既存のおまかせ結果も変わってしまうため
  { key: 'shoeCloak', label: 'シューズクローク', noRandom: true },
]

export const ALL_FEATURE_KEYS: FeatureKey[] = FEATURES.map((f) => f.key)

/** おまかせ条件が選んでよいキー */
export const RANDOM_FEATURE_KEYS: FeatureKey[] = FEATURES.filter((f) => !f.noRandom).map((f) => f.key)
