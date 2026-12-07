import type { FloorRect, FloorRules, Room, RoomType } from '../types'
import type { Rng } from '../rng'
import { ROOM, isShoeCloak, minShort } from '../rooms'
import { carveFloor } from '../carve'
import { isPrivateRoom, storageOf } from '../closets'
import { ABSORB_ITER, BATCH, CLOSET_DEPTH, CLOSET_LEN, FIX_BUDGET } from './constants'
import { entryShapeOk, floorViolations, isHallFragment } from './check'
import { Grid, assemble, hallRects, mk, type Rect } from './grid'
import { shuffle } from './rng'

export interface RepairCtx {
  W: number
  H: number
  plate: FloorRect
  /** 階段の口の前の予約（吸収させない）。リビング階段の 1F は null（口は LDK が覆う） */
  mouth: Rect | null
  rules: FloorRules
  /** 玄関の形を守る（既定 true。計測専用に false） */
  entryShape?: boolean
}

export interface RepairStats {
  /** 採用した吸収・スライドの数 */
  absorbMoves: number
  /** 切り出したクローゼットの数 */
  closets: number
  /** carveFloor の結果を採った階の数 */
  carved: number
  /** 検証（floorViolations）を回した回数 */
  evals: number
}

export const newRepairStats = (): RepairStats => ({ absorbMoves: 0, closets: 0, carved: 0, evals: 0 })

/** 余りを吸収できない部屋（水回りは吸収しない。R-PROG-12。階段・吹抜・ホールも） */
const NO_ABSORB: ReadonlySet<RoomType> = new Set<RoomType>(['stair', 'void', 'hall', 'bath', 'wash', 'wc', 'laundry'])

type Side = 'N' | 'S' | 'W' | 'E'
const SIDES: readonly Side[] = ['N', 'S', 'W', 'E']
type Cand = { i: number; kind: 'ext' | 'slide'; side: Side; t: number; gain: number }

const fragCount = (rooms: readonly Room[]) => rooms.reduce((n, r) => n + (isHallFragment(r) ? 1 : 0), 0)

/**
 * 吸収修復（R-SPACE-56。1階分）。solid は配置した部屋（ホールを含まない）で、余りはホールに分ける。
 * 手順: (1) 吸収: 余りに接する部屋の辺を矩形のまま 1〜3 セル広げる（または 1〜2 セル動かす）。ホール片（面積 2 以下）を消す候補を先に試す。
 *   採るのは、吸収の後の部屋が最大面積・縦横比・玄関の形を満たし、違反項目が増えず、ホール片が増えないときだけ（R-SPACE-57）。
 *   違反が残る階は FIX_BUDGET 回で見切る。
 * (2) 個室のクローゼットの切り出し（厚さ 2・長さ 4〜8。WIC のある階の主寝室は切り出さない。R-SPACE-54）。
 * (3) carveFloor（付け替え・ホール帯の行き止まり・水回りの超過）。違反が増えるなら採らない。列の積み・ホール帯の端の吸収は行わない。
 * 乱数は rng だけを使う（試行ごとに独立）。戻り値は solid + ホール
 */
export function repairFloor(rng: Rng, solid0: readonly Room[], ctx: RepairCtx, stat: RepairStats): Room[] {
  const { W, H, plate, mouth, rules } = ctx
  const entryShape = ctx.entryShape !== false
  const inMouth = (x: number, y: number) => !!mouth && x >= mouth.x && x < mouth.x + mouth.w && y >= mouth.y && y < mouth.y + mouth.h
  let solid = solid0.map((r) => ({ ...r }))
  let cur = assemble(W, H, plate, solid)
  const count = (rooms: readonly Room[]) => {
    stat.evals++
    return floorViolations(rooms, plate, rules, entryShape).length
  }
  let v = count(cur)

  for (let iter = 0; iter < ABSORB_ITER; iter++) {
    if (v > 0 && iter >= FIX_BUDGET) break
    const g = new Grid(W, H, plate)
    for (const r of solid) g.put(r.x, r.y, r.w, r.h)
    const halls = hallRects(g)
    const frag = new Uint8Array(W * H)
    let fragRects = 0
    let freeCells = 0
    for (const h of halls) {
      if (h.area <= 2) {
        fragRects++
        for (let y = h.y; y < h.y + h.h; y++) for (let x = h.x; x < h.x + h.w; x++) frag[y * W + x] = 1
      }
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (g.isFree(x, y) && !inMouth(x, y)) freeCells++
    if (fragRects === 0 && freeCells === 0) break
    const curFrag = fragCount(cur)
    const free = (x: number, y: number) => g.isFree(x, y) && !inMouth(x, y)
    const cands: Cand[] = []
    solid.forEach((r, i) => {
      // SC は吸収で育てない（寸法 2〜3 × 3〜5。R-PROG-17）
      if (NO_ABSORB.has(r.type) || isShoeCloak(r)) return
      // 玄関・土間は slide で動かさない（玄関が南辺から離れるため）
      const noSlide = r.type === 'entry' || r.type === 'doma'
      const max = ROOM[r.type].maxArea
      for (const side of SIDES) {
        const len = side === 'N' || side === 'S' ? r.w : r.h
        const cellAt = (k: number, d: number): [number, number] => [
          side === 'W' ? r.x - d : side === 'E' ? r.x + r.w + d - 1 : r.x + k,
          side === 'N' ? r.y - d : side === 'S' ? r.y + r.h + d - 1 : r.y + k,
        ]
        let gain = 0
        for (let t = 1; t <= 3; t++) {
          let ok = true
          for (let k = 0; k < len && ok; k++) {
            const [x, y] = cellAt(k, t)
            if (!free(x, y)) ok = false
            else if (frag[y * W + x]) gain++
          }
          if (!ok) break
          const nw = side === 'W' || side === 'E' ? r.w + t : r.w
          const nh = side === 'N' || side === 'S' ? r.h + t : r.h
          if (nw * nh > max) break
          if (Math.max(nw, nh) / Math.min(nw, nh) <= 3 && (!entryShape || entryShapeOk({ ...r, w: nw, h: nh }))) cands.push({ i, kind: 'ext', side, t, gain })
        }
        if (fragRects > 0 && !noSlide) {
          for (let t = 1; t <= 2; t++) {
            let ok = true
            let sg = 0
            for (let k = 0; k < len && ok; k++) {
              for (let d = 1; d <= t && ok; d++) {
                const [x, y] = cellAt(k, d)
                if (!free(x, y)) ok = false
                else if (frag[y * W + x]) sg++
              }
            }
            if (!ok) break
            if (sg > 0) cands.push({ i, kind: 'slide', side, t, gain: sg })
          }
        }
      }
    })
    if (!cands.length) break
    const keyed = cands.map((c) => ({ c, k: (c.gain > 0 ? 1000 + c.gain : 0) + rng() })).sort((a, b) => b.k - a.k)
    const grow = (r: Room, c: Cand): Room => {
      const nr: Room = { ...r }
      if (c.kind === 'ext') {
        if (c.side === 'N') { nr.y -= c.t; nr.h += c.t } else if (c.side === 'S') nr.h += c.t
        else if (c.side === 'W') { nr.x -= c.t; nr.w += c.t } else nr.w += c.t
        nr.area = nr.w * nr.h
      } else if (c.side === 'N') nr.y -= c.t
      else if (c.side === 'S') nr.y += c.t
      else if (c.side === 'W') nr.x -= c.t
      else nr.x += c.t
      return nr
    }
    let moved = false
    const maxTry = fragRects > 0 ? 12 : 8
    for (let a = 0; a < maxTry && a < keyed.length && !moved; a++) {
      const c = (keyed[a] as { c: Cand }).c
      const ns = solid.map((q, i) => (i === c.i ? grow(q, c) : q))
      const nc = assemble(W, H, plate, ns)
      const nf = fragCount(nc)
      if (c.kind === 'slide' ? nf >= curFrag : nf > curFrag) continue
      // まとめ採用: 別の部屋の拡張を最大 BATCH−1 個足して1回で検証する。通らなければ単独に戻す
      if (c.kind === 'ext' && keyed.length > a + 1) {
        let bs = ns
        const used = new Set([c.i])
        let nb = 1
        for (let b = a + 1; b < keyed.length && nb < BATCH; b++) {
          const e = (keyed[b] as { c: Cand }).c
          if (e.kind !== 'ext' || used.has(e.i)) continue
          const gb = new Grid(W, H, plate)
          for (const q of bs) gb.put(q.x, q.y, q.w, q.h)
          const base = bs[e.i] as Room
          const nr = grow(base, e)
          const strip: Rect =
            e.side === 'N' ? { x: base.x, y: nr.y, w: base.w, h: e.t }
            : e.side === 'S' ? { x: base.x, y: base.y + base.h, w: base.w, h: e.t }
            : e.side === 'W' ? { x: nr.x, y: base.y, w: e.t, h: base.h }
            : { x: base.x + base.w, y: base.y, w: e.t, h: base.h }
          let ok = gb.free(strip.x, strip.y, strip.w, strip.h)
          for (let yy = strip.y; ok && yy < strip.y + strip.h; yy++) for (let xx = strip.x; ok && xx < strip.x + strip.w; xx++) if (inMouth(xx, yy)) ok = false
          if (!ok) continue
          bs = bs.map((q, i) => (i === e.i ? nr : q))
          used.add(e.i)
          nb++
        }
        if (nb > 1) {
          const bc = assemble(W, H, plate, bs)
          if (fragCount(bc) <= curFrag) {
            const bv = count(bc)
            if (bv <= v) {
              solid = bs; cur = bc; v = bv; moved = true
              stat.absorbMoves += nb
              break
            }
          }
        }
      }
      const nv = count(nc)
      if (nv <= v) {
        solid = ns; cur = nc; v = nv; moved = true
        stat.absorbMoves++
      }
    }
    if (!moved) break
  }

  // (2) 個室のクローゼット（違反が残る階は不通過のままなので切り出さない）
  if (v === 0) {
    const hasWic = solid.some((r) => r.type === 'wic')
    for (const i of shuffle(rng, solid.map((_, k) => k))) {
      const p = solid[i] as Room
      if (!isPrivateRoom(p) || storageOf(cur, p)) continue
      if (p.type === 'master' && hasWic) continue
      for (const side of shuffle(rng, SIDES)) {
        const len = side === 'N' || side === 'S' ? p.w : p.h
        if (len < CLOSET_LEN[0] || len > CLOSET_LEN[1]) continue
        const np: Room = { ...p }
        let cl: Rect
        if (side === 'N') { np.y += CLOSET_DEPTH; np.h -= CLOSET_DEPTH; cl = { x: p.x, y: p.y, w: p.w, h: CLOSET_DEPTH } }
        else if (side === 'S') { np.h -= CLOSET_DEPTH; cl = { x: p.x, y: p.y + p.h - CLOSET_DEPTH, w: p.w, h: CLOSET_DEPTH } }
        else if (side === 'W') { np.x += CLOSET_DEPTH; np.w -= CLOSET_DEPTH; cl = { x: p.x, y: p.y, w: CLOSET_DEPTH, h: p.h } }
        else { np.w -= CLOSET_DEPTH; cl = { x: p.x + p.w - CLOSET_DEPTH, y: p.y, w: CLOSET_DEPTH, h: p.h } }
        np.area = np.w * np.h
        if (Math.min(np.w, np.h) < minShort(p.type) || np.area < ROOM[p.type].minArea) continue
        const closet = mk('closet', cl.x, cl.y, cl.w, cl.h)
        closet.of = { dx: np.x - closet.x, dy: np.y - closet.y }
        const ns = solid.map((q, k) => (k === i ? np : q))
        ns.push(closet)
        const nc = assemble(W, H, plate, ns)
        if (count(nc) === 0 && storageOf(nc, np)) {
          solid = ns
          cur = nc
          stat.closets++
          break
        }
      }
    }
  }

  // (3) carveFloor（付け替え・行き止まり・水回りの超過）。違反が増えるなら採らない
  const carved = carveFloor(cur, rules)
  if (JSON.stringify(carved) !== JSON.stringify(cur) && count(carved) <= v) {
    cur = carved
    stat.carved++
  }
  return cur
}
