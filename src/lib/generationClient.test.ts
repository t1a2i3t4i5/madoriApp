import { describe, expect, it } from 'vitest'
import { createGenerationClient, type WorkerLike } from './generationClient'
import type { GenerationRequest, GenerationResponse } from '../worker/protocol'
import type { PlanConfig } from '../core/types'
import { mulberry32 } from '../core/rng'
import { nextDistinctSeed, nextDistinctSeedAsync } from './seedNav'
import { randomConfig, randomConfigAsync } from './randomCondition'

const cfg = { area: 30, floors: 2, rooms: 3, parking: 1, garden: 1, feats: [] } as PlanConfig

/** 手動で応答を返せるモック Worker */
function mockWorker() {
  const sent: GenerationRequest[] = []
  const w: WorkerLike & { terminated: boolean; reply(res: GenerationResponse): void } = {
    onmessage: null,
    onerror: null,
    postMessage: (req) => { sent.push(req) },
    terminate: () => { w.terminated = true },
    terminated: false,
    reply(res) { w.onmessage?.({ data: res } as MessageEvent<GenerationResponse>) },
  }
  return { w, sent }
}

describe('createGenerationClient（Worker をモック）', () => {
  it('id で応答を対応づける（応答の順序が逆でも取り違えない）', async () => {
    const { w, sent } = mockWorker()
    const c = createGenerationClient(() => w)
    const a = c.request({ type: 'generate', cfg, seed: 1 })
    const b = c.request({ type: 'diagnose', cfg })
    expect(sent.map((r) => r.type)).toEqual(['generate', 'diagnose'])
    w.reply({ id: sent[1]!.id, result: { reason: 'b', alts: [], fixedCount: 0 } })
    w.reply({ id: sent[0]!.id, result: { plans: [], poolCount: 7 } })
    expect(await b).toEqual({ reason: 'b', alts: [], fixedCount: 0 })
    expect(await a).toEqual({ plans: [], poolCount: 7 })
  })
  it('error 応答は reject、Worker の onerror は未処理を全部 reject して次の要求で作り直す', async () => {
    const m1 = mockWorker()
    const m2 = mockWorker()
    const ws = [m1, m2]
    const c = createGenerationClient(() => ws.shift()!.w)
    const a = c.request({ type: 'gallery', cfg, seed: 1 })
    m1.w.reply({ id: m1.sent[0]!.id, error: 'boom' })
    await expect(a).rejects.toThrow('boom')
    const b = c.request({ type: 'gallery', cfg, seed: 1 })
    m1.w.onerror?.({ message: 'dead' } as ErrorEvent)
    await expect(b).rejects.toThrow('dead')
    void c.request({ type: 'gallery', cfg, seed: 1 })
    expect(m2.sent).toHaveLength(1)
  })
})

describe('条件が変わる generate は前の条件の未完了要求を捨てる', () => {
  it('cfg が変わると Worker を作り直し、前の要求は reject。同じ cfg の seed 違いでは作り直さない', async () => {
    const m1 = mockWorker()
    const m2 = mockWorker()
    const ws = [m1, m2]
    const c = createGenerationClient(() => ws.shift()!.w)
    const a = c.request({ type: 'generate', cfg, seed: 1 })
    const a2 = c.request({ type: 'generate', cfg, seed: 2 })
    expect(m1.w.terminated).toBe(false)
    const cfg2 = { ...cfg, area: 35 }
    const b = c.request({ type: 'generate', cfg: cfg2, seed: 1 })
    expect(m1.w.terminated).toBe(true)
    await expect(a).rejects.toThrow('superseded')
    await expect(a2).rejects.toThrow('superseded')
    expect(m2.sent).toHaveLength(1)
    m2.w.reply({ id: m2.sent[0]!.id, result: { plans: [], poolCount: 1 } })
    expect(await b).toEqual({ plans: [], poolCount: 1 })
  })
  it('完了済みなら作り直さない', async () => {
    const m1 = mockWorker()
    const c = createGenerationClient(() => m1.w)
    const a = c.request({ type: 'generate', cfg, seed: 1 })
    m1.w.reply({ id: m1.sent[0]!.id, result: { plans: [], poolCount: 1 } })
    await a
    void c.request({ type: 'generate', cfg: { ...cfg, area: 35 }, seed: 1 })
    expect(m1.w.terminated).toBe(false)
  })
})

describe('非同期版は同期版と同じ結果になる', () => {
  it('nextDistinctSeedAsync', async () => {
    const sigsOf = (s: number) => (s < 14 ? ['a'] : [`s${s}`])
    expect(await nextDistinctSeedAsync(10, async (s) => sigsOf(s), ['a'])).toEqual(nextDistinctSeed(10, sigsOf, 30, ['a']))
    expect(await nextDistinctSeedAsync(10, async () => ['a'], ['a'], undefined, 3)).toEqual({ seed: 11, found: false })
  })
  it('nextDistinctSeedAsync は cancelled で打ち切って null', async () => {
    let calls = 0
    let stop = false
    const r = await nextDistinctSeedAsync(1, async () => { calls++; stop = true; return ['a'] }, ['a'], () => stop)
    expect(r).toBeNull()
    expect(calls).toBe(1)
  })
  it('randomConfigAsync は cancelled なら null', async () => {
    expect(await randomConfigAsync(mulberry32(1), async () => true, 200, 1, () => true)).toBeNull()
  })
  it('randomConfigAsync（実生成の成立判定）は randomConfig と同じ条件を返す', async () => {
    const { generatePlans } = await import('../core/generate')
    const sync = randomConfig(mulberry32(5), 200, 1)
    const asyn = await randomConfigAsync(mulberry32(5), async (c, s) => generatePlans(c, s).length === 3, 200, 1)
    expect(asyn).toEqual(sync)
  })
})
