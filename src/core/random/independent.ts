/**
 * 新エンジンのハード制約（R-EVAL-25）の独立検証（R-VERIFY-22。テスト用）。
 * 生成側の検証（check.ts の floorViolations）とは別に、セル塗り・素朴な座標比較で書く。
 * 現行の独立検証（testing.ts の independentViolations）から、帯構造を前提にしたホール規則（帯のホールは1個・長さ4）だけを外し、
 * 新方式で足す制約（ホール片なし・キッチンと LDK の隣接・こだわりの必須化・玄関の形）を足した版。
 */
import type { Plan, PlanConfig, Room } from '../types'
import { isKaiyuCfg, isLivingStairCfg, isShoeCloakCfg } from '../types'
import { computeDoors } from '../derive'
import {
  defined, doorPartnerViolations, guardViolationsIndependent, houseworkLoopIndependent, independentViolations, livingStairViolations,
  scDoorViolations, sharesEdge, shoeCloakViolations, stairDoorViolations,
} from '../testing'

/** 現行の独立検証のうち、新方式で使わないホール規則（R-SPACE-57）の違反メッセージ */
const OLD_HALL_RULE = /ホールが \d+ 個|ホールの長さ/

const doorsOf = (rooms: Room[]) => computeDoors(rooms)

/** 到達可能性の独立版: 玄関（なければ土間・階段）から、ドア・開口をたどって全室（吹抜を除く）に着けるか */
function unreachable(plan: Plan): string[] {
  const out: string[] = []
  for (const fl of plan.floors) {
    const ds = doorsOf(fl.rooms)
    const start = fl.rooms.find((r) => r.type === 'entry') ?? fl.rooms.find((r) => r.type === 'doma') ?? fl.rooms.find((r) => r.type === 'stair')
    if (!start) {
      out.push(`${fl.label} 起点がない`)
      continue
    }
    const seen = new Set<Room>([start])
    for (let grew = true; grew;) {
      grew = false
      for (const d of ds) {
        if (seen.has(d.a) !== seen.has(d.b)) {
          seen.add(d.a)
          seen.add(d.b)
          grew = true
        }
      }
    }
    for (const r of fl.rooms) if (r.type !== 'void' && !seen.has(r)) out.push(`${fl.label} ${r.name} に到達できない`)
  }
  return out
}

/** 新方式の独立検証。違反メッセージの配列（提示案はすべて空であること） */
export function randomIndependentViolations(plan: Plan, cfg: PlanConfig): string[] {
  const out = independentViolations(plan).filter((m) => !OLD_HALL_RULE.test(m))
  out.push(...unreachable(plan))
  out.push(...stairDoorViolations(plan, doorsOf), ...guardViolationsIndependent(plan, doorsOf), ...doorPartnerViolations(plan, doorsOf))
  const f1 = plan.floors[0]?.rooms ?? []
  const all = plan.floors.flatMap((f) => f.rooms.map((r) => ({ f, r })))
  for (const { f, r } of all) {
    // ホール片なし（R-SPACE-57）: ホールの矩形1つの面積が 2 以下のものがない
    if (r.type === 'hall' && r.w * r.h <= 2) out.push(`${f.label} ホール片（面積 ${r.w * r.h}）`)
    // 玄関の形（R-SPACE-59）
    if (r.type === 'entry' || r.type === 'doma') {
      if (r.w < 4 || r.h > 5 || Math.max(r.w, r.h) > 1.5 * Math.min(r.w, r.h)) out.push(`${f.label} ${r.name} が玄関の形を外れている (${r.w}x${r.h})`)
    }
    // 最低面積（ホール・吹抜を除く）
    if (r.type !== 'hall' && r.type !== 'void' && r.w * r.h < r.minArea - 1) out.push(`${f.label} ${r.name} が最低面積未満`)
  }
  // キッチンと LDK の隣接（R-SPACE-58）
  for (const f of plan.floors) {
    const ldk = f.rooms.find((r) => r.type === 'ldk')
    const k = f.rooms.find((r) => r.type === 'kitchen')
    if (k && (!ldk || !sharesEdge(k, ldk))) out.push(`${f.label} キッチンが LDK と辺を共有していない`)
  }
  // こだわりの必須化（R-PROG-18）
  const count = (t: Room['type']) => all.filter(({ r }) => r.type === t).length
  const has = (k: PlanConfig['feats'][number]) => cfg.feats.includes(k)
  const need: [boolean, Room['type'], string][] = [
    [has('doma'), 'doma', '土間'], [has('study'), 'study', '書斎'], [has('wic'), 'wic', 'WIC'], [has('pantry'), 'pantry', 'パントリー'],
    [has('laundry'), 'laundry', 'ランドリー'], [has('washitsu'), 'washitsu', '和室'], [has('void'), 'void', '吹抜'],
  ]
  for (const [on, t, label] of need) if (count(t) !== (on ? 1 : 0)) out.push(`${label}が ${count(t)} 個（選択は ${on ? 'あり' : 'なし'}）`)
  if (count('kitchen') !== (has('kitchenFace') ? 0 : 1)) out.push('キッチンの数が対面キッチンの選択と合わない')
  const pantry = all.find(({ r }) => r.type === 'pantry')
  if (pantry && !all.some(({ f, r }) => f === pantry.f && (r.type === 'kitchen' || r.type === 'ldk') && sharesEdge(pantry.r, r))) out.push('パントリーがキッチン（対面ならLDK）と辺を共有していない')
  const doma = f1.find((r) => r.type === 'doma')
  const entry = f1.find((r) => r.type === 'entry')
  if (doma && (!entry || !sharesEdge(doma, entry))) out.push('土間が玄関と辺を共有していない')
  const wic = all.find(({ r }) => r.type === 'wic')
  if (wic && !all.some(({ f, r }) => f === wic.f && r.type === 'master' && sharesEdge(wic.r, r))) out.push('WIC が主寝室と辺を共有していない')
  if (has('void')) {
    const ldk = f1.find((r) => r.type === 'ldk')
    const vd = plan.floors[1]?.rooms.find((r) => r.type === 'void')
    if (!ldk || !vd) out.push('吹抜が LDK の直上にない')
  }
  if (isShoeCloakCfg(cfg)) out.push(...shoeCloakViolations(plan), ...scDoorViolations(plan, doorsOf))
  else if (plan.shoeCloak || all.some(({ r }) => r.type === 'store' && r.name === 'SC')) out.push('選ばないのに SC か印がある')
  if (isLivingStairCfg(cfg)) out.push(...livingStairViolations(plan))
  else if (plan.livingStair) out.push('選ばないのにリビング階段の印がある')
  if (isKaiyuCfg(cfg) && !houseworkLoopIndependent(plan, doorsOf)) out.push('家事回遊がない')
  if (!isKaiyuCfg(cfg) && plan.kaiyu) out.push('選ばないのに回遊動線の印がある')
  defined(plan.floors[0], '1F')
  return out
}
