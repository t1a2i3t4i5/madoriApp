import type { FeatureKey, PlanConfig, RoomType } from '../types'
import { isLivingStairCfg, isShoeCloakCfg } from '../types'
import { NAME_SC } from '../rooms'

/** 置く部屋1つ（配置の順に並べる） */
export interface Item {
  type: RoomType
  name?: string
  /** 相手のある部屋（A）: 相手のどれかと辺を2セル以上共有する位置にだけ置く（R-PROG-17）。相手が先に置かれていること */
  partners?: readonly RoomType[]
  /** 居室: 外壁に接する位置にだけ置く */
  outer?: boolean
  /** 玄関: 南辺に接する位置にだけ置く（1F） */
  south?: boolean
  /** 種類: size の引き方・位置の絞り込みを変える */
  kind?: 'sc' | 'void' | 'entry'
}

export interface Program {
  f1: Item[]
  f2: Item[]
}

const WET: readonly RoomType[] = ['bath', 'wash', 'laundry']

/**
 * 条件から部屋のプログラム（階ごとの配置順）を作る。R-PROG-17 の P・A・B の部分。
 * 順序は決定的: 大きい部屋 → 相手のある部屋は相手の直後。ホールは含めない（余りとして生じる）。
 * 階段（2階建て）は配置側が先に置く。studyOn2F は書斎の階（2階建てだけ。試行ごとに乱数で決める）
 */
export function buildProgram(cfg: PlanConfig, studyOn2F: boolean): Program {
  const has = (k: FeatureKey) => cfg.feats.includes(k)
  const kids = cfg.rooms - 1
  const two = cfg.floors === 2
  const item = (type: RoomType, extra: Partial<Item> = {}): Item => ({ type, ...extra })
  const habitable = { outer: true } as const
  const beds = (): Item[] => Array.from({ length: kids }, () => item('bed', habitable))
  const kitchenFace = has('kitchenFace')

  // 共通の1F（水回り・玄関まわり・キッチン）
  const kitchen: Item[] = kitchenFace ? [] : [item('kitchen', { partners: ['ldk'] })]
  const pantry: Item[] = has('pantry') ? [item('pantry', { partners: kitchenFace ? ['ldk'] : ['kitchen'] })] : []
  const entryGroup: Item[] = [item('entry', { south: true, kind: 'entry' })]
  if (has('doma')) entryGroup.push(item('doma', { partners: ['entry'], kind: 'entry' }))
  if (isShoeCloakCfg(cfg)) entryGroup.push(item('store', { name: NAME_SC, partners: ['entry', 'doma'], kind: 'sc' }))
  const wet: Item[] = [item('wash'), item('bath', { partners: ['wash'] })]
  if (has('laundry')) wet.push(item('laundry', { partners: ['wash'] }))
  wet.push(item('wc', { partners: WET }))
  const washitsu: Item[] = has('washitsu') ? [item('washitsu', habitable)] : []
  const study = (): Item[] => (has('study') ? [item('study', habitable)] : [])
  const masterGroup = (): Item[] => [item('master', habitable), ...(has('wic') ? [item('wic', { partners: ['master'] })] : [])]

  if (!two) {
    return {
      f1: [item('ldk', habitable), ...masterGroup(), ...beds(), ...washitsu, ...study(), ...kitchen, ...pantry, ...entryGroup, ...wet],
      f2: [],
    }
  }
  const f1: Item[] = [item('ldk', habitable), ...washitsu, ...(studyOn2F ? [] : study()), ...kitchen, ...pantry, ...entryGroup, ...wet]
  const f2: Item[] = []
  if (has('void')) f2.push(item('void', { kind: 'void' }))
  f2.push(...masterGroup(), ...beds(), ...(studyOn2F ? study() : []), item('wc'))
  return { f1, f2 }
}

/** リビング階段を選んだ条件か（2階建てだけ） */
export const isLiving = isLivingStairCfg
