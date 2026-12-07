/** 部分二階・総二階の階ごとのホール面積（セル）と板面積の比を、新エンジンと現行で比べる（計測用）。npx vite-node scripts/hallfloor.ts [seed=1] */
import type { Plan, PlanConfig } from '../src/core/types'
import { generatePlans } from '../src/core/generate'
import { generateRandom } from '../src/core/random/engine'
const seed = Number(process.argv[2] ?? 1)
const base = { parking: 2, garden: 1 }
const conds: PlanConfig[] = []
for (const area of [24, 28, 32, 36, 40]) for (const rooms of [2, 3, 4]) conds.push({ ...base, area, floors: 2, rooms, feats: [], story: 'partial' })
const info = (p: Plan) => p.floors.map((f) => {
  const fp = f.fp ?? { W: p.W, H: p.H }
  const hall = f.rooms.filter((r) => r.type === 'hall').reduce((s, r) => s + r.w * r.h, 0)
  const nh = f.rooms.filter((r) => r.type === 'hall').length
  return `${hall}/${fp.W * fp.H}(${nh}個)`
}).join(' ')
for (const c of conds) {
  const n = generateRandom(c, seed).plans
  const o = generatePlans(c, seed)
  console.log(`${c.area}/${c.rooms}`, 'new:', n.map(info).join(' | '), '|| prod:', o.map(info).join(' | '))
}
