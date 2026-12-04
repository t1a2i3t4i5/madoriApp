import { CANONICAL, cfgId, isKaiyuCfg, isLivingStairCfg, isPartial, isShoeCloakCfg } from './types'
import type { ArchId, Band, Cell, FeatureKey, FloorRect, FloorRules, Plan, PlanConfig, Room, RoomType, Variant } from './types'
import type { Rng } from './rng'
import { NAME_SC, cell, ownerOf } from './rooms'
import { sharedEdge } from './derive'
import { layoutFloor } from './slicing'
import type { LayoutFloorOpts } from './slicing'
import { carveFloor } from './carve'
import { trimHall } from './hall'
import { stackOvers } from './stack'
import { validateRooms } from './validate'
import { livingStair } from './living'
import { hasHouseworkLoopIn } from './loop'
import { ldkCoversMouth, opensToLdkOnly } from './stair'
import { STAIR_HS } from './stair'
import { privateStorageOf } from './closets'

export type { Rng }

/** アーキタイプ定義（クラスタ単位の帯構成を返す）。floor は 1始まり。 */
export function bandsFor(cfg: PlanConfig, arch: ArchId, floor: number, W?: number): Band[] | null {
  const voidW = W ? (W >= 18 ? 8 : W >= 15 ? 6 : 5) : 8
  const F = cfg.feats
  const has = (k: FeatureKey) => F.indexOf(k) >= 0
  const kids = cfg.rooms - 1 // 主寝室以外の個室数

  if (cfg.floors === 1) {
    if (floor !== 1) return null
    if (arch === 0) {
      // 北に個室+水回り、南にLDK
      const north = [cell('master', { closet: !has('wic') })]
      if (has('wic')) north.push(cell('wic'))
      for (let i = 0; i < kids; i++) north.push(cell('bed', { closet: true, label: '洋室' + (i + 1) }))
      north.push(cell('wash'), cell('bath'), cell('wc'))
      if (has('laundry')) north.push(cell('laundry'))
      const south = [cell('entry')]
      if (has('doma')) south.push(cell('doma'))
      south.push(cell('ldk'))
      if (!has('kitchenFace')) south.push(cell('kitchen'))
      if (has('pantry')) south.push(cell('pantry'))
      if (has('washitsu')) south.push(cell('washitsu'))
      if (has('study')) south.push(cell('study'))
      return [
        { cells: north, minH: 7, maxH: 11 },
        { cells: [cell('hall')], fixedH: 2 },
        { cells: south, minH: 8, maxH: 13 },
      ]
    }
    // arch 1: 主寝室を南西に離し、水回りを北東に集約
    const north = [cell('wash'), cell('bath')]
    if (has('laundry')) north.push(cell('laundry'))
    north.push(cell('wc'))
    for (let i = 0; i < kids; i++) north.push(cell('bed', { closet: true, label: '洋室' + (i + 1) }))
    north.push(cell('store'))
    const south = [cell('master', { closet: !has('wic') })]
    if (has('wic')) south.push(cell('wic'))
    south.push(cell('ldk'))
    if (!has('kitchenFace')) south.push(cell('kitchen'))
    if (has('pantry')) south.push(cell('pantry'))
    south.push(cell('entry'))
    if (has('doma')) south.push(cell('doma'))
    if (has('washitsu')) south.push(cell('washitsu'))
    if (has('study')) south.push(cell('study'))
    return [
      { cells: north, minH: 6, maxH: 10 },
      { cells: [cell('hall')], fixedH: 2 },
      { cells: south, minH: 8, maxH: 13 },
    ]
  }

  /* 2階建て */
  if (floor === 1) {
    const north = [cell('wash'), cell('bath'), cell('wc')]
    if (has('laundry')) north.push(cell('laundry'))
    north.push(cell('stair', { fixedW: 4 }))
    const south = []
    if (has('void')) {
      // 吹抜はLDKの上。LDKを西端に固定
      south.push(cell('ldk'))
      south.push(cell('entry'))
    } else if (arch === 1) {
      south.push(cell('ldk'))
      south.push(cell('entry'))
    } else {
      south.push(cell('entry'))
      south.push(cell('ldk'))
    }
    if (has('doma')) south.splice(1, 0, cell('doma'))
    if (!has('kitchenFace')) south.push(cell('kitchen'))
    if (has('pantry')) south.push(cell('pantry'))
    if (has('washitsu')) south.push(cell('washitsu'))
    if (arch === 2 && has('study')) south.push(cell('study'))
    return [
      { cells: north, minH: 4, maxH: 8 },
      { cells: [cell('hall')], fixedH: 2 },
      { cells: south, minH: 7, maxH: 12 },
    ]
  }

  /* 2階 */
  if (has('void') && arch === 2) {
    // 吹抜アーキタイプ: 主寝室を北へ逃がし、南は吹抜+個室
    const northV = [cell('master', { closet: !has('wic') })]
    if (has('wic')) northV.push(cell('wic'))
    northV.push(cell('wc'), cell('stair', { fixedW: 4 }))
    const southV = [cell('void', { fixedW: voidW })]
    for (let i = 0; i < kids; i++) southV.push(cell('bed', { closet: true, label: '洋室' + (i + 1) }))
    if (has('study')) southV.push(cell('study'))
    return [
      { cells: northV, minH: 7, maxH: 9 },
      { cells: [cell('hall')], fixedH: 2 },
      { cells: southV, minH: 7, maxH: 12 },
    ]
  }
  const south = []
  if (has('void')) south.push(cell('void', { fixedW: voidW }))
  south.push(cell('master', { closet: !has('wic') }))
  if (has('wic')) south.push(cell('wic'))
  let southKids =
    arch === 1 ? kids : arch === 2 ? (kids <= 1 ? 0 : Math.floor((kids - 1) / 2)) : Math.ceil(kids / 2)
  if (has('void') && arch === 1) southKids = Math.max(0, kids - 1)
  for (let i = 0; i < southKids; i++) south.push(cell('bed', { closet: true, label: '洋室' + (i + 1) }))
  const north = [cell('wc')]
  if (kids <= 2 && !has('void')) north.push(cell('store'))
  const northKids = kids - southKids
  for (let i = 0; i < northKids; i++) north.push(cell('bed', { closet: true, label: '洋室' + (southKids + i + 1) }))
  if (has('study') && arch !== 2) north.push(cell('study'))
  north.push(cell('stair', { fixedW: 4 }))
  return [
    { cells: north, minH: 5, maxH: 9 },
    { cells: [cell('hall')], fixedH: 2 },
    { cells: south, minH: 6, maxH: 12 },
  ]
}

export const ARCH_INFO = [
  { suffix: '中廊下で仕切る家', desc: 'ホールを真ん中に通し、公私をきれいに分ける' },
  { suffix: '南に開くLDKの家', desc: 'LDKを南西に大きく取り、個室は静かな側へ' },
  { suffix: '水回りを固めた家', desc: '配管を北側に集約して、家事動線を短く' },
] as const

/** ユニット分解: 従属クラスタ → 先頭（ヘッド）の部屋種別 */
const FOLLOWS: Partial<Record<RoomType, RoomType>> = {
  wic: 'master', bath: 'wash', laundry: 'wash', kitchen: 'ldk', pantry: 'ldk', doma: 'entry',
}

/** 水回りユニット内の並び順（小さいほど西側）: ランドリー → 洗面 → 浴室 */
const WET_ORDER: Partial<Record<RoomType, number>> = { laundry: 0, wash: 1, bath: 2 }

/**
 * 変種を帯に適用する。bands / cells は書き換えず新しく作る。floor は 1始まり。
 * - 帯のセルをユニット（ヘッド+従属: wic→master, bath/laundry→wash, kitchen/pantry→ldk, doma→entry）に
 *   まとめてから並べ直す（ヘッドの相対順は保つ。クラスタの辺共有を常に保証するため正規形でも行う）。
 *   stair は stairEnd 側の端、void と（吹抜ありの1Fの）ldk ユニットは西端に固定し、
 *   rev=true の帯は固定以外のユニット列を逆順にする
 * - bedShift は2Fのみ。個数が足りなければ null
 * - variant.sc の 1F 南帯: 玄関ユニットのすぐ後ろにシューズクロークのユニットを足す（R-STAIR-13。sc の変種を振るのはリビング階段・シューズクロークを選んだ条件だけ）
 * - living（リビング階段を選んだ条件）の 1F 南帯: LDK ユニットを階段側の端に寄せて、ユニット内で LDK を階段側にする（R-STAIR-12。rev は残りのユニットの並びだけを変える）。
 *   吹抜ありは LDK が西端に固定なので、stairEnd=W だけが成立する
 * - variant.endAlign（回遊動線。R-SPACE-49）の 1F: 北帯の水回りユニットと南帯の LDK ユニットを階段と反対の端（平屋は西端）に置き、
 *   LDK ユニットはキッチン・パントリーを外側にする（rev は残りのユニットの並びだけを変える）。吹抜ありの LDK は西端に固定のまま
 */
export function applyVariant(bands: Band[], floor: number, variant: Variant, hasVoid: boolean, living = false): Band[] | null {
  const copy = (b: Band): Band => ({ ...b, cells: b.cells.map((c): Cell => ({ ...c })) })
  const out: Band[] = []
  for (const [bi, b] of bands.entries()) {
    const hasStair = b.cells.some((c) => c.type === 'stair')
    const rev = bi === 0 || bi === 2 ? variant.rev[(floor - 1) * 2 + (bi === 0 ? 0 : 1)] === true : false
    if (b.cells.length <= 1 && !hasStair) {
      out.push(copy(b))
      continue
    }
    // ユニット化（ヘッドが同じ帯にあれば続ける、なければ単独）
    const units: Cell[][] = []
    const headUnit = new Map<RoomType, Cell[]>()
    const followers: Cell[] = []
    for (const c of b.cells) {
      const head = FOLLOWS[c.type]
      if (head && b.cells.some((x) => x.type === head)) followers.push(c)
      else {
        const u = [{ ...c }]
        units.push(u)
        headUnit.set(c.type, u)
      }
    }
    for (const c of followers) {
      const u = headUnit.get(FOLLOWS[c.type] as RoomType)
      if (u) u.push({ ...c })
    }
    // 水回りユニットは「ランドリー → 洗面 → 浴室」（洗面が中心）に並べる。洗面が浴室とランドリーの両方と辺を共有する
    for (const u of units) {
      if (u[0]?.type === 'wash') u.sort((p, q) => (WET_ORDER[p.type] ?? 1) - (WET_ORDER[q.type] ?? 1))
    }
    const isFixedWest = (u: Cell[]) => {
      const t = u[0]?.type
      return t === 'void' || (t === 'ldk' && floor === 1 && hasVoid)
    }
    const south1F = floor === 1 && bi === 2
    const livingSouth = living && south1F
    if (south1F && variant.sc) {
      const ei = units.findIndex((u) => u[0]?.type === 'entry')
      if (ei < 0) return null
      units.splice(ei + 1, 0, [cell('store', { name: NAME_SC })])
    }
    const stairUnits = units.filter((u) => u[0]?.type === 'stair')
    const west = units.filter(isFixedWest)
    let mid = units.filter((u) => !isFixedWest(u) && u[0]?.type !== 'stair')
    if (rev) mid = mid.slice().reverse()
    const ldkUnit = livingSouth ? mid.find((u) => u[0]?.type === 'ldk') : undefined
    if (ldkUnit) {
      const others = mid.filter((u) => u !== ldkUnit)
      mid = variant.stairEnd === 'E' ? [...others, ldkUnit.slice().reverse()] : [ldkUnit, ...others]
    }
    if (variant.endAlign && floor === 1 && (bi === 0 || bi === 2)) {
      const head: RoomType = bi === 0 ? 'wash' : 'ldk'
      // 水回りユニットは「ランドリー → 洗面 → 浴室」に並べ替えるので、先頭は wash とは限らない（ランドリーがあると laundry）。ユニットに含まれるかで探す
      const unit = mid.find((u) => u.some((c) => c.type === head))
      if (unit) {
        const others = mid.filter((u) => u !== unit)
        const atWest = variant.stairEnd === 'E'
        // LDK ユニットは LDK が先頭なので、西端では逆順にしてキッチン・パントリーを外壁側にする
        const placed = bi === 2 && atWest ? unit.slice().reverse() : unit
        mid = atWest ? [placed, ...others] : [...others, placed]
      }
    }
    const ordered =
      variant.stairEnd === 'E' ? [...west, ...mid, ...stairUnits] : [...stairUnits, ...west, ...mid]
    out.push({ ...b, cells: ordered.flat() })
  }
  if (floor === 2 && variant.bedShift !== 0) {
    const north = out[0]
    const south = out[2]
    if (!north || !south) return null
    const d = variant.bedShift
    const nc = north.cells.slice()
    const sc = south.cells.slice()
    if (d > 0) {
      const idx = sc.flatMap((c, i) => (c.type === 'bed' ? [i] : [])).slice(-d)
      if (idx.length < d) return null
      const moved = idx.map((i) => sc[i] as Cell)
      for (const i of idx.slice().reverse()) sc.splice(i, 1)
      const at = variant.stairEnd === 'E' ? nc.findIndex((c) => c.type === 'stair') : nc.length
      nc.splice(at < 0 ? nc.length : at, 0, ...moved)
    } else {
      const i = nc.findIndex((c) => c.type === 'bed')
      if (i < 0) return null
      const [moved] = nc.splice(i, 1)
      if (!moved) return null
      sc.push(moved)
    }
    out[0] = { ...north, cells: nc }
    out[2] = { ...south, cells: sc }
  }
  return out
}

/** 洋室のラベルを位置順（北→南、西→東）で「洋室1..n」に振り直す（配置済みの部屋のコピーを返す） */
function relabelBeds(rooms: Room[]): Room[] {
  const beds = rooms.filter((r) => r.type === 'bed').sort((a, b) => a.y - b.y || a.x - b.x)
  const names = new Map(beds.map((r, i) => [r, '洋室' + (i + 1)]))
  return rooms.map((r) => ({ ...r, name: names.get(r) ?? r.name }))
}

/** 外形。部分二階は 2F の板の W2×H2 も持つ（1F の板は W×H。一辺共有の組は footprintPairs が作る） */
export interface BuildFootprint {
  W: number
  H: number
  W2?: number
  H2?: number
}

/** 割り付けの後処理（GEN_VERSION 10）: ホール帯の端の吸収 → 列の積み（最大面積を超える細い部屋を主室＋付属に割る） → 収納化 */
const postLayout = (rs: Room[], plate: FloorRect, rules: FloorRules = {}): Room[] =>
  carveFloor(stackOvers(trimHall(rs, plate, rules), plate, rules), rules)

/** 北帯の高さ。2階建てで変種が hN を持たないとき（正規形・変種なし）は STAIR_HS の先頭。平屋は undefined */
export function effectiveHN(cfg: PlanConfig, v: Variant): 5 | 6 | undefined {
  return cfg.floors === 2 ? (v.hN ?? STAIR_HS[0]) : undefined
}

/** 北帯（階段のある帯）の高さを hN に固定する（GEN_VERSION 6。上下階で同じ高さ → 階段が 4×hN で一致する）。他の帯は変えない */
export function withNorthH(bands: Band[], hN: number | undefined): Band[] {
  if (hN === undefined) return bands
  return bands.map((b, i): Band => (i === 0 ? { cells: b.cells, fixedH: hN } : b))
}

/** 1F の割り付け結果（プール構築で、同じ 1F の入力（キーは f1MemoKey）を使い回すためのメモ。総二階・部分二階・平屋のどれでも使う） */
export type F1Layout = { rooms: Room[]; heights: number[] } | 'variant' | 'f1' | 'living' | 'loop' | 'shoes'
export type F1Memo = Map<string, F1Layout>

/**
 * 1F の割り付けが依存するもの: (cfg, arch, 1Fの板, stairEnd, rev[0], rev[1])。cfg が違う memo の使い回しで取り違えないよう cfgId を先頭に含める。
 * 加えて、2階建てでは北帯の高さ hN（変種が持たないときは既定の 5）をキーに含める。クローゼットのモード（弱・強）は、
 * 個室のある平屋の 1F が強のときだけキーに含め、2階建ての 1F（個室がない）では含めない
 */
export function f1MemoKey(cfg: PlanConfig, arch: ArchId, W: number, H: number, v: Variant): string {
  // 平屋の1F には個室があり、クローゼットのモードで割り付けが変わる（2階建ての1F には個室がないのでモードを含めない）
  const mode = cfg.floors === 1 && v.closet === 'hard' ? 'k' : ''
  // 2階建ての1F は、北帯の高さ hN（GEN_VERSION 6）でも割り付けが変わる
  const hN = cfg.floors === 2 ? `h${effectiveHN(cfg, v)}` : ''
  return `${cfgId(cfg)}|${arch}|${W}x${H}|${v.stairEnd}${v.rev[0] ? 1 : 0}${v.rev[1] ? 1 : 0}${mode}${hN}${v.sc ? 's' : ''}${v.endAlign ? 'e' : ''}${v.oldEntry ? 'o' : ''}`
}

/**
 * 1F の割り付けの後処理: （リビング階段を選んだときは、LDK が階段の口の前のホール帯を吸収してから）ホール帯の端の吸収 → 列の積み → 収納化。
 * リビング階段の形（LDK 1室が口の全幅を覆い、ホールは口に開かない）にならなければ 'living'。
 * 回遊動線を選んだときは、後処理の後の 1F に家事回遊がなければ 'loop'（R-FLOW-09）。
 * シューズクロークを選んだとき（needSc）は、後処理の後の 1F に SC がなければ 'shoes'（付け替え・吸収で SC が消える退行への守り）。
 * 診断専用の ignoreMinShort では後処理をしない
 */
function finishF1(rooms: Room[], heights: number[], plate: FloorRect, rules: FloorRules, ignoreMinShort: boolean, needSc: boolean): F1Layout {
  if (ignoreMinShort) return { rooms, heights }
  const opened = rules.livingStair ? livingStair(rooms, plate) : rooms
  if (!opened) return 'living'
  const done = postLayout(opened, plate, rules)
  if (rules.livingStair && !(ldkCoversMouth(done) && opensToLdkOnly(done))) return 'living'
  if (rules.kaiyu && !hasHouseworkLoopIn(done)) return 'loop'
  if (needSc && !done.some((r) => r.type === 'store' && r.name === NAME_SC)) return 'shoes'
  return { rooms: done, heights }
}

/**
 * 条件の正規形の変種（診断が使う）。シューズクロークを選んだ条件は SC ありでないと組めないので、sc を立てる。
 * 0案の条件の候補プールはフォールバックの玄関の規則（R-SPACE-53）で作った結果なので、診断も同じ規則で組む
 */
export function canonicalFor(cfg: PlanConfig): Variant {
  return { ...CANONICAL, oldEntry: true, ...(isShoeCloakCfg(cfg) ? { sc: true as const } : {}) }
}

/** WIC のある階の主寝室は、クローゼットを持たず、WIC と辺を共有する（2F の列の積み・寄せで崩れた案は棄却する。R-SPACE-54） */
function wicMasterOk(rooms: readonly Room[]): boolean {
  const wic = rooms.find((r) => r.type === 'wic')
  const master = rooms.find((r) => r.type === 'master')
  if (!wic || !master) return true
  return sharedEdge(master, wic) !== null && !rooms.some((r) => r.type === 'closet' && ownerOf(rooms, r) === master)
}

/** 外形にアーキタイプを当てはめて1案を組み立てる。構造検査に落ちたら null。variant 省略は正規形（plan.variant は付けない） */
export function buildPlan(cfg: PlanConfig, arch: ArchId, fp: BuildFootprint, variant?: Variant, memo?: F1Memo, opts?: { ignoreStairUnify?: boolean }): Plan | null {
  return buildPlanStage(cfg, arch, fp, variant, memo, opts).plan
}

/** 組み立てが崩れた段階（0案の理由づけ用）: 1F/2F の割り付け、階段の一致、吹抜の位置、リビング階段の形、家事回遊がない、SC がない、その他（変種が作れない） */
export type BuildFailure = 'f1' | 'f2' | 'stair' | 'void' | 'living' | 'loop' | 'shoes' | 'variant'

/**
 * buildPlan の本体。失敗した段階も返す。
 * 部分二階（実効 story が partial で fp に W2・H2 がある）: 2F の板は北寄せ（oy=0）＋階段側寄せ
 * （stairEnd=E なら ox=W−W2、W なら ox=0）。2F の部屋は 1F 基準の共通座標（オフセット適用済み）で持ち、
 * 2F の Floor にだけ fp を付ける。吹抜の高さは 2F 南帯 ≤ 1F 南帯 −（H−H2）に抑える（y の包含）。
 * memo を渡すと 1F の割り付けを使い回す（結果は同じ。呼び出し側が同じ cfg でだけ使うこと）
 */
export function buildPlanStage(
  cfg: PlanConfig,
  arch: ArchId,
  fp: BuildFootprint,
  variant?: Variant,
  memo?: F1Memo,
  opts?: { ignoreMinShort?: boolean; ignoreStairUnify?: boolean },
): { plan: Plan | null; failed?: BuildFailure } {
  const fail = (failed: BuildFailure) => ({ plan: null, failed })
  const { W, H } = fp
  const ignoreMinShort = opts?.ignoreMinShort ?? false
  // 診断専用: 階段の上下一致（北帯の高さの共通化）を外す（生成では使わない）
  const ignoreStairUnify = opts?.ignoreStairUnify ?? false
  const v = variant ?? CANONICAL
  const hN = ignoreStairUnify ? undefined : effectiveHN(cfg, v)
  const closet = v.closet === 'hard' ? 'hard' : 'soft'
  const hasVoid = cfg.feats.indexOf('void') >= 0
  const partial = isPartial(cfg)
  const living = isLivingStairCfg(cfg)
  const kaiyu = isKaiyuCfg(cfg)
  const shoes = isShoeCloakCfg(cfg)
  // 平屋にはリビング階段がない（実現可能性で不可）。SC の変種はリビング階段かシューズクロークを選んだときだけ（シューズクロークを選んだ条件の SC なしは finishF1 が棄却する）。
  // 端寄せの変種は回遊動線を選んだときだけで、リビング階段とは組み合わせない（LDK を寄せる向きが逆。R-SPACE-49）
  if ((cfg.floors === 1 && cfg.feats.includes('livingStair')) || (v.sc && !living && !shoes) || (v.endAlign && (!kaiyu || living))) return fail('variant')
  if (partial && (fp.W2 === undefined || fp.H2 === undefined)) return fail('variant')
  // 平屋では2F・階段・個室配分に関係する項目は正規形のみ
  if (cfg.floors === 1 && (v.stairEnd !== 'E' || v.bedShift !== 0 || v.rev[2] || v.rev[3])) return fail('variant')
  // 1F → 2F の順に組む（吹抜ありなら2F南帯の高さを1F南帯（LDK）の高さ以下に抑える）
  const memoKey = f1MemoKey(cfg, arch, W, H, v) + (ignoreMinShort ? '|i' : '') + (ignoreStairUnify ? '|u' : '')
  let f1: F1Layout | undefined = memo?.get(memoKey)
  if (f1 === undefined) {
    const b1 = bandsFor(cfg, arch, 1, W)
    const f1bands = b1 && applyVariant(b1, 1, v, hasVoid, living)
    const l1 = f1bands ? layoutFloor(W, H, withNorthH(f1bands, hN), { ignoreMinShort, closet, oldEntry: v.oldEntry }) : null
    const rules1: FloorRules = { ...(living ? { livingStair: true } : {}), ...(kaiyu ? { kaiyu: true } : {}), ...(v.oldEntry ? { oldEntry: true } : {}) }
    f1 = !f1bands ? 'variant' : l1 ? finishF1(l1.rooms, l1.heights, { x: 0, y: 0, W, H }, rules1, ignoreMinShort, shoes) : 'f1'
    memo?.set(memoKey, f1)
  }
  if (typeof f1 === 'string') return fail(f1)
  const floors: Plan['floors'] = [{ label: '1F', rooms: relabelBeds(f1.rooms) }]
  let area = W * H * cfg.floors
  if (cfg.floors === 2) {
    const W2 = partial ? (fp.W2 as number) : W
    const H2 = partial ? (fp.H2 as number) : H
    const ox = partial && v.stairEnd === 'E' ? W - W2 : 0
    const b2 = bandsFor(cfg, arch, 2, W2)
    const f2bands = b2 && applyVariant(b2, 2, v, hasVoid)
    if (!f2bands) return fail('variant')
    const southH = f1.heights[2]
    if (southH === undefined) return fail('f1')
    const capSouth = southH - (H - H2)
    const f2bandsN = withNorthH(f2bands, hN)
    const f2opts: LayoutFloorOpts = { ...(hasVoid ? { capH: { 2: capSouth } } : {}), ignoreMinShort, closet }
    const f2base = layoutFloor(W2, H2, f2bandsN, f2opts)
    if (!f2base) return fail('f2')
    const finish = (rooms: Room[]): { carved: Room[]; shifted: Room[] } => {
      const carved = ignoreMinShort ? rooms : postLayout(rooms, { x: 0, y: 0, W: W2, H: H2 })
      return { carved, shifted: ox === 0 ? carved : carved.map((r) => ({ ...r, x: r.x + ox })) }
    }
    let { shifted: f2rooms } = finish(f2base.rooms)
    // GEN_VERSION 8: 2F の北帯・南帯の切断線を、1F の壁の x に寄せる（直下率。R-SPACE-35）。
    // 帯の高さは寄せに依存しないので、寄せない割り付けの高さから各帯の y 範囲を決める。寄せた 2F が検証に落ちる・個室収納が減るときは寄せない 2F を使う（フォールバック）
    if (!ignoreMinShort) {
      const align: Record<number, number[]> = {}
      let by = 0
      f2base.heights.forEach((bh, bi) => {
        if (bi === 0 || bi === 2) {
          const xs = new Set<number>()
          for (const r of f1.rooms) {
            if (r.y >= by + bh || r.y + r.h <= by) continue
            for (const x of [r.x - ox, r.x + r.w - ox]) if (x > 0 && x < W2) xs.add(x)
          }
          align[bi] = [...xs].sort((a, b) => a - b)
        }
        by += bh
      })
      const f2al = layoutFloor(W2, H2, f2bandsN, { ...f2opts, align, alignD: 1 })
      if (f2al) {
        const alRooms = finish(f2al.rooms).shifted
        const sig = (rs: Room[]) => rs.map((r) => `${r.type},${r.x},${r.y},${r.w},${r.h}`).join(';')
        // 寄せた 2F を採るのは、検証に通り、かつ個室収納（収納のある個室の数）が減らないときだけ（trimHall の keepStorage と同じ考え方）。
        // 北帯だけ・南帯だけの寄せへの段階的なフォールバックは、実測で直下率が回復しなかったので採らない
        const stored = (rs: Room[]) => privateStorageOf(rs).with
        if (sig(alRooms) !== sig(f2rooms) && validateRooms(alRooms, { x: ox, y: 0, W: W2, H: H2 }) && stored(alRooms) >= stored(f2rooms)) f2rooms = alRooms
      }
    }
    if (!ignoreMinShort && !wicMasterOk(f2rooms)) return fail('f2')
    const floor2: Plan['floors'][number] = { label: '2F', rooms: relabelBeds(f2rooms) }
    if (partial) {
      floor2.fp = { x: ox, y: 0, W: W2, H: H2 }
      area = W * H + W2 * H2
    }
    floors.push(floor2)
    // 階段の両階一致（x・y・幅・高さ。GEN_VERSION 6 から高さも）を検証。北帯の高さを両階で共通にしているので構造的には一致するが、
    // 割り付けが帯の高さを変えない保証は検査で持つ（診断専用の ignoreStairUnify では高さを見ない）
    const s1 = f1.rooms.find((r) => r.type === 'stair')
    const s2 = f2rooms.find((r) => r.type === 'stair')
    if (!s1 || !s2 || s1.x !== s2.x || s1.y !== s2.y || s1.w !== s2.w || (!ignoreStairUnify && s1.h !== s2.h)) return fail('stair')
    // 吹抜はLDK直上（x・y の両方）にあること。
    // y の検査は、現状の帯の高さ範囲では capH（上の layoutFloor）が効くため構造上は違反が出ない。
    // capH の退行や将来の帯範囲の変更に備えた二重の守りとして残している
    // （capH の効きは slicing.test.ts の合成構成で固定してある）
    if (hasVoid) {
      const ldk = f1.rooms.find((r) => r.type === 'ldk')
      const vd = f2rooms.find((r) => r.type === 'void')
      if (!ldk || !vd) return fail('void')
      if (vd.x < ldk.x || vd.x + vd.w > ldk.x + ldk.w) return fail('void')
      if (vd.y < ldk.y || vd.y + vd.h > ldk.y + ldk.h) return fail('void')
    }
  }
  const plan: Plan = { W, H, floors, arch, totalArea: area, ...(living ? { livingStair: true as const } : {}), ...(kaiyu ? { kaiyu: true as const } : {}), ...(shoes ? { shoeCloak: true as const } : {}) }
  if (variant) {
    plan.variant = { stairEnd: variant.stairEnd, rev: [...variant.rev], bedShift: variant.bedShift, ...(variant.closet ? { closet: variant.closet } : {}), ...(variant.sc ? { sc: variant.sc } : {}), ...(variant.endAlign ? { endAlign: variant.endAlign } : {}), ...(variant.oldEntry ? { oldEntry: variant.oldEntry } : {}) }
    const eh = effectiveHN(cfg, variant)
    if (eh !== undefined) plan.variant.hN = eh
  }
  return { plan }
}
