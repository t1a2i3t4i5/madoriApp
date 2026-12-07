import type { Door, FloorRect, FloorRules, Plan, Room } from '../types'
import { HABITABLE, ENTRY_MAX_D, ENTRY_MIN_W, findEntry, isShoeCloak, ownerOf } from '../rooms'
import { doorOK, sharedEdge } from '../derive'
import { guardViolations } from '../circulation'
import { stairMouthCovered } from '../stair'
import { shortSideViolations, touchesOuterWall, wetViolations } from '../validate'
import { ENTRY_MAX_RATIO, SC_LONG, SC_SHORT } from './constants'

/** ホール片: ホールの矩形1つの面積が 2 セル以下（R-SPACE-57。連なるホールをまとめた領域では数えない） */
export const HALL_FRAGMENT_MAX = 2

export const isHallFragment = (r: Room): boolean => r.type === 'hall' && r.area <= HALL_FRAGMENT_MAX

/** 玄関・土間の形（R-SPACE-59）: 幅 4 以上・奥行 5 以下・縦横比 1.5 以下（奥行 = 南北 h、幅 = 東西 w） */
export function entryShapeOk(r: Room): boolean {
  if (r.type !== 'entry' && r.type !== 'doma') return true
  return r.w >= ENTRY_MIN_W && r.h <= ENTRY_MAX_D && Math.max(r.w, r.h) / Math.min(r.w, r.h) <= ENTRY_MAX_RATIO
}

/**
 * ドア・開口でつながる部屋の組（computeDoors と同じ「辺を共有し、doorOK」の組）。葉・弧の幾何は作らない（検証に要らず、重いので）。
 * 返す要素は guardViolations が読む a・b だけを持つ（Door として渡すための型の読み替え。random.test.ts が computeDoors と同じ結果になることを確かめる）
 */
export function doorPairs(rooms: readonly Room[]): Door[] {
  const out: { a: Room; b: Room }[] = []
  for (let i = 0; i < rooms.length; i++) {
    const a = rooms[i] as Room
    for (let j = i + 1; j < rooms.length; j++) {
      const b = rooms[j] as Room
      if (sharedEdge(a, b) && doorOK(a, b)) out.push({ a, b })
    }
  }
  return out as unknown as Door[]
}

/** 2部屋が辺を共有する相手の種別のどれかを持つか */
const touchesAny = (r: Room, rooms: readonly Room[], types: readonly string[]) => rooms.some((q) => q !== r && types.includes(q.type) && sharedEdge(r, q) !== null)

/**
 * 新方式の階のハード制約の違反項目（R-EVAL-25。なければ空。同じ種類の違反が複数あれば複数入る）:
 * 方式を問わない制約（到達可能性・外壁接触・最低面積・水回りの隣接・最小の短辺・階段の口の全幅・動線ガード G1〜G4）に、
 * 新方式で足す制約（ホール片なし・キッチンと LDK の隣接・玄関の形・WIC と主寝室・玄関まわりのこだわりの相手）を足す。
 * 使わない制約: 帯のホール1個・帯のホールの長さ（R-SPACE-57）。
 * こだわりの「ある」の必須（V）はプラン全体の検査（trial.ts の planViolations）が持つ。ここは「ある部屋の相手との関係」だけ
 */
export function floorViolations(rooms: readonly Room[], rect: FloorRect, rules: FloorRules = {}, entryShape = true, doors: readonly Door[] = doorPairs(rooms)): string[] {
  const out: string[] = []
  out.push(...wetViolations(rooms), ...shortSideViolations(rooms))
  // 到達可能性（起点は玄関。なければ階段）
  const adj = new Map(rooms.map((r) => [r, [] as Room[]]))
  for (const d of doors) {
    adj.get(d.a)?.push(d.b)
    adj.get(d.b)?.push(d.a)
  }
  const start = findEntry(rooms) ?? rooms.find((r) => r.type === 'stair')
  if (!start) return [...out, '起点（玄関・階段）がない']
  const seen = new Set([start])
  const stack = [start]
  for (let cur = stack.pop(); cur; cur = stack.pop()) {
    for (const n of adj.get(cur) ?? []) if (!seen.has(n)) { seen.add(n); stack.push(n) }
  }
  for (const r of rooms) if (r.type !== 'void' && !seen.has(r)) out.push(`${r.name} に到達できない`)
  if (!stairMouthCovered(rooms)) out.push('階段の口の全幅が開口でつながる部屋に覆われていない')
  out.push(...guardViolations(rooms, doors, rules))
  for (const r of rooms) {
    if (HABITABLE[r.type] && !touchesOuterWall(r, rect)) out.push(`${r.name} が外壁に接していない`)
    if (r.type !== 'hall' && r.type !== 'void' && r.area < (r.minArea || 0) - 1) out.push(`${r.name} が最低面積未満`)
    if (isHallFragment(r)) out.push('ホール片が残っている')
    // 玄関は 1F の南辺に接する（修復で動かさない。設計書 R-EVAL-25）
    if (r.type === 'entry' && r.y + r.h !== rect.y + rect.H) out.push('玄関が 1F の南辺に接していない')
    // SC の寸法（R-PROG-17: 短辺 2〜3・長辺 3〜5）
    if (isShoeCloak(r)) {
      const s = Math.min(r.w, r.h)
      const l = Math.max(r.w, r.h)
      if (s < SC_SHORT[0] || s > SC_SHORT[1] || l < SC_LONG[0] || l > SC_LONG[1]) out.push(`SC の寸法（${r.w}x${r.h}）が範囲外`)
    }
    if (entryShape && !entryShapeOk(r)) out.push(`${r.name} が玄関の形（R-SPACE-59）を外れている`)
  }
  const ldk = rooms.find((r) => r.type === 'ldk')
  const kitchen = rooms.find((r) => r.type === 'kitchen')
  if (ldk && kitchen && sharedEdge(ldk, kitchen) === null) out.push('キッチンが LDK と辺を共有していない')
  // WIC と主寝室（R-SPACE-54）: WIC のある階の主寝室は WIC と辺を共有し、クローゼットを持たない
  const wic = rooms.find((r) => r.type === 'wic')
  const master = rooms.find((r) => r.type === 'master')
  if (wic && master && (sharedEdge(master, wic) === null || rooms.some((r) => r.type === 'closet' && ownerOf(rooms, r) === master))) out.push('WIC と主寝室の関係（R-SPACE-54）')
  // 付属収納（Room.of）の形: 持ち主があり、奥行（短辺）2・クローゼットは長さ 4〜8。carveFloor のホール帯の行き止まりの切り出しは、
  // ホールの高さがそのまま収納の奥行になる（帯のホールは高さ 2 前提）ので、ランダムなホールでは奥行が 2 にならないことがある。その結果はここで棄却する
  for (const r of rooms) {
    if (!r.of) continue
    const long = Math.max(r.w, r.h)
    if (!ownerOf(rooms, r) || Math.min(r.w, r.h) !== 2 || (r.type === 'closet' && (long < 4 || long > 8))) out.push(`${r.name} の付属収納の形（持ち主・奥行 2）`)
  }
  // こだわりの相手との辺の共有（A。配置で強制済みだが、修復・収納化で崩れないことを確かめる）
  for (const r of rooms) {
    if (r.type === 'doma' && !touchesAny(r, rooms, ['entry'])) out.push('土間が玄関と辺を共有していない')
    if (isShoeCloak(r) && !touchesAny(r, rooms, ['entry', 'doma'])) out.push('SC が玄関・土間と辺を共有していない')
    // パントリーの相手: キッチンが独立にある階はキッチンだけ。対面キッチン（キッチンの部屋がない）のときだけ LDK
    if (r.type === 'pantry' && !touchesAny(r, rooms, kitchen ? ['kitchen'] : ['ldk'])) out.push('パントリーがキッチン（対面なら LDK）と辺を共有していない')
  }
  return out
}

/**
 * 部分二階の階段の位置（R-SPACE-19・R-SPACE-60）: 2F の階段は 2F の板の東端か西端にある。東西下屋は、さらにその端が建物の外壁
 * （板を寄せた側）と一致する。総二階（fp なし）は何も言わない。現行の footprintViolations（testing.ts）は variant.stairEnd 前提で新エンジンの案では効かないので、その代わり
 */
export function stairEndViolations(plan: Plan): string[] {
  const fp = plan.floors[1]?.fp
  const stair = plan.floors[1]?.rooms.find((r) => r.type === 'stair')
  if (!fp || !stair) return []
  const atWest = stair.x === fp.x
  const atEast = stair.x + stair.w === fp.x + fp.W
  if (!atWest && !atEast) return ['階段が 2F の板の東西どちらの端にもない']
  if (fp.H === plan.H && fp.W < plan.W) {
    if (!((atWest && fp.x === 0) || (atEast && fp.x + fp.W === plan.W))) return ['階段の端が 2F の板を寄せた側（建物の外壁）でない']
  }
  return []
}
