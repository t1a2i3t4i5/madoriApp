/** 提示案の全個室収納率・個室付属率・納戸を含む案の率・収納率の中央値（計測用）。npx vite-node scripts/closetrate.ts [seed=1] */
import type { PlanConfig } from '../src/core/types'
import { generateRandom } from '../src/core/random/engine'
import { privateStorageCount, storageRatio } from '../src/core/closets'
const seed = Number(process.argv[2] ?? 1)
const base = { parking: 2, garden: 1 }
const sets: Record<string, PlanConfig[]> = { double: [], partial: [], single: [] }
for (const area of [23, 26, 30, 36, 40]) for (const rooms of [2, 3, 4, 5]) sets.double!.push({ ...base, area, floors: 2, rooms, feats: [] })
for (const area of [28, 32, 36, 40]) for (const rooms of [2, 3, 4, 5]) sets.partial!.push({ ...base, area, floors: 2, rooms, feats: [], story: 'partial' })
for (const area of [23, 26, 30, 36, 40]) for (const rooms of [2, 3, 4, 5]) sets.single!.push({ ...base, area, floors: 1, rooms, feats: [] })
for (const [s, cfgs] of Object.entries(sets)) {
  let n = 0, all = 0, w = 0, tot = 0, nando = 0
  const ratios: number[] = []
  for (const c of cfgs) {
    const r = generateRandom(c, seed).plans
    if (r.length !== 3) continue
    for (const p of r) {
      n++
      const k = privateStorageCount(p)
      w += k.with; tot += k.total
      if (k.with === k.total) all++
      if (p.floors.some((f) => f.rooms.some((x) => x.type === 'store' && !x.of))) nando++
      ratios.push(storageRatio(p))
    }
  }
  ratios.sort((a, b) => a - b)
  console.log(s, 'plans', n, '全個室収納', (all / n * 100).toFixed(1) + '%', '個室付属', (w / tot * 100).toFixed(1) + '%', '納戸あり', (nando / n * 100).toFixed(1) + '%', '収納率中央値', ((ratios[Math.floor(n / 2)] ?? 0) * 100).toFixed(1) + '%')
}
