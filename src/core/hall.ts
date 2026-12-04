import type { FloorRect, FloorRules, Room, RoomType } from './types'
import { ROOM, bandHall, ownerMap, rewriteOf } from './rooms'
import { CLOSET_MAX_LEN } from './slicing'
import { HALL_RULES, mouthRuleOk } from './circulation'
import { validateRooms } from './validate'
import { hasHouseworkLoopIn } from './loop'
import { carveFloor } from './carve'
import { ownersShare, privateStorageOf } from './closets'

/**
 * ホール帯の端の吸収（GEN_VERSION 6。仕様 §6.1、A3）。割り付けの後・carve の前に、階ごとに行う。
 * ホール帯の西端 → 東端の順に、各端で、ホール帯に接する北帯・南帯の部屋の境界の x を候補にし、切り取りが長い順に試す。
 * 候補 c について、端から c までの区間を北帯または南帯の部屋が「ちょうど覆う」側を選び（両側とも覆えるときは LDK か玄関を含む側を先に）、
 * その部屋の高さを +2 して（南帯の部屋は y を −2）ホール帯の区間を吸収する。
 * 吸収した後の階が、ハード制約（validateRooms: 到達可能性・最小の短辺・水回りの隣接・外壁接触・ホールの長さ・階段の口・動線のガード）と、
 * 付属収納の持ち主との辺の共有、階段の口の全幅の条件（mouthRuleOk）、玄関・土間は吸収しないこと（entryNoAbsorb。フォールバックの規則 rules.oldEntry では最大面積を超えないとき（entryMaxOnly）だけ吸収する）、個室収納が減らないこと（keepStorage。吸収が、ホール帯の端の収納化（carve）より先に端を取って個室のクローゼットを奪わない）を満たすときだけ採る。満たさなければ次の候補（短い切り取り）。
 * 水回り（洗面・浴室・トイレ・ランドリー）・階段・吹抜は吸収しない。
 * 回遊動線を選んだ条件の 1F（rules.kaiyu。GEN_VERSION 12）は、各端で2周する: 第1周は吸収の後の階に家事回遊（loop.ts）がある切り取りだけを採り、
 * この周に限り北帯の洗面・ランドリーも吸収してよい。第1周で見つからなければ（またはすでに家事回遊があれば）通常の規則で切る。純関数: rooms は書き換えず新しい配列を返す
 */
const ABSORBABLE: ReadonlySet<RoomType> = new Set<RoomType>([
  'ldk', 'master', 'bed', 'study', 'washitsu', 'entry', 'doma', 'kitchen', 'wic', 'pantry', 'store', 'closet',
])
/** 回遊動線の第1周（R-SPACE-48）に限り、北帯から吸収してよい洗濯機の部屋（浴室・トイレは不可） */
const LOOP_ABSORBABLE: ReadonlySet<RoomType> = new Set<RoomType>(['wash', 'laundry'])
/** 吸収の高さ（セル）。ホール帯の高さと同じ */
const ABSORB = 2

/** 玄関・土間がホール帯の端を吸収してよいか: 通常は不可（R-SPACE-52）。フォールバックの規則では、吸収後も最大面積を超えないときだけ */
const entryMayAbsorb = (r: Room, rules: FloorRules): boolean =>
  rules.oldEntry || !HALL_RULES.entryNoAbsorb ? !HALL_RULES.entryMaxOnly || r.w * (r.h + ABSORB) <= ROOM[r.type].maxArea : false

/** 吸収で LDK・玄関へ面積を戻すため、LDK か玄関を含む側を先に試す */
const priority = (rs: Room[]) => (rs.some((r) => r.type === 'ldk' || r.type === 'entry') ? 0 : 1)

/** 収納化（carve）の後に、収納のある個室（主寝室・洋室）の数 */
function storedCount(rooms: readonly Room[], rules: FloorRules): number {
  return privateStorageOf(carveFloor(rooms, rules)).with
}

export function trimHall(rooms0: readonly Room[], plate: FloorRect, rules: FloorRules = {}): Room[] {
  let rooms = rooms0.slice()
  // 吸収の前（= 収納化だけ行った場合）の、収納のある個室の数。必要になったときだけ計算する
  let base: number | undefined
  for (const end of ['W', 'E'] as const) {
    const hall = bandHall(rooms)
    if (!hall) return rooms
    const north = rooms.filter((r) => r.y + r.h === hall.y)
    const south = rooms.filter((r) => r.y === hall.y + hall.h)
    const bounds = new Set<number>()
    for (const r of [...north, ...south]) {
      bounds.add(r.x)
      bounds.add(r.x + r.w)
    }
    const cuts = [...bounds].filter((c) => c > hall.x && c < hall.x + hall.w).sort((a, b) => (end === 'W' ? b - a : a - b))
    let done = false
    // 回遊動線の 1F（R-SPACE-48）: まだ家事回遊がなければ、第1周でそれができる切り取りだけを探し、なければ第2周で通常どおり切る
    const passes = rules.kaiyu && !hasHouseworkLoopIn(rooms) ? [true, false] : [false]
    for (const [loopPass, c] of passes.flatMap((p) => cuts.map((c): [boolean, number] => [p, c]))) {
      if (done) break
      const lo = end === 'W' ? hall.x : c
      const hi = end === 'W' ? c : hall.x + hall.w
      // 残るホールの長さの下限は、検証の前に弾く（長い切り取りから試すので、短すぎる残りはここで捨てる）
      if (hall.w - (hi - lo) < HALL_RULES.minHallLen) continue
      const sides: { side: 'N' | 'S'; rs: Room[] }[] = []
      for (const side of ['S', 'N'] as const) {
        const rs = (side === 'N' ? north : south).filter((r) => r.x >= lo && r.x + r.w <= hi)
        if (rs.reduce((s, r) => s + r.w, 0) !== hi - lo) continue
        if (!rs.every((r) => (ABSORBABLE.has(r.type) || (loopPass && side === 'N' && LOOP_ABSORBABLE.has(r.type))) && !(r.type === 'closet' && r.h + ABSORB > CLOSET_MAX_LEN))) continue
        if (rs.some((r) => (r.type === 'entry' || r.type === 'doma') && !entryMayAbsorb(r, rules))) continue
        sides.push({ side, rs })
      }
      sides.sort((a, b) => priority(a.rs) - priority(b.rs))
      for (const { side, rs } of sides) {
        const next = absorb(rooms, hall, end, lo, hi, side, rs)
        if (loopPass && !hasHouseworkLoopIn(next)) continue
        if (!(ownersShare(next) && mouthRuleOk(next, rules) && validateRooms(next, plate, rules))) continue
        if (HALL_RULES.keepStorage) {
          base ??= storedCount(rooms0, rules)
          if (storedCount(next, rules) < base) continue
        }
        rooms = next
        done = true
        break
      }
    }
  }
  return rooms
}

/** hall の end 側の区間 [lo,hi) を、side 側の部屋 rs が吸収した後の部屋の配列（持ち主の対応は部屋の同一性で引き継ぐ） */
function absorb(rooms: readonly Room[], hall: Room, end: 'W' | 'E', lo: number, hi: number, side: 'N' | 'S', rs: Room[]): Room[] {
  const copy = rooms.map((r) => ({ ...r }))
  const idx = new Map(rooms.map((r, i) => [r, i]))
  const owner = ownerMap(copy)
  const nh = copy[idx.get(hall) ?? -1]
  if (!nh) return copy
  if (end === 'W') nh.x = hi
  nh.w = hall.w - (hi - lo)
  nh.area = nh.w * nh.h
  for (const r of rs) {
    const nr = copy[idx.get(r) ?? -1]
    if (!nr) continue
    if (side === 'S') nr.y -= ABSORB
    nr.h += ABSORB
    nr.area = nr.w * nr.h
  }
  rewriteOf(copy, owner)
  return copy
}
