/**
 * 回遊動線（家事回遊）の判定。通常の生成とスコアは参照しない。こだわり「回遊動線」（GEN_VERSION 12）を選んだ条件だけで、
 * ホール帯の端の吸収（hall.ts）と案の棄却（archetypes.ts）が使う。
 *
 * 定義: 1F の部屋を、ドア・開口（`computeDoors`。付属収納の折れ戸は除く）でつないだグラフにする。
 * - ホール（帯のホール・玄関ホール）・玄関・土間は、ドア・開口で互いにつながるものを1つの空間にまとめる
 * - 経路に入れてよいのは、そのまとめた空間・LDK・キッチン・パントリー・洗面・ランドリーだけ（階段・吹抜・付属収納などは入れない）
 * - 2つの部屋の間のドアが複数あっても、辺は1本と数える
 * このグラフに、「LDK かキッチン」と「洗面かランドリー」の両方を含む閉路（頂点3つ以上の単純閉路）があれば、家事回遊がある。
 * 2F は対象にしない
 */
import { computeDoors } from './derive'
import type { Plan, Room, RoomType } from './types'

/** まとめて1つの空間にする種別 */
const HALLS: ReadonlySet<RoomType> = new Set<RoomType>(['hall', 'entry', 'doma'])
const KITCHEN_SIDE: ReadonlySet<RoomType> = new Set<RoomType>(['ldk', 'kitchen'])
const LAUNDRY_SIDE: ReadonlySet<RoomType> = new Set<RoomType>(['wash', 'laundry'])
/** 経路に入れてよい種別 */
const PASSABLE: ReadonlySet<RoomType> = new Set<RoomType>([...HALLS, ...KITCHEN_SIDE, ...LAUNDRY_SIDE, 'pantry'])

/** 1F に家事回遊があるか */
export function hasHouseworkLoop(plan: Pick<Plan, 'floors'>): boolean {
  return hasHouseworkLoopIn(plan.floors[0]?.rooms ?? [])
}

/** 1F の部屋の配列に家事回遊があるか */
export function hasHouseworkLoopIn(rooms: readonly Room[]): boolean {
  const doors = computeDoors(rooms).filter((d) => d.kind !== 'fold' && PASSABLE.has(d.a.type) && PASSABLE.has(d.b.type))

  // ホール類を代表の部屋にまとめる（union-find）
  const parent = new Map<Room, Room>()
  const find = (r: Room): Room => {
    const p = parent.get(r)
    return p ? find(p) : r
  }
  for (const d of doors) {
    if (!HALLS.has(d.a.type) || !HALLS.has(d.b.type)) continue
    const a = find(d.a)
    const b = find(d.b)
    if (a !== b) parent.set(a, b)
  }

  const adj = new Map<Room, Set<Room>>()
  const link = (a: Room, b: Room) => {
    const s = adj.get(a)
    if (s) s.add(b)
    else adj.set(a, new Set([b]))
  }
  for (const d of doors) {
    const a = find(d.a)
    const b = find(d.b)
    if (a === b) continue
    link(a, b)
    link(b, a)
  }

  // LDK・キッチンを起点に単純閉路をたどる（頂点は十数個なので全探索でよい）
  const search = (start: Room, path: Room[]): boolean => {
    const last = path[path.length - 1] ?? start
    for (const next of adj.get(last) ?? []) {
      if (next === start) {
        if (path.length >= 3 && path.some((r) => LAUNDRY_SIDE.has(r.type))) return true
      } else if (!path.includes(next) && search(start, [...path, next])) {
        return true
      }
    }
    return false
  }
  return [...adj.keys()].some((r) => KITCHEN_SIDE.has(r.type) && search(r, [r]))
}
