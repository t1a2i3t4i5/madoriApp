import { mulberry32, type Rng } from '../rng'

/** 53bit までの seed を 32bit に畳む（generate.ts の selectPlans と同じ畳み方） */
export function seed32(seed: number): number {
  return (seed >>> 0) ^ (Math.floor(seed / 2 ** 32) >>> 0)
}

function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/**
 * 試行 t の乱数（R-GEN-15）。seed と t（と用途 stream）だけから作る。ほかの試行が乱数をいくつ使ったかに依らない。
 * stream: 0 = 配置、1 = 修復（配置の乱数の消費量が修復に影響しない）
 */
export function trialRng(seed: number, t: number, stream: 0 | 1 = 0): Rng {
  let h = mix(seed32(seed) ^ 0x9e3779b9)
  h = mix(h ^ Math.imul(t + 1, 0x85ebca6b))
  h = mix(h ^ Math.imul(stream + 1, 0xc2b2ae35))
  return mulberry32(h)
}

export const rint = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1))
export const pick = <T,>(rng: Rng, a: readonly T[]): T | undefined => a[Math.floor(rng() * a.length)]

export function shuffle<T>(rng: Rng, a: readonly T[]): T[] {
  const out = a.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const t = out[i] as T
    out[i] = out[j] as T
    out[j] = t
  }
  return out
}
