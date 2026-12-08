// テスト専用: 生成結果（候補と stats）のファイル間キャッシュ。vitest の setupFiles から読まれる。
// キー = 条件・seed・オプション + src/core のソース（*.test.ts 以外）のハッシュ + GEN_VERSION。
// ソースが変われば別のキーになるので、古い結果は使われない。古い版のファイル（書きかけの .tmp を含む）は起動時に消す。
// 無効化: MADORI_GEN_CACHE=0
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GEN_VERSION } from '../core/generate'
import { setCandidateStore, type CandidatePool, type CandidateStore } from '../core/random/engine'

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

let store: CandidateStore | null = null

/** 再現性の検証用: fn の間だけキャッシュを外し、中の生成を必ず計算させる（終わったら元の store に戻す） */
export function withoutGenCache<T>(fn: () => T): T {
  setCandidateStore(null)
  try {
    return fn()
  } finally {
    setCandidateStore(store)
  }
}

if (process.env.MADORI_GEN_CACHE !== '0') {
  mkdirSync(DIR, { recursive: true })
  const ver = `v${GEN_VERSION}-${sourceHash()}`
  // 現行版のプレフィックスで始まらないファイルだけを消す（現行版のファイルは他ワーカーが使用中でも触らない）
  for (const name of readdirSync(DIR)) {
    if (name.startsWith(`${ver}-`)) continue
    try {
      unlinkSync(join(DIR, name))
    } catch {
      /* 他ワーカーが先に消した等は無視 */
    }
  }
  const fileOf = (key: string) => join(DIR, `${ver}-${createHash('sha1').update(key).digest('hex')}.json`)
  store = {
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
  }
  setCandidateStore(store)
}
