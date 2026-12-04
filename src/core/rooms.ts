import type { Cell, Room, RoomDef, RoomType } from './types'

/** 部屋タイプ定義: target/minArea/maxArea は単位² */
export const ROOM: Record<RoomType, RoomDef> = {
  ldk:      { name: 'LDK',        cat: 'living', target: 124, minArea: 72, maxArea: 220 },
  kitchen:  { name: 'キッチン',   cat: 'living', target: 34,  minArea: 24, maxArea: 52 },
  master:   { name: '主寝室',     cat: 'bed',    target: 62,  minArea: 40, maxArea: 96 },
  bed:      { name: '洋室',       cat: 'bed',    target: 46,  minArea: 28, maxArea: 76 },
  study:    { name: '書斎',       cat: 'bed',    target: 30,  minArea: 22, maxArea: 48 },
  washitsu: { name: '和室',       cat: 'bed',    target: 48,  minArea: 36, maxArea: 72 },
  bath:     { name: '浴室',       cat: 'water',  target: 16,  minArea: 16, maxArea: 20 },
  wash:     { name: '洗面',       cat: 'water',  target: 16,  minArea: 12, maxArea: 26 },
  wc:       { name: 'トイレ',     cat: 'water',  target: 9,   minArea: 8,  maxArea: 14 },
  laundry:  { name: 'ランドリー', cat: 'water',  target: 16,  minArea: 12, maxArea: 24 },
  pantry:   { name: 'パントリー', cat: 'store',  target: 12,  minArea: 8,  maxArea: 20 },
  wic:      { name: 'WIC',        cat: 'store',  target: 16,  minArea: 12, maxArea: 28 },
  store:    { name: '収納',       cat: 'store',  target: 8,   minArea: 6,  maxArea: 16 },
  closet:   { name: 'クローゼット', cat: 'store', target: 8,   minArea: 8,  maxArea: 16 },
  entry:    { name: '玄関',       cat: 'circ',   target: 16,  minArea: 12, maxArea: 26 },
  doma:     { name: '土間',       cat: 'circ',   target: 24,  minArea: 16, maxArea: 44 },
  hall:     { name: 'ホール',     cat: 'circ',   target: 0,   minArea: 0,  maxArea: 999 },
  stair:    { name: '階段',       cat: 'circ',   target: 24,  minArea: 16, maxArea: 40 },
  void:     { name: '吹抜',       cat: 'void',   target: 0,   minArea: 0,  maxArea: 999 },
}

/** 居室（外壁に接して採光が必要な部屋） */
export const HABITABLE: Partial<Record<RoomType, true>> = {
  ldk: true, master: true, bed: true, study: true, washitsu: true,
}

/** ドアの経由点（これらに隣接していれば原則ドアを付けられる） */
export const VIA: Partial<Record<RoomType, true>> = {
  entry: true, hall: true, ldk: true, doma: true, wash: true, stair: true,
}

/** 最小の短辺（セル、芯々）。ない種別は対象外（design.md 7.2、R-ROOM-03）。LDK・階段・ホール・吹抜・収納は対象外 */
export const MIN_SHORT: Partial<Record<RoomType, number>> = {
  master: 6, bed: 5, study: 5, washitsu: 5,
  bath: 3, wash: 3, wc: 2, laundry: 3,
  kitchen: 3, pantry: 2, wic: 3, closet: 2,
  entry: 3, doma: 3,
}
/**
 * 玄関として扱う部屋。「玄関・土間」の結合セル（type doma）は玄関を兼ねるので、entry がなければ doma を返す。
 * 外開きドアの描画（FloorSvg）・来客動線の起点（flow）が共有する
 */
export function findEntry<T extends Room>(rooms: readonly T[]): T | undefined {
  return rooms.find((r) => r.type === 'entry') ?? rooms.find((r) => r.type === 'doma')
}
/** 玄関ホール（列の積みで玄関・土間の北に作るホール。GEN_VERSION 10。R-SPACE-46）の表示名 */
export const ENTRY_HALL = '玄関ホール'
export const isEntryHall = (r: Room): boolean => r.type === 'hall' && r.name === ENTRY_HALL
/** 帯のホール（玄関ホールを除く最初のホール）。ホールが1室しかない階ではそのホール */
export function bandHall<T extends Room>(rooms: readonly T[]): T | undefined {
  return rooms.find((r) => r.type === 'hall' && r.name !== ENTRY_HALL)
}
/**
 * 玄関の形（GEN_VERSION 14。R-SPACE-50）: 玄関・土間（結合セル「玄関・土間」を含む）の割り付けの幅の下限と、奥行の上限（セル）。
 * 結合セルは最小面積で決まる奥行が上限より優先する。MIN_SHORT（ハード制約）は変えない。
 * 条件単位のフォールバック（Variant.oldEntry。R-SPACE-53）ではどちらも掛けない
 */
export const ENTRY_MIN_W = 4
export const ENTRY_MAX_D = 5
/** 結合セル（slicing の layoutBand がクラスタを結合したとき）の表示名。stack の最大面積の判定が名前で引く */
export const NAME_ENTRY_DOMA = '玄関・土間'
export const NAME_KITCHEN_PANTRY = 'キッチン・パントリー'
/** 玄関の隣のシューズクローク（リビング階段の変種・こだわり shoeCloak。種別は store）の表示名。carve は付け替えず、納戸にも改名しない */
export const NAME_SC = 'SC'
export const isShoeCloak = (r: Room): boolean => r.type === 'store' && r.name === NAME_SC

/** 付属収納 s の持ち主（Room.of が指す位置）が o か */
export function isOwnerOf(o: Room, s: Room): boolean {
  return !!s.of && o.x === s.x + s.of.dx && o.y === s.y + s.of.dy
}
/** 付属収納 s の持ち主（rooms の中で Room.of が指す位置の部屋）。of がない・見つからなければ undefined */
export function ownerOf<T extends Room>(rooms: readonly T[], s: Room): T | undefined {
  return s.of ? rooms.find((q) => q !== s && isOwnerOf(q, s)) : undefined
}
/** rooms の付属収納 → 持ち主の対応（座標を動かす作業の前に作る。of は座標が動くと壊れるので、同一性で持つ） */
export function ownerMap(rooms: readonly Room[]): Map<Room, Room> {
  const owner = new Map<Room, Room>()
  for (const r of rooms) {
    const o = ownerOf(rooms, r)
    if (o) owner.set(r, o)
  }
  return owner
}
/** owner の対応から of を書き直す（座標が動いた後に呼ぶ。対応のない部屋の of は消える）。rooms を書き換える */
export function rewriteOf(rooms: readonly Room[], owner: ReadonlyMap<Room, Room>): void {
  for (const r of rooms) delete r.of
  for (const [s, o] of owner) s.of = { dx: o.x - s.x, dy: o.y - s.y }
}
export const minShort = (t: RoomType): number => MIN_SHORT[t] ?? 0

export function cell(type: RoomType, opts?: Partial<Cell>): Cell {
  const d = ROOM[type]
  return {
    type, name: d.name, target: d.target, minArea: d.minArea, maxArea: d.maxArea,
    ...opts,
  }
}

/** 面積（セル×セル）を畳数の文字列にする（1畳=8セル²、整数なら小数点なし） */
export const tatami = (w: number, h: number) => ((w * h) / 8).toFixed(1).replace(/\.0$/, '')
