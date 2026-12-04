// 列の積み（GEN_VERSION 10。R-SPACE-43・R-SPACE-46）。フレームワーク非依存の純 TypeScript
import type { FloorRect, FloorRules, Room, RoomType } from './types'
import { ROOM, minShort, ENTRY_HALL, ENTRY_MAX_D, NAME_ENTRY_DOMA, NAME_KITCHEN_PANTRY, bandHall, ownerMap } from './rooms'
import { sharedEdge } from './derive'
import { validateRooms } from './validate'
import { isPrivateRoom, ownersShare, storageOf } from './closets'

const NO_STACK: ReadonlySet<RoomType> = new Set<RoomType>(['ldk', 'hall', 'stair', 'void', 'closet', 'store'])
const maxOf = (r: Room) =>
  r.name === NAME_KITCHEN_PANTRY ? ROOM.kitchen.maxArea + ROOM.pantry.maxArea : r.name === NAME_ENTRY_DOMA ? ROOM.entry.maxArea + ROOM.doma.maxArea : ROOM[r.type].maxArea
const minOf = (r: Room) => Math.max(r.minArea || 0, 0)
const isEntrance = (r: Room) => r.type === 'entry' || r.type === 'doma'
/** 奥行の上限を超える玄関・土間か（R-SPACE-50。ホール側に残り 2 以上が取れるものだけ） */
const tooDeep = (r: Room, rules: FloorRules) => !rules.oldEntry && isEntrance(r) && r.h > ENTRY_MAX_D && r.h - 2 >= Math.max(minShort(r.type), 2)

/** of を持ち主の同一性から付け直したコピー */
function withOwners(rooms: Room[], owner: Map<Room, Room>): Room[] {
  for (const r of rooms) {
    const o = owner.get(r)
    if (o) r.of = { dx: o.x - r.x, dy: o.y - r.y }
  }
  return rooms
}

/**
 * 玄関ホールの帯 fill を「玄関ホール（幅 w−2）＋玄関収納（幅 2。持ち主は玄関・土間）」に分けた階（R-SPACE-51）。西側の収納を先に試す。
 * 幅 4 未満・収納の面積が範囲外・どちらの側も検証か持ち主との辺の共有を満たさないときは null
 */
function withEntryStore(
  stub: Room, fresh: () => { copy: Room[]; nmain: Room; owner: Map<Room, Room> }, plate: FloorRect, rules: FloorRules,
): Room[] | null {
  const area = 2 * stub.h
  if (stub.w < 4 || area < ROOM.store.minArea || area > ROOM.store.maxArea) return null
  for (const west of [true, false]) {
    const { copy, nmain, owner } = fresh()
    const store: Room = { type: 'store', name: '収納', x: west ? stub.x : stub.x + stub.w - 2, y: stub.y, w: 2, h: stub.h, area, target: 8, minArea: ROOM.store.minArea }
    const hall: Room = { ...stub, x: west ? stub.x + 2 : stub.x, w: stub.w - 2, area: (stub.w - 2) * stub.h }
    owner.set(store, nmain)
    const next = withOwners([...copy, nmain, hall, store], owner)
    if (ownersShare(next) && validateRooms(next, plate, rules)) return next
  }
  return null
}

/** 同じ y・高さで東西に隣り合う玄関ホールを1室にまとめる（R-SPACE-51。検証と持ち主との辺の共有を満たすときだけ） */
function mergeEntryHalls(rooms: Room[], plate: FloorRect, rules: FloorRules): Room[] {
  const halls = rooms.filter((r) => r.name === ENTRY_HALL)
  for (const a of halls) {
    const b = halls.find((q) => q !== a && q.y === a.y && q.h === a.h && q.x === a.x + a.w)
    if (!b) continue
    const merged: Room = { ...a, w: a.w + b.w, area: (a.w + b.w) * a.h }
    const rest = rooms.filter((r) => r !== a && r !== b)
    const copy = rest.map((r) => ({ ...r }))
    const toNew = (r: Room) => (r === a || r === b ? merged : copy[rest.indexOf(r)])
    const owner = new Map<Room, Room>()
    for (const [s, o] of ownerMap(rooms)) {
      const ns = toNew(s)
      const no = toNew(o)
      if (ns && no) owner.set(ns, no)
    }
    const next = withOwners([...copy, merged], owner)
    if (ownersShare(next) && validateRooms(next, plate, rules)) return mergeEntryHalls(next, plate, rules)
  }
  return rooms
}

/**
 * 列の積み: 最大面積を超えた部屋（LDK・ホール・階段・吹抜・収納系を除く）を、主室＋付属に割る。
 * 帯の高さ方向（H 分割）を先に、だめなら幅方向（V 分割）。付属の持ち主は、隣の収納のない個室（クローゼット）→ 主室（洗面・ランドリー・キッチン・主寝室・玄関・土間）→ ホール → 隣の洗面・ランドリー・LDK・玄関・土間 の順に試す。
 * 玄関は南（外壁・玄関ドア）を主室にし、ホール側の残りを「玄関ホール」（type hall）にする。
 * 玄関・土間は、最大面積を超えていなくても奥行が ENTRY_MAX_D を超えれば割り、残りの帯の幅が足りれば玄関収納を分け、最後に隣り合う玄関ホールをまとめる
 * （R-SPACE-50・51。フォールバックの規則 rules.oldEntry ではしない）。
 * 採るのは validateRooms・持ち主との辺の共有を満たすときだけ
 */
export function stackOvers(rooms0: readonly Room[], plate: FloorRect, rules: FloorRules = {}): Room[] {
  let rooms = rooms0.map((r) => ({ ...r }))
  const hall0 = bandHall(rooms)
  if (!hall0) return rooms
  for (let pass = 0; pass < 3; pass++) {
    const targets = rooms.filter((r) => !NO_STACK.has(r.type) && !r.of && (r.w * r.h > maxOf(r) || tooDeep(r, rules)) && r.name !== ENTRY_HALL)
    if (!targets.length) break
    for (const t0 of targets) {
      const cur = rooms.find((q) => q.x === t0.x && q.y === t0.y && q.type === t0.type)
      if (!cur) continue
      const hall = bandHall(rooms)
        if (!hall) continue
      const north = cur.y + cur.h <= hall.y // ホールが南
      const south = cur.y >= hall.y + hall.h // ホールが北
      const mx = maxOf(cur)
      const need = Math.max(minShort(cur.type), 2)
      const cands: { main: Room; fill: Room }[] = []
      // H 分割（帯の高さ方向）。付属は厚さ 2・面積 16 以下（R-ROOM-09）。主室が最大面積に収まらなければ、厚さ 2 だけ削る（次の周回でもう一度削れる）
      const hm = Math.max(need, Math.ceil(minOf(cur) / cur.w), cur.h - 2)
      if ((north || south) && cur.h - hm === 2 && cur.w * 2 <= ROOM.store.maxArea) {
        const fh = 2
        for (const fillHallSide of [true, false]) {
          if (cur.type === 'entry' || cur.type === 'doma') {
            if (!south || !fillHallSide) continue
          }
          // 洗濯機の部屋は、付属をホールと反対側に付けて、ホールからの入口を塞がない（carveWetOvers と同じ向き）
          if ((cur.type === 'wash' || cur.type === 'laundry') && fillHallSide) continue
          const fillTop = north ? !fillHallSide : fillHallSide
          const fill: Room = { ...cur, y: fillTop ? cur.y : cur.y + hm, h: fh, area: cur.w * fh }
          const main: Room = { ...cur, y: fillTop ? cur.y + fh : cur.y, h: hm, area: cur.w * hm }
          cands.push({ main, fill })
        }
      }
      // 玄関は、玄関ホールで最大面積まで一度に削る（玄関ホールは収納でないので厚さの制限なし）
      if ((cur.type === 'entry' || cur.type === 'doma') && south) {
        const he = Math.max(need, Math.ceil(minOf(cur) / cur.w), Math.floor(mx / cur.w))
        if (cur.h - he >= 2) {
          const fh = cur.h - he
          cands.unshift({ fill: { ...cur, h: fh, area: cur.w * fh }, main: { ...cur, y: cur.y + fh, h: he, area: cur.w * he } })
        }
        // 奥行の上限で割る候補を最優先にする（最小面積で決まる奥行は上限より優先）
        if (tooDeep(cur, rules)) {
          const hd = Math.max(Math.ceil(minOf(cur) / cur.w), Math.min(ENTRY_MAX_D, cur.h - 2))
          const fh = cur.h - hd
          if (fh >= 2) cands.unshift({ fill: { ...cur, h: fh, area: cur.w * fh }, main: { ...cur, y: cur.y + fh, h: hd, area: cur.w * hd } })
        }
      }
      // V 分割（幅方向）。付属は厚さ 2・面積 16 以下
      if (cur.type !== 'entry' && cur.type !== 'doma') {
        const wm = Math.max(need, Math.ceil(minOf(cur) / cur.h), cur.w - 2)
        if (cur.w - wm === 2 && cur.h * 2 <= ROOM.store.maxArea) {
          const fw = 2
          // 洗濯機の部屋（洗面・ランドリー）は、東西の外壁に接していたら、付属を外壁と反対側に付けて接し方を失わない（勝手口 B・R-FLOW-07）
          const wallW = cur.x === plate.x
          const wallE = cur.x + cur.w === plate.x + plate.W
          const keepWall = cur.type === 'wash' || cur.type === 'laundry'
          for (const left of [true, false]) {
            if (keepWall && ((left && wallW) || (!left && wallE))) continue
            const fill: Room = { ...cur, x: left ? cur.x : cur.x + wm, w: fw, area: fw * cur.h }
            const main: Room = { ...cur, x: left ? cur.x + fw : cur.x, w: wm, area: wm * cur.h }
            cands.push({ main, fill })
          }
        }
      }
      let done = false
      const base = rooms.filter((r) => r !== cur)
      /** base のコピーと main を作り、既存の付属の持ち主（同一性）を引き継ぐ。cur の付属は main に付け替える */
      const fresh = (main: Room) => {
        const copy = base.map((r) => ({ ...r }))
        const nmain = { ...main }
        const owner = new Map<Room, Room>()
        for (const [r, o] of ownerMap([...base, cur])) {
          const c = copy[base.indexOf(r)]
          if (!c) continue
          if (o === cur) owner.set(c, nmain)
          else { const oc = copy[base.indexOf(o)]; if (oc) owner.set(c, oc) }
        }
        return { copy, nmain, owner }
      }
      for (const { main, fill } of cands) {
        if (done) break
        // 付属は収納の最小面積（6）以上（玄関ホールは対象外）
        if (cur.type !== 'entry' && cur.type !== 'doma' && fill.w * fill.h < ROOM.store.minArea) continue
        if (cur.type === 'entry' || cur.type === 'doma') {
          const { copy, nmain, owner } = fresh(main)
          const stub: Room = { type: 'hall', name: ENTRY_HALL, x: fill.x, y: fill.y, w: fill.w, h: fill.h, area: fill.area, target: 0, minArea: 0 }
          const split = rules.oldEntry ? null : withEntryStore(stub, () => fresh(main), plate, rules)
          if (split) { rooms = split; done = true; continue }
          const next = withOwners([...copy, nmain, stub], owner)
          if (ownersShare(next) && validateRooms(next, plate, rules)) { rooms = next; done = true }
          continue
        }
        // 付属の持ち主の候補（base の添字、-1 = 主室）
        const probe = fresh(main)
        const pool = [...probe.copy, probe.nmain]
        const idxOf = (o: Room) => (o === probe.nmain ? -1 : probe.copy.indexOf(o))
        const nb = pool.filter((o) => sharedEdge(o, fill) !== null)
        const ownerCands: number[] = [...new Set([
          ...nb.filter((o) => isPrivateRoom(o) && storageOf(pool, o) === undefined),
          ...(['wash', 'laundry', 'kitchen', 'master', 'entry', 'doma'].includes(probe.nmain.type) ? [probe.nmain] : []),
          ...nb.filter((o) => o.type === 'hall'),
          ...nb.filter((o) => ['wash', 'laundry', 'ldk', 'entry', 'doma'].includes(o.type) && o !== probe.nmain),
        ].map(idxOf))]
        for (const oi of ownerCands) {
          const { copy, nmain, owner } = fresh(main)
          const o = oi < 0 ? nmain : copy[oi]
            if (!o) continue
          const asCloset = isPrivateRoom(o) && Math.min(fill.w, fill.h) >= 2 && Math.max(fill.w, fill.h) >= 4 && fill.area <= ROOM.closet.maxArea
          const f: Room = {
            type: asCloset ? 'closet' : 'store', name: asCloset ? 'CL' : '収納', x: fill.x, y: fill.y, w: fill.w, h: fill.h, area: fill.area,
            target: 8, minArea: ROOM[asCloset ? 'closet' : 'store'].minArea,
          }
          owner.set(f, o)
          const next = withOwners([...copy, nmain, f], owner)
          if (ownersShare(next) && validateRooms(next, plate, rules)) { rooms = next; done = true; break }
        }
      }
    }
  }
  return rules.oldEntry ? rooms : mergeEntryHalls(rooms, plate, rules)
}

