import { handleRequest } from './handler'
import type { GenerationRequest } from './protocol'

// 生成・診断・ギャラリー選抜を処理する Worker の殻（ロジックは handler.ts）。要求は届いた順に1件ずつ処理する
interface WorkerScope {
  onmessage: ((e: MessageEvent<GenerationRequest>) => void) | null
  postMessage(message: unknown): void
}
const scope = self as unknown as WorkerScope
scope.onmessage = (e) => scope.postMessage(handleRequest(e.data))
