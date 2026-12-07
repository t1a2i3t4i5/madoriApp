import { generateWithStats } from '../core/generate'
import { randomGalleryPlans } from '../core/enumerate'
import { diagnoseEmpty } from '../core/random/diagnose'
import type { GenerationRequest, GenerationResponse } from './protocol'

/** 要求を処理して応答にする。Worker の殻から切り離してあるので、Worker なしでテストできる */
export function handleRequest(req: GenerationRequest): GenerationResponse {
  try {
    switch (req.type) {
      case 'generate': {
        const r = generateWithStats(req.cfg, req.seed)
        return { id: req.id, result: { plans: r?.plans ?? [], poolCount: r?.candidates.length ?? 0 } }
      }
      case 'diagnose':
        return { id: req.id, result: diagnoseEmpty(req.cfg) }
      case 'gallery':
        return { id: req.id, result: randomGalleryPlans(req.cfg, req.seed) }
    }
  } catch (e) {
    return { id: req.id, error: e instanceof Error ? e.message : String(e) }
  }
}
