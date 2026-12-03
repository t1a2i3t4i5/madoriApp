import type { FloorRect, FloorRules, Plan, Room } from './types'
import { floorRect } from './types'
import { HABITABLE, bandHall, findEntry, minShort } from './rooms'
import { computeDoors, sharedEdge } from './derive'
import { HALL_RULES, guardViolations } from './circulation'
import { stairMouthCovered } from './stair'

/** 外壁に接しているか（採光） */
export function touchesOuterWall(r: { x: number; y: number; w: number; h: number }, rect: FloorRect): boolean {
  return r.x === rect.x || r.y === rect.y || r.x + r.w === rect.x + rect.W || r.y + r.h === rect.y + rect.H
}

/**
 * 水回りの隣接（制約C）の違反を返す（なければ空）。階ごとに、辺共有は sharedEdge と同じ基準（2セル以上）:
 * - 浴室があれば洗面と辺を共有する
 * - ランドリーがあれば洗面と辺を共有する
 * - トイレは、同じ階に浴室・洗面・ランドリーのどれかがあれば、そのいずれかと辺を共有する（なければ満たす）
 * キッチン・パントリーは対象外（南帯と北帯がホール帯で仕切られ、構造的に隣接できないため）
 */
export function wetViolations(rooms: readonly Room[]): string[] {
  const out: string[] = []
  const wash = rooms.find((r) => r.type === 'wash')
  const touches = (a: Room, b: Room | undefined) => b !== undefined && sharedEdge(a, b) !== null
  for (const r of rooms) {
    if (r.type === 'bath' && !touches(r, wash)) out.push('浴室が洗面と辺を共有していない')
    if (r.type === 'laundry' && !touches(r, wash)) out.push('ランドリーが洗面と辺を共有していない')
  }
  const wets = rooms.filter((r) => r.type === 'bath' || r.type === 'wash' || r.type === 'laundry')
  if (wets.length > 0) {
    for (const wc of rooms) {
      if (wc.type === 'wc' && !wets.some((w) => sharedEdge(wc, w) !== null)) out.push('トイレが浴室・洗面・ランドリーのどれとも辺を共有していない')
    }
  }
  return out
}

/** 最小の短辺の違反（なければ空）。hall・void・stair・ldk・store は閾値なしで対象外 */
export function shortSideViolations(rooms: readonly Room[]): string[] {
  const out: string[] = []
  for (const r of rooms) {
    const need = minShort(r.type)
    const s = Math.min(r.w, r.h)
    if (need > 0 && s < need) out.push(`${r.name}の短辺 ${s} が最小 ${need} 未満`)
  }
  return out
}

/** 1フロア分のハード制約の検証（validatePlan の階ごとの部分。階の板の矩形は floorRect） */
export function validateFloor(plan: Plan, fi: number): boolean {
  const fl = plan.floors[fi]
  return !!fl && validateRooms(fl.rooms, floorRect(plan, fi), { livingStair: plan.livingStair === true && fi === 0 })
}

/** 階の部屋の配列と板の矩形からの検証（ホール帯の端の吸収が、組み替えた後の階を検証するのにも使う） */
export function validateRooms(rooms: readonly Room[], rect: FloorRect, rules: FloorRules = {}): boolean {
  if (wetViolations(rooms).length > 0) return false
  if (shortSideViolations(rooms).length > 0) return false
  const doors = computeDoors(rooms)
  const adj = new Map(rooms.map((r) => [r, [] as Room[]]))
  for (const d of doors) {
    adj.get(d.a)!.push(d.b)
    adj.get(d.b)!.push(d.a)
  }
  // 起点: 玄関（なければ土間。玄関+土間の結合セルは doma。GEN_VERSION 6 で修正: 以前は土間を見ず、平屋の結合セルの案が全部棄却されていた）→ 階段
  const start = findEntry(rooms) ?? rooms.find((r) => r.type === 'stair')
  if (!start) return false
  const seen = new Set([start])
  const stack = [start]
  while (stack.length) {
    const cur = stack.pop()!
    for (const n of adj.get(cur) ?? []) {
      if (!seen.has(n)) {
        seen.add(n)
        stack.push(n)
      }
    }
  }
  for (const r of rooms) {
    if (r.type !== 'void' && !seen.has(r)) return false
  }
  // ホールの長さ（GEN_VERSION 6）・階段の口の全幅・動線のガード（G1〜G4）
  const hall = bandHall(rooms)
  if (hall && hall.w < HALL_RULES.minHallLen) return false
  if (!stairMouthCovered(rooms)) return false
  if (guardViolations(rooms, doors, rules).length > 0) return false
  for (const r of rooms) {
    if (HABITABLE[r.type] && !touchesOuterWall(r, rect)) return false
    if (r.type !== 'hall' && r.type !== 'void' && r.area < (r.minArea || 0) - 1) return false
  }
  return true
}

/** ハード制約の検証: 全室への到達可能性 + 居室の外壁接触 + 最低面積 + 水回りの隣接 + 最小の短辺 + ホールの長さ・階段の口・動線のガード（GEN_VERSION 6）。違反は棄却 */
export function validatePlan(plan: Plan): boolean {
  return plan.floors.every((_, fi) => validateFloor(plan, fi))
}
