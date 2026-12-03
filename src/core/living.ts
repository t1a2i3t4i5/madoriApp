// リビング階段（GEN_VERSION 11。R-STAIR-10）。フレームワーク非依存の純 TypeScript
import type { FloorRect, Room, RoomType } from './types'
import { bandHall } from './rooms'
import { HALL_RULES } from './circulation'
import { ldkCoversMouth } from './stair'
import { validateRooms } from './validate'

/** 吸収する南帯の部屋の種別（LDK ユニット） */
const LDK_UNIT: ReadonlySet<RoomType> = new Set<RoomType>(['ldk', 'kitchen', 'pantry'])
/** 吸収の高さ（セル）。ホール帯の高さと同じ */
const ABSORB = 2

/**
 * 1F の階段（北帯の端）の口の前のホール帯を、南帯の LDK（とキッチン・パントリー）が吸収する。割り付けの後・trimHall の前に行う。
 * 階段の側の端から境界 c までの区間を南帯の LDK ユニットがちょうど覆い、LDK 1室が口の全幅を覆うとき、その部屋の高さを +2（y を −2）して
 * ホールを縮める。境界は短い切り取りから試し、残るホールの長さが下限以上で validateRooms（リビング階段の規則）を満たす最初のものを採る。
 * 成立しなければ null。純関数: rooms は書き換えず新しい配列を返す
 */
export function livingStair(rooms0: readonly Room[], plate: FloorRect): Room[] | null {
  const stair = rooms0.find((r) => r.type === 'stair')
  const hall = bandHall(rooms0)
  if (!stair || !hall) return null
  const east = stair.x + stair.w === plate.x + plate.W
  if (!east && stair.x !== plate.x) return null
  const south = rooms0.filter((r) => r.y === hall.y + hall.h)
  const bounds = [...new Set(south.flatMap((r) => [r.x, r.x + r.w]))]
    .filter((c) => (east ? c <= stair.x && c > hall.x : c >= stair.x + stair.w && c < hall.x + hall.w))
    .sort((a, b) => (east ? b - a : a - b))
  for (const c of bounds) {
    const lo = east ? c : hall.x
    const hi = east ? hall.x + hall.w : c
    if (hall.w - (hi - lo) < HALL_RULES.minHallLen) continue
    const rs = south.filter((r) => r.x >= lo && r.x + r.w <= hi)
    if (rs.reduce((s, r) => s + r.w, 0) !== hi - lo || !rs.every((r) => LDK_UNIT.has(r.type))) continue
    const next = rooms0.map((r): Room => {
      if (r === hall) {
        const w = hall.w - (hi - lo)
        return { ...r, x: east ? hall.x : hi, w, area: w * r.h }
      }
      return rs.includes(r) ? { ...r, y: r.y - ABSORB, h: r.h + ABSORB, area: r.w * (r.h + ABSORB) } : { ...r }
    })
    if (ldkCoversMouth(next) && validateRooms(next, plate, { livingStair: true })) return next
  }
  return null
}
