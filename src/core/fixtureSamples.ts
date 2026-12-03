/// <reference types="node" />
/**
 * 計測系テスト（windows・site・similarity・chokka・closet・loop）の標本を、fixture に記録した提示案の planKey から組み直す。
 * 192条件グリッドの生成をテストファイルごとにやり直さないための共有（生成コードではない。テスト専用）。
 *
 * - 総二階・平屋のグリッド: `gen-v<GEN_VERSION>.json` の grid
 * - 部分二階のグリッド（24〜40坪）: `gen-v<GEN_VERSION>-partial.json` の grid
 * - 人気6条件 × SEEDS: 上記2つの fixture の cases
 *
 * 計測側が見るのは版の一致だけ。生成が変われば golden-fixture が落ちる。各テストは `genVersion` が GEN_VERSION と一致することを検査する
 */
import { readFileSync } from 'node:fs'
import { planFromKey } from './enumerate'
import { GEN_VERSION } from './generate'
import { CONDITIONS, PARTIAL_CONDITIONS, SEEDS } from './testing'
import type { PlanConfig, ScoredPlan } from './types'

export interface GridSample {
  genVersion: number
  /** 条件ごとの提示案（fixture の grid の順。3案が出ない条件は短い／空） */
  groups: ScoredPlan[][]
  /** 全条件の提示案を平らにしたもの */
  plans: ScoredPlan[]
}

const url = (name: string) => new URL(`./__fixtures__/${name}`, import.meta.url)

export function loadGrid(name: string, pick: (json: { genVersion: number; grid?: Record<string, string[]> }) => Record<string, string[]> | undefined): GridSample {
  let text: string
  try {
    text = readFileSync(url(name), 'utf8')
  } catch (e) {
    throw new Error(`${name} を読み込めません。UPDATE_GOLDEN=1 npx vitest run src/core/golden-fixture.test.ts src/core/golden-partial.test.ts で書き出してください（${e instanceof Error ? e.message : String(e)}）`)
  }
  const json = JSON.parse(text) as { genVersion: number; grid?: Record<string, string[]> }
  const grid = pick(json) ?? {}
  const groups = Object.entries(grid).map(([id, keys]) => {
    const cfg = JSON.parse(id) as PlanConfig
    return keys.map((k) => {
      const p = planFromKey(cfg, k)
      if (!p) throw new Error(`${name}: planFromKey が再構築できません: ${id} ${k}`)
      return p
    })
  })
  return { genVersion: json.genVersion, groups, plans: groups.flat() }
}

const cache = new Map<string, GridSample>()
const once = (name: string, f: () => GridSample) => {
  let g = cache.get(name)
  if (!g) cache.set(name, (g = f()))
  return g
}

/** 総二階・平屋の feasibility グリッド × seed 1（207案） */
export const gridFullSample = () => once('full', () => loadGrid(`gen-v${GEN_VERSION}.json`, (j) => j.grid))
/** 部分二階の feasibility グリッド（24〜40坪）× seed 1（132案） */
export const gridPartSample = () => once('part', () => loadGrid(`gen-v${GEN_VERSION}-partial.json`, (j) => j.grid))
/**
 * 人気6条件（`CONDITIONS` の先頭3件＋`PARTIAL_CONDITIONS` の先頭3件）× `SEEDS` の提示案（108案）。
 * gen-v<GEN_VERSION>.json・gen-v<GEN_VERSION>-partial.json の cases の planKey から組み直す。groups は（条件, seed）ごとの3案。
 * 人気6の件数・順序は golden-fixture・golden-partial が固定している
 */
export const popularSample = () =>
  once('popular', () => {
    const read = (name: string) => JSON.parse(readFileSync(url(name), 'utf8')) as { genVersion: number; cases: { name: string; seed: number; plans: { key: string }[] }[] }
    const files = [
      { json: read(`gen-v${GEN_VERSION}.json`), conds: CONDITIONS.slice(0, 3) },
      { json: read(`gen-v${GEN_VERSION}-partial.json`), conds: PARTIAL_CONDITIONS.slice(0, 3) },
    ]
    const groups: ScoredPlan[][] = []
    for (const { json, conds } of files) {
      for (const { name, cfg } of conds) {
        for (const seed of SEEDS) {
          const c = json.cases.find((x) => x.name === name && x.seed === seed)
          if (!c) throw new Error(`fixture に ${name} seed=${seed} がありません`)
          groups.push(c.plans.map((p) => {
            const plan = planFromKey(cfg, p.key)
            if (!plan) throw new Error(`planFromKey が再構築できません: ${name} ${p.key}`)
            return plan
          }))
        }
      }
    }
    return { genVersion: files[0]?.json.genVersion ?? -1, groups, plans: groups.flat() }
  })
