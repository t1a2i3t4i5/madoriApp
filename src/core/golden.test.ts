/// <reference types="node" />
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { generatePlans } from './generate'
import { feasibility } from './random/feasibility'
import { planName, planTags } from './describe'
import { CONDITIONS, INFEASIBLE, SEEDS } from './testing'
import type { PlanConfig, ScoredPlan } from './types'

/**
 * GEN_VERSION 2 で生成方式を変えたため、generatePlans の legacy 比較は外した（v2 の出力は golden-v2.test.ts）。
 * ここに残すのは、生成方式に依存しない planName / planTags / feasibility の比較。
 *
 * legacy/index.html（移植元）の <script> から、DOM 非依存の core 部分（view/ の手前まで）を
 * 取り出して Node の vm で実行し、新実装と出力JSONが一致することを確認するゴールデンテスト。
 */
interface LegacyCore {
  generatePlans: (cfg: PlanConfig, seed: number) => ScoredPlan[]
  feasibility: (cfg: PlanConfig) => unknown
  planName: (cfg: PlanConfig, plan: ScoredPlan) => string
  planTags: (cfg: PlanConfig, plan: ScoredPlan) => string[]
}

function loadLegacyCore(): LegacyCore {
  const html = readFileSync(new URL('../../legacy/index.html', import.meta.url), 'utf8')
  const start = html.indexOf('<script>')
  const viewMarker = html.indexOf('view/ — SVG描画')
  if (start < 0 || viewMarker < 0) throw new Error('legacy/index.html の構造が想定と違います（script / view マーカーが見つからない）')
  const end = html.lastIndexOf('/*', viewMarker)
  const src = html.slice(start + '<script>'.length, end)
  // DOM 非依存であることの確認（混入したらここで気づく）
  expect(src).not.toMatch(/\b(document|window|location|localStorage)\b/)
  const ctx = vm.createContext({})
  const exported = vm.runInContext(`${src}\n;({ generatePlans, feasibility, planName, planTags })`, ctx, { filename: 'legacy-core.js' })
  return exported as LegacyCore
}

const legacy = loadLegacyCore()
const copy = (cfg: PlanConfig): PlanConfig => ({ ...cfg, feats: [...cfg.feats] })

describe('legacy との比較（planName / planTags）', () => {
  // BOUNDARY（0案の条件）は案が出ず空振りになるので、照合は CONDITIONS だけ
  for (const { name, cfg } of CONDITIONS) {
    it(`${name}: planName / planTags が legacy と一致`, () => {
      for (const seed of SEEDS.slice(0, 2)) {
        for (const p of generatePlans(copy(cfg), seed)) {
          expect(planName(cfg, p)).toBe(legacy.planName(copy(cfg), p))
          expect(planTags(cfg, p)).toEqual(legacy.planTags(copy(cfg), p))
        }
      }
    })
  }

  it('比較が空振りしていない（全条件で少なくとも1つは案が出る）', () => {
    const nonEmpty = CONDITIONS.filter(({ cfg }) => SEEDS.some((s) => generatePlans(copy(cfg), s).length > 0))
    expect(nonEmpty).toHaveLength(CONDITIONS.length)
  }, 300_000)

  it('legacy の generatePlans は呼べる（v1 の正解として参照できる状態が保たれている）', () => {
    const { cfg } = CONDITIONS[0] ?? { cfg: undefined }
    if (!cfg) throw new Error('CONDITIONS が空')
    expect(legacy.generatePlans(copy(cfg), 1)).toHaveLength(3)
  })

  // 実現可能性判定（feasibility）は legacy と比べない（R-VERIFY-24・R-INFEAS-17。GEN_VERSION 16 から新エンジンの面積計算）。比べるのは名前・タグだけ
  it('feasibility: 不可条件が不可で、案が出る条件は可（比較の空振り防止。legacy とは比べない）', () => {
    for (const { name, cfg } of INFEASIBLE) expect(feasibility(cfg).ok, name).toBe(false)
    for (const { name, cfg } of CONDITIONS) expect(feasibility(cfg).ok, name).toBe(true)
  })
})
