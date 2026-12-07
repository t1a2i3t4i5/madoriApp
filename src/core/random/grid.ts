import type { FloorRect, Room, RoomType } from '../types'
import { ROOM } from '../rooms'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export function mk(type: RoomType, x: number, y: number, w: number, h: number, name?: string): Room {
  const d = ROOM[type]
  return { type, name: name ?? d.name, x, y, w, h, area: w * h, target: d.target, minArea: d.minArea }
}

/** 2つの矩形が、長さ2セル以上の辺を共有するか（derive.ts の sharedEdge と同じ基準） */
export function touches2(a: Rect, b: Rect): boolean {
  if (a.x + a.w === b.x || b.x + b.w === a.x) return Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) >= 2
  if (a.y + a.h === b.y || b.y + b.h === a.y) return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) >= 2
  return false
}

/** 外壁に接するか（その階の板の外周） */
export function onOuterWall(r: Rect, plate: FloorRect): boolean {
  return r.x === plate.x || r.y === plate.y || r.x + r.w === plate.x + plate.W || r.y + r.h === plate.y + plate.H
}

/** 占有グリッド（座標は1F基準の共通座標。板の外のセルは最初から占有扱い） */
export class Grid {
  private occ: Uint8Array
  /** 占有の積分画像（put で無効になる。positions の複数回の呼び出しで使い回す） */
  private integral: Int32Array | null = null
  constructor(readonly W: number, readonly H: number, plate?: FloorRect) {
    this.occ = new Uint8Array(W * H)
    if (plate) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (x < plate.x || y < plate.y || x >= plate.x + plate.W || y >= plate.y + plate.H) this.occ[y * W + x] = 1
        }
      }
    }
  }
  free(x: number, y: number, w: number, h: number): boolean {
    if (x < 0 || y < 0 || x + w > this.W || y + h > this.H) return false
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (this.occ[j * this.W + i]) return false
    return true
  }
  put(x: number, y: number, w: number, h: number): void {
    this.integral = null
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.occ[j * this.W + i] = 1
  }
  isFree(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.W && j < this.H && !this.occ[j * this.W + i]
  }
  /** w×h の矩形を置ける左上の座標すべて（行優先の決定的な順序）。占有の積分画像で1か所 O(1) */
  positions(w: number, h: number): [number, number][] {
    const { W, H } = this
    let S = this.integral
    if (!S) {
      S = new Int32Array((W + 1) * (H + 1))
      for (let y = 0; y < H; y++) {
        let row = 0
        for (let x = 0; x < W; x++) {
          row += this.occ[y * W + x] as number
          S[(y + 1) * (W + 1) + x + 1] = (S[y * (W + 1) + x + 1] as number) + row
        }
      }
      this.integral = S
    }
    const out: [number, number][] = []
    for (let y = 0; y + h <= H; y++) {
      for (let x = 0; x + w <= W; x++) {
        const sum = (S[(y + h) * (W + 1) + x + w] as number) - (S[y * (W + 1) + x + w] as number) - (S[(y + h) * (W + 1) + x] as number) + (S[y * (W + 1) + x] as number)
        if (sum === 0) out.push([x, y])
      }
    }
    return out
  }
}

/**
 * 余りセルを矩形に分解してホールにする（決定的な規則。R-SPACE-56）: 行優先で最初の空きから右へ伸ばし、その幅のまま下へ伸ばす。
 * 大きい順（同じ面積は先に見つけた順）に並べて返す
 */
export function hallRects(g: Grid): Room[] {
  const used = new Uint8Array(g.W * g.H)
  const free = (i: number, j: number) => g.isFree(i, j) && !used[j * g.W + i]
  const out: Room[] = []
  for (let j = 0; j < g.H; j++) {
    for (let i = 0; i < g.W; i++) {
      if (!free(i, j)) continue
      let w = 1
      while (i + w < g.W && free(i + w, j)) w++
      let h = 1
      outer: while (j + h < g.H) {
        for (let k = 0; k < w; k++) if (!free(i + k, j + h)) break outer
        h++
      }
      for (let y = j; y < j + h; y++) for (let x = i; x < i + w; x++) used[y * g.W + x] = 1
      out.push(mk('hall', i, j, w, h))
    }
  }
  return out
    .map((r, i) => ({ r, i }))
    .sort((a, b) => b.r.area - a.r.area || a.i - b.i)
    .map((e) => e.r)
}

/** 部屋（ホールを除く）から占有グリッドを作り、余りをホールに分けて後ろに付けて返す */
export function assemble(W: number, H: number, plate: FloorRect, solid: readonly Room[]): Room[] {
  const g = new Grid(W, H, plate)
  for (const r of solid) g.put(r.x, r.y, r.w, r.h)
  return [...solid, ...hallRects(g)]
}
