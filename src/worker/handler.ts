import { candidatePool, generatePlans } from '../core/generate'
import { galleryPlans } from '../core/enumerate'
import { diagnoseEmpty } from '../core/program'
import type { GenerationRequest, GenerationResponse } from './protocol'

/** 要求を処理して応答にする。Worker の殻から切り離してあるので、Worker なしでテストできる */
export function handleRequest(req: GenerationRequest): GenerationResponse {
  try {
    switch (req.type) {
      case 'generate': {
        const plans = generatePlans(req.cfg, req.seed)
        return { id: req.id, result: { plans, poolCount: candidatePool(req.cfg).length } }
      }
      case 'diagnose':
        return { id: req.id, result: diagnoseEmpty(req.cfg) }
      case 'gallery':
        return { id: req.id, result: galleryPlans(req.cfg) }
    }
  } catch (e) {
    return { id: req.id, error: e instanceof Error ? e.message : String(e) }
  }
}
