/// <reference types="node" />
/**
 * 派生出力（ドア・窓・家具）のダイジェスト（テスト専用。golden の fixture の `derived` に入れて照合する）。
 * 部屋の矩形・スコアだけを固定する既存の fixture では、derive.ts・windows.ts・furnish.ts の変更を検出できないため。
 *
 * 入力に含める: 幾何と種別だけ。部屋は添字や参照でなく `type:x,y,w,h` で識別する。
 * - ドア: 両側の部屋・kind（省略は swing）・辺（dir・at・lo・hi。mid・len は導出値なので除く）・swing（opens・r・hinge・closed・open・center・rect）
 * - 窓: side・部屋・a・b・kind
 * - 家具: kind・部屋・x・y・w・h（kitchenFace は cfg.feats から。UI と同じ）
 * 含めない: 表示名（Room.name）・面積・target・minArea・Room.of・内部 ID・オブジェクト参照。
 * 対象外の派生出力: 玄関ドア（entryDoor。窓の除外区間を通して間接的に検出される）・開口の通路（openingPassage。ドアの値から決まる）・ラベル位置・洗濯機の位置・室内干しパイプ。
 * 並びは現行の生成順（階 → computeDoors / computeWindows / furnish の返り順）で固定する。
 */
import { createHash } from 'node:crypto'
import { computeDoors } from './derive'
import { furnish } from './furnish'
import { computeWindows } from './windows'
import { floorRect } from './types'
import type { PlanConfig, Room, ScoredPlan } from './types'

export interface DerivedDigest {
  doors: string
  windows: string
  furniture: string
}

const rk = (r: Room) => `${r.type}:${r.x},${r.y},${r.w},${r.h}`
/** 浮動小数の末尾ノイズで落ちないよう丸める（値は 0.34 刻みなど有限小数） */
const n = (v: number) => Math.round(v * 1e6) / 1e6
const pt = (p: { x: number; y: number }) => [n(p.x), n(p.y)]
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16)

export function derivedDigest(cfg: PlanConfig, plan: ScoredPlan): DerivedDigest {
  const doors: unknown[] = []
  const windows: unknown[] = []
  const furniture: unknown[] = []
  const kitchenFace = cfg.feats.includes('kitchenFace')
  plan.floors.forEach((fl, fi) => {
    const ds = computeDoors(fl.rooms)
    doors.push(ds.map((d) => [
      rk(d.a), rk(d.b), d.kind ?? 'swing', d.edge.dir, n(d.edge.at), n(d.edge.lo), n(d.edge.hi),
      d.swing.opens, n(d.swing.r), pt(d.swing.hinge), pt(d.swing.closed), pt(d.swing.open), pt(d.swing.center),
      [n(d.swing.rect.x), n(d.swing.rect.y), n(d.swing.rect.w), n(d.swing.rect.h)],
    ]))
    windows.push(computeWindows(fl.rooms, floorRect(plan, fi)).map((w) => [w.side, rk(w.room), n(w.a), n(w.b), w.kind]))
    furniture.push(furnish(fl.rooms, ds, { kitchenFace }).map((f) => [f.kind, fl.rooms[f.room] ? rk(fl.rooms[f.room] as Room) : '?', n(f.x), n(f.y), n(f.w), n(f.h)]))
  })
  return { doors: hash(doors), windows: hash(windows), furniture: hash(furniture) }
}
