import type { FloorRect, Room, RoomType } from '../types'
import type { Rng } from '../rng'
import { ENTRY_MAX_D, ENTRY_MIN_W, HABITABLE, ROOM, minShort } from '../rooms'
import { ADAPT_GROW, ALIGN_BIAS, CONTACT_BIAS, CORNER_BIAS, FLUSH_BIAS, ENTRY_MAX_RATIO, MOUTH_D, SC_LONG, SC_SHORT, SIZE_ATTEMPTS, STAIR_W, TARGET_BIAS, VOID_D, VOID_W } from './constants'
import { Grid, mk, onOuterWall, touches2, type Rect } from './grid'
import type { Item } from './program'
import { pick, rint } from './rng'

/** 部屋の大きさを引く（R-SPACE-55）。面積は最小〜(最小+(目標−最小)×TARGET_BIAS) を最大面積で頭打ちにして一様に引き、最小の短辺と縦横比を満たす縦横を選ぶ */
export function drawSize(rng: Rng, item: Item, entryShape = true, grow = 0): { w: number; h: number } | null {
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
  const base = Math.min(d.maxArea, Math.round(d.minArea + (d.target - d.minArea) * TARGET_BIAS))
  // 板に余裕があるとき（grow > 0）は、引く面積の上限を最大面積の側へ寄せる（余りがホールになるのを減らす）
  const hiA = grow > 0 ? Math.min(d.maxArea, Math.round(base + (d.maxArea - base) * grow)) : base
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
  /** 2F: 1F の部屋（壁の通りを合わせる位置を優先する） */
  lower?: readonly Rect[]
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
  const lowerPre = ctx.lower ? segPrefix(ctx.lower, ctx.W, ctx.H) : null
  const rooms: Room[] = ctx.fixed.map((r) => ({ ...r }))
  for (const r of rooms) g.put(r.x, r.y, r.w, r.h)
  for (const r of ctx.reserved) g.put(r.x, r.y, r.w, r.h)
  const { plate } = ctx
  let occ = occPrefix(g)
  // 板の余裕: 置く部屋の目標面積の合計が空きの面積に満たない割合 × ADAPT（0 で無効）
  let grow = 0
  if (ADAPT_GROW > 0) {
    let free = 0
    for (let y = 0; y < ctx.H; y++) for (let x = 0; x < ctx.W; x++) if (g.isFree(x, y)) free++
    let tgt = 0
    for (const it of items) tgt += it.kind === 'void' || it.kind === 'sc' ? 0 : ROOM[it.type as RoomType].target
    grow = Math.max(0, Math.min(1, ((free - tgt) / free) * ADAPT_GROW))
  }
  for (const item of items) {
    let done = false
    for (let k = 0; k < SIZE_ATTEMPTS && !done; k++) {
      const sz = drawSize(rng, item, ctx.entryShape !== false, grow)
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
      const cornerW = CORNER_BIAS > 0 && HABITABLE[item.type as RoomType] ? CORNER_BIAS : 0
      const p = weightedPick(rng, ps, occ, w, h, lowerPre, cornerW ? plate : null, cornerW)
      if (!p) continue
      g.put(p[0], p[1], w, h)
      occ = occPrefix(g)
      rooms.push(mk(item.type as RoomType, p[0], p[1], w, h, item.name))
      done = true
    }
    if (!done) return null
  }
  return rooms
}

/** 1F の壁片の累積（水平 h[y][x] = 行 y の上の線の x〜x+1、垂直 v[x][y] = 列 x の左の線の y〜y+1）。区間の個数を O(1) で数える */
interface SegPrefix {
  /** hp[y * (W + 1) + x] = 行 y の線の x 未満の壁片数（y = 0..H） */
  hp: Int32Array
  /** vp[x * (H + 1) + y] = 列 x の線の y 未満の壁片数（x = 0..W） */
  vp: Int32Array
  W: number
  H: number
}

function segPrefix(rects: readonly Rect[], W: number, H: number): SegPrefix {
  const h = new Uint8Array((H + 1) * W)
  const v = new Uint8Array((W + 1) * H)
  for (const r of rects) {
    for (let x = r.x; x < r.x + r.w; x++) {
      if (r.y >= 0 && r.y <= H) h[r.y * W + x] = 1
      if (r.y + r.h >= 0 && r.y + r.h <= H) h[(r.y + r.h) * W + x] = 1
    }
    for (let y = r.y; y < r.y + r.h; y++) {
      if (r.x >= 0 && r.x <= W) v[r.x * H + y] = 1
      if (r.x + r.w >= 0 && r.x + r.w <= W) v[(r.x + r.w) * H + y] = 1
    }
  }
  const hp = new Int32Array((H + 1) * (W + 1))
  for (let y = 0; y <= H; y++) for (let x = 0; x < W; x++) hp[y * (W + 1) + x + 1] = (hp[y * (W + 1) + x] as number) + (h[y * W + x] as number)
  const vp = new Int32Array((W + 1) * (H + 1))
  for (let x = 0; x <= W; x++) for (let y = 0; y < H; y++) vp[x * (H + 1) + y + 1] = (vp[x * (H + 1) + y] as number) + (v[x * H + y] as number)
  return { hp, vp, W, H }
}

/** 塞がり（板の外・既存の部屋・予約）の累積。外側 1 セルは塞がり扱い。rp = 行ごと、cp = 列ごと */
interface OccPrefix {
  W: number
  H: number
  rp: Int32Array
  cp: Int32Array
}

function occPrefix(g: Grid): OccPrefix {
  const { W, H } = g
  const PW = W + 2
  const PH = H + 2
  const rp = new Int32Array(PH * (PW + 1))
  const cp = new Int32Array(PW * (PH + 1))
  for (let y = 0; y < PH; y++) {
    for (let x = 0; x < PW; x++) {
      const b = g.isFree(x - 1, y - 1) ? 0 : 1
      rp[y * (PW + 1) + x + 1] = (rp[y * (PW + 1) + x] as number) + b
      cp[x * (PH + 1) + y + 1] = (cp[x * (PH + 1) + y] as number) + b
    }
  }
  return { W, H, rp, cp }
}

/**
 * 候補位置から、接触率・一致率・ぴったり接する辺の数に応じた重みで1つ引く（乱数は 1 回だけ消費。空でも 1 回消費する＝pick と同じ）。
 * 占有と 1F の壁の累積（行・列ごと）を作り、1 位置あたり O(1) で数える
 */
function weightedPick(rng: Rng, ps: readonly [number, number][], occ: OccPrefix, w: number, h: number, lower: SegPrefix | null, cornerPlate: FloorRect | null = null, cornerBias = 0): [number, number] | undefined {
  if (!ps.length) return pick(rng, ps)
  const { W, H, rp, cp } = occ
  const PW = W + 2
  const PH = H + 2
  const row = (y: number, x0: number, len: number) => (rp[(y + 1) * (PW + 1) + x0 + 1 + len] as number) - (rp[(y + 1) * (PW + 1) + x0 + 1] as number)
  const col = (x: number, y0: number, len: number) => (cp[(x + 1) * (PH + 1) + y0 + 1 + len] as number) - (cp[(x + 1) * (PH + 1) + y0 + 1] as number)
  const hSeg = (y: number, x0: number, len: number) => (lower ? (lower.hp[y * (W + 1) + x0 + len] as number) - (lower.hp[y * (W + 1) + x0] as number) : 0)
  const vSeg = (x: number, y0: number, len: number) => (lower ? (lower.vp[x * (H + 1) + y0 + len] as number) - (lower.vp[x * (H + 1) + y0] as number) : 0)
  const per = 2 * (w + h)
  const ws = ps.map(([x, y]) => {
    const n = row(y - 1, x, w)
    const s = row(y + h, x, w)
    const we = col(x - 1, y, h)
    const e = col(x + w, y, h)
    const c = n + s + we + e
    const a = hSeg(y, x, w) + hSeg(y + h, x, w) + vSeg(x, y, h) + vSeg(x + w, y, h)
    const flush = (n === w ? 1 : 0) + (s === w ? 1 : 0) + (we === h ? 1 : 0) + (e === h ? 1 : 0)
    // 居室は板の 2 方位以上の外壁に接する位置（角）を好む（二面採光）
    let corner = 0
    if (cornerPlate) {
      const q = cornerPlate
      const ns = (y === q.y ? 1 : 0) + (y + h === q.y + q.H ? 1 : 0)
      const ew = (x === q.x ? 1 : 0) + (x + w === q.x + q.W ? 1 : 0)
      corner = ns + ew >= 2 ? cornerBias : 0
    }
    return Math.exp((CONTACT_BIAS * c + ALIGN_BIAS * a) / per + FLUSH_BIAS * flush + corner)
  })
  let tot = 0
  for (const v of ws) tot += v
  let r = rng() * tot
  for (let i = 0; i < ps.length; i++) {
    r -= ws[i] as number
    if (r < 0) return ps[i]
  }
  return ps[ps.length - 1]
}

/** 階段の矩形と、その口の前の予約（南 4×2） */
export function stairRect(x: number, y: number, h: number): { stair: Rect; mouth: Rect } {
  return { stair: { x, y, w: STAIR_W, h }, mouth: { x, y: y + h, w: STAIR_W, h: MOUTH_D } }
}

export type { RoomType }
