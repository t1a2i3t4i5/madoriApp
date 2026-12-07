import type { FloorRect, FloorRules, Room, RoomType } from '../types'
import type { Rng } from '../rng'
import { ROOM, isShoeCloak, minShort } from '../rooms'
import { NANDO, carveFloor } from '../carve'
import { sharedEdge } from '../derive'
import { isPrivateRoom, storageOf } from '../closets'
import { ABSORB_ITER, BATCH, CLOSET_DEPTH, CLOSET_LEN, COMPACT_ITER, FIX_BUDGET, STORE_EXCESS, STORE_MAX, THIN_HALL_W } from './constants'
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
  /** 2F: 1F の部屋（クローゼットを切り出す辺を、内壁が 1F の壁線に乗る辺から選ぶ） */
  lower?: readonly Rect[]
  /** 玄関の形を守る（既定 true。計測専用に false） */
  entryShape?: boolean
}

export interface RepairStats {
  /** 採用した吸収・スライドの数 */
  absorbMoves: number
  /** 切り出したクローゼットの数 */
  closets: number
  /** ホール片の収納化（1c）で作ったクローゼット・納戸の数（closets の内数） */
  hallStores: number
  /** carveFloor の結果を採った階の数 */
  carved: number
  /** 検証（floorViolations）を回した回数 */
  evals: number
}

export const newRepairStats = (): RepairStats => ({ absorbMoves: 0, closets: 0, hallStores: 0, carved: 0, evals: 0 })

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
 * (1b) 圧縮（PR4）: 部屋を矩形のまま動かし・広げて、ホール面積（細いホールは重く）を減らす。違反が増えない動きだけ採る。
 * (1c) ホール片の収納化（PR4）: 余りのホールを個室のクローゼットか納戸にする（定数は constants.ts の STORE_MAX）。
 * (2) 個室のクローゼットの切り出し（厚さ 2・長さ 4〜8。WIC のある階の主寝室は切り出さない。R-SPACE-54。2F は内壁が 1F の壁線に乗る辺を先に試す）。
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
  // 1F の壁（2F の修復だけ）の単位長の壁片
  let lowerAll: Set<string> | null = null
  if (ctx.lower) {
    lowerAll = new Set<string>()
    for (const q of ctx.lower) {
      for (let x = q.x; x < q.x + q.w; x++) { lowerAll.add(`h${x},${q.y}`); lowerAll.add(`h${x},${q.y + q.h}`) }
      for (let y = q.y; y < q.y + q.h; y++) { lowerAll.add(`v${q.x},${y}`); lowerAll.add(`v${q.x + q.w},${y}`) }
    }
  }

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

  // (1b) 圧縮（PR4）: 部屋を矩形のまま動かし（水回りの移動も可）・広げて、ホールの面積（細いホールは重く）を減らす。
  // 採るのは、費用が下がり、違反が増えないときだけ。費用 = ホール面積 + THIN_HALL_W × 短辺 2 以下のホールの面積
  if (v === 0 && COMPACT_ITER > 0) {
    const cost = (rs: readonly Room[]) => {
      let c = 0
      for (const r of rs) if (r.type === 'hall') c += r.area + (Math.min(r.w, r.h) <= 2 ? THIN_HALL_W * r.area : 0)
      return c
    }
    for (let iter = 0; iter < COMPACT_ITER; iter++) {
      const base = cost(cur)
      const gAll = new Grid(W, H, plate)
      for (const r of solid) gAll.put(r.x, r.y, r.w, r.h)
      type Mv = { i: number; kind: 'ext' | 'slide'; side: Side; t: number; gain: number; nr: Room }
      const mvs: Mv[] = []
      const hallCells = new Set<number>()
      for (const h of cur) if (h.type === 'hall') for (let y = h.y; y < h.y + h.h; y++) for (let x = h.x; x < h.x + h.w; x++) hallCells.add(y * W + x)
      solid.forEach((r, i) => {
        if (r.type === 'stair' || r.type === 'void' || isShoeCloak(r) || r.type === 'entry' || r.type === 'doma') return
        const absorbs = !NO_ABSORB.has(r.type)
        for (const side of SIDES) {
          for (let t = 1; t <= 3; t++) {
            // 動かす先の帯（t セル分）が空いているか。ext は帯の分だけ広げ、slide は帯へ動いて反対側を空ける
            const strip: Rect =
              side === 'N' ? { x: r.x, y: r.y - t, w: r.w, h: t }
              : side === 'S' ? { x: r.x, y: r.y + r.h, w: r.w, h: t }
              : side === 'W' ? { x: r.x - t, y: r.y, w: t, h: r.h }
              : { x: r.x + r.w, y: r.y, w: t, h: r.h }
            if (!gAll.free(strip.x, strip.y, strip.w, strip.h)) break
            let inMouthCell = false
            for (let yy = strip.y; yy < strip.y + strip.h && !inMouthCell; yy++) for (let xx = strip.x; xx < strip.x + strip.w; xx++) if (inMouth(xx, yy)) { inMouthCell = true; break }
            if (inMouthCell) break
            let gain = 0
            for (let yy = strip.y; yy < strip.y + strip.h; yy++) for (let xx = strip.x; xx < strip.x + strip.w; xx++) if (hallCells.has(yy * W + xx)) gain++
            if (absorbs) {
              const nw = side === 'W' || side === 'E' ? r.w + t : r.w
              const nh = side === 'N' || side === 'S' ? r.h + t : r.h
              if (nw * nh <= ROOM[r.type].maxArea && Math.max(nw, nh) / Math.min(nw, nh) <= 3) {
                const nr: Room = { ...r, w: nw, h: nh, area: nw * nh }
                if (side === 'N') nr.y -= t
                if (side === 'W') nr.x -= t
                mvs.push({ i, kind: 'ext', side, t, gain, nr })
              }
            }
            if (t <= 2) {
              const nr: Room = { ...r }
              if (side === 'N') nr.y -= t
              else if (side === 'S') nr.y += t
              else if (side === 'W') nr.x -= t
              else nr.x += t
              mvs.push({ i, kind: 'slide', side, t, gain, nr })
            }
          }
        }
      })
      // 費用が下がる動きだけを、下がり幅の大きい順（同点は乱数）に並べる
      const scored: { m: Mv; d: number; nc: Room[] }[] = []
      for (const m of mvs) {
        const ns = solid.map((q, i) => (i === m.i ? m.nr : q))
        const nc = assemble(W, H, plate, ns)
        const d = base - cost(nc)
        if (d > 0) scored.push({ m, d: d + rng() * 0.5, nc })
      }
      scored.sort((a, b) => b.d - a.d)
      let moved = false
      for (let a = 0; a < Math.min(scored.length, 4) && !moved; a++) {
        const { m, nc } = scored[a] as (typeof scored)[number]
        if (nc.some(isHallFragment)) continue
        const nv = count(nc)
        if (nv <= v) {
          solid = solid.map((q, i) => (i === m.i ? m.nr : q))
          cur = nc
          v = nv
          moved = true
          stat.absorbMoves++
        }
      }
      if (!moved) break
    }
  }

  // (1c) ホール片の収納化（PR4）: 余りのホール（矩形）を、収納のない個室のクローゼット（奥行 2・長さ 4〜8）か、持ち主のない納戸（面積 6〜16）にする。
  // 採るのは違反が 0 のまま（到達可能性・動線ガードを含む）で、ホール片が増えないときだけ
  // 余りが大きい階だけ（階段の口 + 床の 6% を超えるホールがあるとき）。小さい余りは収納にしない（必要なホール・通路まで削らない）
  const hallArea = (rs: readonly Room[]) => rs.reduce((n, r) => n + (r.type === 'hall' ? r.area : 0), 0)
  if (v === 0 && hallArea(cur) > (mouth ? mouth.w * mouth.h : 0) + STORE_EXCESS * plate.W * plate.H) {
    const hasWic1 = solid.some((r) => r.type === 'wic')
    let stores = 0
    for (let guard = 0; guard < 6; guard++) {
      const halls = cur.filter((r) => r.type === 'hall').sort((a, b) => b.area - a.area)
      let done = false
      for (const h of halls) {
        const m = Math.min(h.w, h.h)
        const long = Math.max(h.w, h.h)
        let made: Room | null = null
        if (m === 2 && long >= CLOSET_LEN[0] && long <= CLOSET_LEN[1]) {
          const owner = solid.find((p) => isPrivateRoom(p) && !storageOf(cur, p) && !(p.type === 'master' && hasWic1) && sharedEdge(p, h) !== null)
          if (owner) {
            made = mk('closet', h.x, h.y, h.w, h.h)
            made.of = { dx: owner.x - h.x, dy: owner.y - h.y }
          }
        }
        if (!made && stores < STORE_MAX && m >= 2 && h.area >= ROOM.store.minArea && h.area <= ROOM.store.maxArea) {
          made = mk('store', h.x, h.y, h.w, h.h, NANDO)
        }
        let ns: Room[] = []
        let nc: Room[] = []
        if (made) {
          ns = [...solid, made]
          nc = assemble(W, H, plate, ns)
          if (nc.some(isHallFragment) || count(nc) !== 0) made = null
        }
        // 面積 16 を超えるホールは、角から納戸の大きさ（面積 6〜16・短辺 2 以上・縦横比 3 以下）を切り出す。大きい順に試す
        if (!made && stores < STORE_MAX && h.area > ROOM.store.maxArea && m >= 2) {
          const subs: { w: number; h: number }[] = []
          for (let sw = 2; sw <= h.w; sw++) for (let sh = 2; sh <= h.h; sh++) {
            const a = sw * sh
            if (a >= ROOM.store.minArea && a <= ROOM.store.maxArea && Math.max(sw, sh) / Math.min(sw, sh) <= 3) subs.push({ w: sw, h: sh })
          }
          subs.sort((a, b) => b.w * b.h - a.w * a.h)
          for (const sb of subs.slice(0, 3)) {
            for (const [cx, cy] of [[h.x, h.y], [h.x + h.w - sb.w, h.y], [h.x, h.y + h.h - sb.h], [h.x + h.w - sb.w, h.y + h.h - sb.h]] as const) {
              const cand = mk('store', cx, cy, sb.w, sb.h, NANDO)
              const ns2 = [...solid, cand]
              const nc2 = assemble(W, H, plate, ns2)
              if (nc2.some(isHallFragment) || count(nc2) !== 0) continue
              made = cand; ns = ns2; nc = nc2
              break
            }
            if (made) break
          }
        }
        if (!made) continue
        solid = ns
        cur = nc
        if (made.type === 'store') stores++
        stat.closets++
        stat.hallStores++
        done = true
        break
      }
      if (!done) break
    }
  }

  // (2) 個室のクローゼット（違反が残る階は不通過のままなので切り出さない）
  if (v === 0) {
    const hasWic = solid.some((r) => r.type === 'wic')
    for (const i of shuffle(rng, solid.map((_, k) => k))) {
      const p = solid[i] as Room
      if (!isPrivateRoom(p) || storageOf(cur, p)) continue
      if (p.type === 'master' && hasWic) continue
      let order = shuffle(rng, SIDES)
      if (lowerAll) {
        // 内壁（切り出す厚さ 2 の奥の線）が 1F の壁線に乗る長さの大きい辺を先に試す（同点は乱数順のまま）
        const onWall = (side: Side) => {
          let n = 0
          if (side === 'N') for (let x = p.x; x < p.x + p.w; x++) n += lowerAll.has(`h${x},${p.y + CLOSET_DEPTH}`) ? 1 : 0
          else if (side === 'S') for (let x = p.x; x < p.x + p.w; x++) n += lowerAll.has(`h${x},${p.y + p.h - CLOSET_DEPTH}`) ? 1 : 0
          else if (side === 'W') for (let y = p.y; y < p.y + p.h; y++) n += lowerAll.has(`v${p.x + CLOSET_DEPTH},${y}`) ? 1 : 0
          else for (let y = p.y; y < p.y + p.h; y++) n += lowerAll.has(`v${p.x + p.w - CLOSET_DEPTH},${y}`) ? 1 : 0
          return n
        }
        order = order.map((sd, k) => ({ sd, k, n: onWall(sd) })).sort((a, b) => b.n - a.n || a.k - b.k).map((e) => e.sd)
      }
      for (const side of order) {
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
