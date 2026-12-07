/** 案の ASCII 表示（計測用）。npx vite-node scripts/ascii.ts [area=30] [rooms=3] [seed=1] [partial] */
import type { PlanConfig, Room } from '../src/core/types'
import { generateRandom } from '../src/core/random/engine'
const [, , a = '30', r = '3', s = '1', p] = process.argv
const cfg: PlanConfig = { parking: 2, garden: 1, area: +a, floors: 2, rooms: +r, feats: [], ...(p ? { story: 'partial' as const } : {}) }
const CH: Record<string, string> = { ldk: 'L', kitchen: 'K', hall: '.', stair: 'S', bed: 'b', master: 'M', bath: 'B', wash: 'w', wc: 't', entry: 'E', closet: 'c', store: 's', wic: 'W', doma: 'D', pantry: 'p', study: 'y', laundry: 'l', washitsu: 'J', void: 'V' }
const draw = (rooms: Room[], W: number, H: number) => {
  const g = Array.from({ length: H }, () => Array(W).fill(' '))
  for (const q of rooms) for (let y = q.y; y < q.y + q.h; y++) for (let x = q.x; x < q.x + q.w; x++) g[y]![x] = CH[q.type] ?? '?'
  return g.map((l) => l.join(' ')).join('\n')
}
const res = generateRandom(cfg, +s)
for (const pl of res.plans) {
  console.log(`--- score ${pl.score.total.toFixed(1)} ${pl.W}x${pl.H}`)
  for (const f of pl.floors) console.log(f.label + '\n' + draw(f.rooms, pl.W, pl.H))
}
