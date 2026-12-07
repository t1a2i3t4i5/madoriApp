import type { PlanConfig } from '../core/types'
import type { GenerationRequest, GenerationResponse, ResultMap } from '../worker/protocol'

/** Worker のうち使う部分（テストでモックできるように） */
export interface WorkerLike {
  onmessage: ((e: MessageEvent<GenerationResponse>) => void) | null
  onerror: ((e: ErrorEvent) => void) | null
  postMessage(req: GenerationRequest): void
  terminate(): void
}

type Distribute<T> = T extends { id: number } ? Omit<T, 'id'> : never
type RequestBody = Distribute<GenerationRequest>

export interface GenerationClient {
  request<T extends RequestBody['type']>(body: Extract<RequestBody, { type: T }>): Promise<ResultMap[T]>
  dispose(): void
}

/**
 * id 付きの素朴なプロトコル。Worker は最初の要求で作り、要求は届いた順に1件ずつ処理される。
 * 古い要求を捨てるかどうかは呼び出し側が決める（ここは全部の Promise を解決する）。Worker が落ちたら未処理の要求は reject し、次の要求で作り直す。
 */
/** 条件の切り替えで捨てた要求の reject 理由（呼び出し側は古い要求として無視する） */
export const SUPERSEDED = 'superseded'

export function createGenerationClient(factory: () => WorkerLike): GenerationClient {
  let worker: WorkerLike | null = null
  let nextId = 1
  const pending = new Map<number, { cfgKey: string; resolve: (v: never) => void; reject: (e: Error) => void }>()

  const fail = (message: string) => {
    for (const p of pending.values()) p.reject(new Error(message))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  const ensure = (): WorkerLike => {
    if (worker) return worker
    const w = factory()
    w.onmessage = (e) => {
      const res = e.data
      const p = pending.get(res.id)
      if (!p) return
      pending.delete(res.id)
      if ('error' in res) p.reject(new Error(res.error))
      else p.resolve(res.result as never)
    }
    w.onerror = (e) => fail(e.message || '生成 Worker でエラーが起きました')
    worker = w
    return w
  }

  return {
    request(body) {
      const cfgKey = JSON.stringify(body.cfg)
      // 条件が変わる generate は、前の条件の未完了要求を Worker ごと捨てる（キューに残った重い要求が走り切るのを待たない）。
      // 同じ条件の seed 違いでは作り直さない（生成結果のメモは Worker の中にあり、条件・seed 単位）
      if (body.type === 'generate') {
        for (const p of pending.values()) {
          if (p.cfgKey !== cfgKey) { fail(SUPERSEDED); break }
        }
      }
      return new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { cfgKey, resolve: resolve as (v: never) => void, reject })
        try {
          ensure().postMessage({ ...body, id } as GenerationRequest)
        } catch (e) {
          pending.delete(id)
          reject(e instanceof Error ? e : new Error(String(e)))
        }
      })
    },
    dispose() { fail('disposed') },
  }
}

let shared: GenerationClient | null = null
function client(): GenerationClient {
  shared ??= createGenerationClient(
    () => new Worker(new URL('../worker/generation.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
  )
  return shared
}

export const generatePlansAsync = (cfg: PlanConfig, seed: number) => client().request({ type: 'generate', cfg, seed })
export const diagnoseEmptyAsync = (cfg: PlanConfig) => client().request({ type: 'diagnose', cfg })
export const galleryPlansAsync = (cfg: PlanConfig, seed: number) => client().request({ type: 'gallery', cfg, seed })
