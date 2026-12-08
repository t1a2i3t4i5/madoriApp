// テスト専用: 生成結果（候補と stats）のファイル間キャッシュ。vitest の setupFiles から読まれる。
// キー = 条件・seed・オプション + src/core のソース（*.test.ts 以外）のハッシュ + GEN_VERSION。
// ソースが変われば別のキーになるので、古い結果は使われない（古いファイルは残るだけ）。
// 無効化: MADORI_GEN_CACHE=0
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GEN_VERSION } from '../core/generate'
import { setCandidateStore, type CandidatePool } from '../core/random/engine'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src/core')
const DIR = join(ROOT, 'node_modules/.cache/madori-gen')

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '__fixtures__') continue
    const p = join(dir, e.name)
    if (e.isDirectory()) sourceFiles(p, out)
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}

function sourceHash(): string {
  const h = createHash('sha1')
  for (const f of sourceFiles(SRC).sort()) {
    h.update(f.slice(SRC.length))
    h.update('\0')
    h.update(readFileSync(f))
    h.update('\0')
  }
  return h.digest('hex').slice(0, 16)
}

if (process.env.MADORI_GEN_CACHE !== '0') {
  mkdirSync(DIR, { recursive: true })
  const ver = `v${GEN_VERSION}-${sourceHash()}`
  const fileOf = (key: string) => join(DIR, `${ver}-${createHash('sha1').update(key).digest('hex')}.json`)
  setCandidateStore({
    get(key) {
      const f = fileOf(key)
      if (!existsSync(f)) return undefined
      try {
        return JSON.parse(readFileSync(f, 'utf8')) as CandidatePool
      } catch {
        return undefined // 壊れていれば作り直す
      }
    },
    set(key, value) {
      const f = fileOf(key)
      const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
      try {
        writeFileSync(tmp, JSON.stringify(value))
        renameSync(tmp, f)
      } catch {
        /* キャッシュは補助なので、書けなくてもテストは続ける */
      }
    },
  })
}
