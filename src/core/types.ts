/** 単位: 455mmグリッド。1坪 = 16単位²、1畳 = 8単位²。 */

export type RoomType =
  | 'ldk' | 'kitchen' | 'master' | 'bed' | 'study' | 'washitsu'
  | 'bath' | 'wash' | 'wc' | 'laundry'
  | 'pantry' | 'wic' | 'store' | 'closet'
  | 'entry' | 'doma' | 'hall' | 'stair' | 'void'

export type RoomCategory = 'living' | 'bed' | 'water' | 'store' | 'circ' | 'void'

export type FeatureKey =
  | 'kitchenFace' | 'doma' | 'study' | 'wic'
  | 'pantry' | 'void' | 'washitsu' | 'laundry'
  /** リビング階段（GEN_VERSION 11。R-STAIR-10）。2階建てだけ。部屋を足すのではなく、1F の階段の口を LDK に開く配置の規則 */
  | 'livingStair'
  /** 回遊動線（GEN_VERSION 12。R-FLOW-09）。部屋を足すのではなく、1F に家事回遊（R-FLOW-08）ができる配置の規則 */
  | 'kaiyu'
  /** シューズクローク（GEN_VERSION 13。R-STAIR-13・R-PROG-02）。1F の玄関の隣に収納（種別 store、表示名 SC）を必ず足す */
  | 'shoeCloak'

export type Floors = 1 | 2

/** ユーザー入力（URLハッシュにも保存される） */
export interface PlanConfig {
  area: number // 延床（坪）
  floors: Floors
  rooms: number // 個室数（主寝室ふくむ）
  parking: number // 0..2
  garden: number // 0..2
  feats: FeatureKey[]
  /** 2階の形。省略 = 'full'（総二階）。平屋では無視される（実効 full）。URLハッシュ・お気に入りへの保存は PR3 */
  story?: 'full' | 'partial'
}

export interface RoomDef {
  name: string
  cat: RoomCategory
  target: number
  minArea: number
  maxArea: number
}

/** 帯（バンド）内の1セル。配置前の部屋プログラム */
export interface Cell {
  type: RoomType
  name: string
  label?: string
  target: number
  minArea: number
  maxArea: number
  fixedW?: number
  /** 個室セルのクローゼット切り出し対象（bandsFor が付ける。生成のモード次第で切り出す） */
  closet?: boolean
}

export interface Band {
  cells: Cell[]
  minH?: number
  maxH?: number
  fixedH?: number
}

/** 配置済みの部屋 */
export interface Room {
  type: RoomType
  name: string
  x: number
  y: number
  w: number
  h: number
  area: number
  target: number
  minArea: number
  /**
   * 付属収納（closet、持ち主のある store）の持ち主の位置: 持ち主の左上 − 自分の左上。
   * 持ち主のない部屋には付けない（JSON を従来と同じ形に保つ）。GEN_VERSION 5 で生成が使う（v4 までの生成は付けない）
   */
  of?: { dx: number; dy: number }
}

/** 外形の矩形（セル。1F基準の共通座標。x,y は左上） */
export interface FloorRect {
  x: number
  y: number
  W: number
  H: number
}

export interface Floor {
  label: string
  rooms: Room[]
  /**
   * その階の板（部分二階の2F）。1F基準の共通座標。省略 = Plan の W×H 全体（総二階。総二階には付けない）
   */
  fp?: FloorRect
}

/** アーキタイプ番号（ARCH_INFO の添字） */
export type ArchId = 0 | 1 | 2

/**
 * アーキタイプ内の変種（GEN_VERSION 2）。rev は帯ごとのクラスタ列の逆順フラグ（1F北,1F南,2F北,2F南）、
 * bedShift は2Fの個室の南北配分（+d: 南の末尾d個を北へ、-1: 北の先頭1個を南へ）
 */
export interface Variant {
  stairEnd: 'E' | 'W'
  rev: [boolean, boolean, boolean, boolean]
  bedShift: -1 | 0 | 1 | 2
  /** クローゼットのモード（GEN_VERSION 5）。'hard' = 強（個室の幅の下限を上げて必ず付ける）。省略 = 弱（入るときだけ付ける） */
  closet?: 'hard'
  /**
   * 2階建ての北帯（階段のある帯）の高さ（GEN_VERSION 6）。両階共通で、階段は 4×hN の折り返しになる。平屋・v5 までの案は省略
   */
  hN?: 5 | 6
  /** 1F 南帯の玄関の隣にシューズクローク（SC）を足す（GEN_VERSION 11。リビング階段・シューズクロークを選んだときだけ。R-STAIR-13）。省略 = なし */
  sc?: true
  /** 1F の水回りユニット（北帯）と LDK ユニット（南帯）を階段と反対の端に寄せる（GEN_VERSION 12。回遊動線を選び、リビング階段を選ばないときだけ振る。R-SPACE-49）。省略 = 寄せない */
  endAlign?: true
  /**
   * 玄関の形の規則（R-SPACE-50〜52）を掛けず、以前の玄関の規則で組んだ案（GEN_VERSION 14。R-SPACE-53）。
   * 列挙の軸ではなく、候補プールが3案に満たない条件のプール全体に付く。planKey の末尾 -o
   */
  oldEntry?: true
}

/** i 階の板の矩形。fp がなければ建物全体（Plan.W × Plan.H） */
export function floorRect(plan: { W: number; H: number; floors: Floor[] }, i: number): FloorRect {
  return plan.floors[i]?.fp ?? { x: 0, y: 0, W: plan.W, H: plan.H }
}

/** 実効の story が部分二階か（2階建てで story が 'partial' のときだけ true。平屋では無視） */
export function isPartial(cfg: Pick<PlanConfig, 'floors' | 'story'>): boolean {
  return cfg.floors === 2 && cfg.story === 'partial'
}

/** リビング階段を選んだ条件か（2階建てだけ。平屋は実現可能性で不可） */
export function isLivingStairCfg(cfg: Pick<PlanConfig, 'floors' | 'feats'>): boolean {
  return cfg.floors === 2 && cfg.feats.includes('livingStair')
}

/** シューズクロークを選んだ条件か（平屋・2階建てのどちらでも選べる） */
export function isShoeCloakCfg(cfg: Pick<PlanConfig, 'feats'>): boolean {
  return cfg.feats.includes('shoeCloak')
}

/** 回遊動線を選んだ条件か */
export function isKaiyuCfg(cfg: Pick<PlanConfig, 'feats'>): boolean {
  return cfg.feats.includes('kaiyu')
}

/** 階の割り付け後の処理と検証に、入力から渡す規則。省略・空は通常の規則 */
export interface FloorRules {
  /** リビング階段の階（2階建ての 1F）: 口の全幅は LDK 1室でも可（R-STAIR-07）、G4 を置き換える（R-STAIR-10） */
  livingStair?: boolean
  /** 回遊動線を選んだ条件の 1F: ホール帯の端の吸収が、家事回遊のできる切り取りを先に探す（R-SPACE-48）。検証には効かない */
  kaiyu?: boolean
  /** 玄関の形の規則（R-SPACE-50〜52）を掛けない条件単位のフォールバック（R-SPACE-53。GEN_VERSION 14）。検証には効かない */
  oldEntry?: boolean
}

/** 生成結果が依存する条件の識別子。総二階のキーは従来のまま（実効 story が partial のときだけ '|p' を足す） */
export function cfgId(cfg: PlanConfig): string {
  return `${cfg.area}|${cfg.floors}|${cfg.rooms}|${[...cfg.feats].sort().join(',')}${isPartial(cfg) ? '|p' : ''}`
}

/** 正規形（v1 と同じ並び） */
export const CANONICAL: Variant = { stairEnd: 'E', rev: [false, false, false, false], bedShift: 0 }

export interface Plan {
  W: number
  H: number
  floors: Floor[]
  arch: ArchId
  totalArea: number
  /** 変種。GEN_VERSION 1 の旧データでは undefined */
  variant?: Variant
  /** リビング階段の案（入力で選んだときだけ付ける。GEN_VERSION 11）。1F の検証（validatePlan）がこの印で G4 を置き換える */
  livingStair?: true
  /** 回遊動線の案（入力で選んだときだけ付ける。GEN_VERSION 12）。1F に家事回遊がある。名前・タグ・解説文が参照する（選ばない条件でたまたま回遊がある案には付けない） */
  kaiyu?: true
  /** シューズクロークを選んだ案（入力で選んだときだけ付ける。GEN_VERSION 13）。1F に SC がある。名前・タグ・解説文が参照する（リビング階段の SC の変種には付けない） */
  shoeCloak?: true
  /** 新エンジンの案が、どの試行から作られたか（seed と試行番号 t。planKey `r-<条件>-<seed>-<t>` の元。R-COMPAT-21）。現行エンジンの案にはない */
  trial?: { seed: number; t: number }
}

/** スコア内訳の項目名（重みは score.ts の SCORE_WEIGHTS。型の循環を避けるため、キーの型はここに置く） */
export type ScorePartKey = '二面採光' | '面積適合' | '縦横比' | '廊下の少なさ' | '動線・ドア' | '水回り集約' | '910モジュール' | '個室収納'

export interface ScoreResult {
  total: number
  parts: Record<ScorePartKey, number>
}

export interface ScoredPlan extends Plan {
  score: ScoreResult
  sig: string
  sigM: string
}

/**
 * 案の識別子。v1: "アーキタイプ-幅x高さ"（例: "2-18x14"）。
 * v2: 末尾に変種 "-" + stairEnd + rev4桁 + shift（例: "1-16x14-E01000"）。同じ条件なら1つの案に対応する
 */
export type PlanKey = `${ArchId}-${number}x${number}` | `${ArchId}-${number}x${number}-${string}` | `r-${string}`
// 部分二階は末尾に -p<W2>x<H2>（例: "1-18x14-E01000-p12x14"）。強モード（Variant.closet）の案は末尾に -k、SC あり（Variant.sc）はさらに末尾に -s、端寄せ（Variant.endAlign）は -e

export interface Edge {
  dir: 'v' | 'h'
  at: number
  /** 共有区間の 34% 地点（ドアの葉の位置の目安）。実際の通行点は Door.swing.center */
  mid: number
  len: number
  /** 共有区間（辺に沿った座標）の始点・終点 */
  lo: number
  hi: number
}

export interface Pt {
  x: number
  y: number
}

/** ドア1枚の開き形状。葉の区間は共有区間内、弧の矩形は開き先の部屋内に収まる */
export interface DoorSwing {
  /** 開き先の部屋（Door.a / Door.b のどちらか） */
  opens: 'a' | 'b'
  r: number
  hinge: Pt
  /** 閉じた葉の先端（壁に沿う） */
  closed: Pt
  /** 開いた葉の先端（壁に垂直） */
  open: Pt
  /** 葉の区間の中心（通行点。動線が通る） */
  center: Pt
  /** 弧の外接矩形 */
  rect: { x: number; y: number; w: number; h: number }
}

export interface Door {
  a: Room
  b: Room
  edge: Edge
  swing: DoorSwing
  /**
   * 'fold' = 付属収納の折れ戸／引戸（開き弧を描かない。swing.rect は開き先の薄い矩形）。
   * 'slide' = 引き戸・襖（R-DOOR-20。和室に接する扉、キッチンとホール・洗面の間。開き弧を描かず、swing.rect は fold と同じ薄い矩形）。
   * 'open' = 扉のない開口（GEN_VERSION 6。階段とホール・玄関・土間・LDK の間、ホールどうし、玄関・土間とホールの間、キッチンと LDK の間。葉も弧もなく、swing.rect は幅0、swing.center が通行点）。省略 = 開き戸
   */
  kind?: 'swing' | 'fold' | 'slide' | 'open'
}

export interface Footprint {
  W: number
  H: number
  diff: number
}

/** 部分二階の外形の組。1F の板 W×H と 2F の板 W2×H2（一辺共有: east-west は H2=H、south は W2=W） */
export interface FootprintPair {
  shape: 'ew' | 'south'
  W: number
  H: number
  W2: number
  H2: number
  /** |総面積 − 目標| */
  diff: number
}

export interface Alt {
  label: string
  patch: Partial<PlanConfig>
}

export type Feasibility =
  | { ok: true }
  | { ok: false; reason: string; alts: Alt[] }
