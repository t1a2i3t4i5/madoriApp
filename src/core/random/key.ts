import type { PlanConfig } from '../types'
import { isPartial } from '../types'

/**
 * 新エンジンの planKey（R-COMPAT-21）: `r-<条件>-<seed>-<t>`。先頭の `r-` で旧エンジンの key（数字で始まる。R-COMPAT-06）と区別する。
 * 条件は試行の結果に効くものだけ（面積・階数・個室数・こだわり・部分二階。駐車・庭は効かない）:
 * `<area>.<floors>.<rooms>.<こだわりをソートして + で連結。なければ _>[.p]`。文字列の細部は［暫定］。
 */
export type RandomPlanKey = `r-${string}`

export interface RandomKeyParts {
  token: string
  seed: number
  t: number
}

const RANDOM_KEY_RE = /^r-(\d{1,2}\.[12]\.[0-9]\.[A-Za-z+_]+(?:\.p)?)-(-?\d{1,16})-(\d{1,9})$/

/** 条件の識別部分。こだわりの並びは無視する。平屋では story を無視する（isPartial に従う） */
export function randomCfgToken(cfg: PlanConfig): string {
  const feats = [...cfg.feats].sort().join('+') || '_'
  return `${cfg.area}.${cfg.floors}.${cfg.rooms}.${feats}${isPartial(cfg) ? '.p' : ''}`
}

export function randomKey(cfg: PlanConfig, seed: number, t: number): RandomPlanKey {
  return `r-${randomCfgToken(cfg)}-${seed}-${t}`
}

/** 形式だけを確かめて分解する。seed は安全整数、t は 0 以上の整数でなければ null */
export function parseRandomKey(s: unknown): RandomKeyParts | null {
  if (typeof s !== 'string') return null
  const m = RANDOM_KEY_RE.exec(s)
  if (!m) return null
  const seed = Number(m[2])
  const t = Number(m[3])
  if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(t)) return null
  return { token: m[1] as string, seed, t }
}

export const isRandomKey = (s: unknown): s is RandomPlanKey => parseRandomKey(s) !== null
