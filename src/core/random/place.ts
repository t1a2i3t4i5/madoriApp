import type { FloorRect, Room, RoomType } from '../types'
import type { Rng } from '../rng'
import { ENTRY_MAX_D, ENTRY_MIN_W, ROOM, minShort } from '../rooms'
import { ENTRY_MAX_RATIO, MOUTH_D, SC_LONG, SC_SHORT, SIZE_ATTEMPTS, STAIR_W, TARGET_BIAS, VOID_D, VOID_W } from './constants'
import { Grid, mk, onOuterWall, touches2, type Rect } from './grid'
import type { Item } from './program'
import { pick, rint } from './rng'

/** 部屋の大きさを引く（R-SPACE-55）。面積は最小〜(最小+(目標−最小)×TARGET_BIAS) を最大面積で頭打ちにして一様に引き、最小の短辺と縦横比を満たす縦横を選ぶ */
export function drawSize(rng: Rng, item: Item, entryShape = true): { w: number; h: number } | null {
  const type = item.type
  const d = ROOM[type]
  if (item.kind === 'sc') {
    const s = rint(rng, SC_SHORT[0], SC_SHORT[1])
    const l = rint(rng, SC_LONG[0], SC_LONG[1])
    return rng() < 0.5 ? { w: s, h: l } : { w: l, h: s }
  }
  if (item.kind === 'void') return { w: rint(rng, VOID_W[0], VOID_W[1]), h: rint(rng, VOID_D[0], VOID_D[1]) }
  if (item.kind === 'entry' && entryShape) {
    // 玄関・土間の形（R-SPACE-59）: 幅 4 以上・奥行（南北）5 以下・縦横比 1.5 以下。幅を南北に取る（奥行 = h）
    for (let k = 0; k < 12; k++) {
      const h = rint(rng, 3, ENTRY_MAX_D)
      const w = rint(rng, ENTRY_MIN_W, Math.floor(h * ENTRY_MAX_RATIO))
      if (w < ENTRY_MIN_W || w * h < d.minArea || w * h > d.maxArea) continue
      return { w, h }
    }
    return null
  }
  const ms = Math.max(minShort(type), type === 'ldk' ? 5 : 2)
  const hiA = Math.min(d.maxArea, Math.round(d.minArea + (d.target - d.minArea) * TARGET_BIAS))
  for (let k = 0; k < 12; k++) {
    const a = rint(rng, d.minArea, Math.max(d.minArea, hiA))
    const w = rint(rng, ms, Math.max(ms, Math.floor(a / ms)))
    const h = Math.round(a / w)
    if (h < ms || w * h < d.minArea || w * h > d.maxArea) continue
    if (Math.max(w, h) / Math.min(w, h) > 3) continue
    // 縦横を入れ替える（幅と奥行は対等に振る）
    return rng() < 0.5 ? { w, h } : { w: h, h: w }
  }
  return null
}

export interface PlaceCtx {
  W: number
  H: number
  /** この階の板 */
  plate: FloorRect
  /** 先に置いた部屋（階段）と、予約した矩形（階段の口の前）。予約は余りとしてホールになる */
  fixed: Room[]
  reserved: Rect[]
  /** 1階か（玄関の南辺の絞り込みに使う） */
  isFirst: boolean
  /** 吹抜: 1F の LDK（吹抜は LDK の範囲内に置く）。2F だけ */
  ldk1?: Rect
  /** リビング階段の 1F: LDK は階段の口の全幅を覆う位置にだけ置く */
  living?: { stair: Rect }
  /** 玄関の形（R-SPACE-59）を守る。false は計測専用（守らない場合との比較）。既定 true */
  entryShape?: boolean
}

/**
 * 1階分を置く。置けなければ null。部屋は program の順（決定的）に、乱数で大きさと位置を引いて置く。
 * 位置の絞り込み: 玄関は南辺／居室は外壁／相手のある部屋は相手と辺を2セル以上共有する位置／吹抜は 1F の LDK の範囲内／
 * リビング階段の LDK は階段の口の全幅を覆う位置。ホールは置かない（余りとして生じる）
 */
export function placeFloor(rng: Rng, ctx: PlaceCtx, items: readonly Item[]): Room[] | null {
  const g = new Grid(ctx.W, ctx.H, ctx.plate)
  const rooms: Room[] = ctx.fixed.map((r) => ({ ...r }))
  for (const r of rooms) g.put(r.x, r.y, r.w, r.h)
  for (const r of ctx.reserved) g.put(r.x, r.y, r.w, r.h)
  const { plate } = ctx
  for (const item of items) {
    let done = false
    for (let k = 0; k < SIZE_ATTEMPTS && !done; k++) {
      const sz = drawSize(rng, item, ctx.entryShape !== false)
      if (!sz) continue
      const { w, h } = sz
      let ps = g.positions(w, h)
      if (item.south && ctx.isFirst) ps = ps.filter(([, y]) => y + h === plate.y + plate.H)
      if (item.outer) ps = ps.filter(([x, y]) => onOuterWall({ x, y, w, h }, plate))
      if (item.partners) {
        const partners = rooms.filter((r) => item.partners?.includes(r.type))
        ps = ps.filter(([x, y]) => partners.some((r) => touches2({ x, y, w, h }, r)))
      }
      if (item.kind === 'void' && ctx.ldk1) {
        const l = ctx.ldk1
        ps = ps.filter(([x, y]) => x >= l.x && x + w <= l.x + l.w && y >= l.y && y + h <= l.y + l.h)
      }
      if (item.type === 'ldk' && ctx.living) {
        const s = ctx.living.stair
        ps = ps.filter(([x, y]) => y === s.y + s.h && x <= s.x && x + w >= s.x + s.w)
      }
      const p = pick(rng, ps)
      if (!p) continue
      g.put(p[0], p[1], w, h)
      rooms.push(mk(item.type as RoomType, p[0], p[1], w, h, item.name))
      done = true
    }
    if (!done) return null
  }
  return rooms
}

/** 階段の矩形と、その口の前の予約（南 4×2） */
export function stairRect(x: number, y: number, h: number): { stair: Rect; mouth: Rect } {
  return { stair: { x, y, w: STAIR_W, h }, mouth: { x, y: y + h, w: STAIR_W, h: MOUTH_D } }
}

export type { RoomType }
