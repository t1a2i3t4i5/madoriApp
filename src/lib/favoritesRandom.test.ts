import { describe, expect, it } from 'vitest'
import { keyOfPlan, planFromKey, planKey } from '../core/enumerate'
import { GEN_VERSION } from '../core/generate'
import { generateRandom } from '../core/random'
import { CONDITIONS, asOldPlan, defined } from '../core/testing'
import {
  FAVORITES_STORAGE_KEY, addFavorite, isFavorited, isOldVersion, loadFavorites, removeFavorite, saveFavorites,
  type Favorite, type KeyValueStorage,
} from './favorites'
import { encodeHash, parseHash } from './hash'

function memory(): KeyValueStorage {
  const data = new Map<string, string>()
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }
}
const must = (r: ReturnType<typeof addFavorite>): Favorite[] => {
  if (!r.ok) throw new Error('add failed')
  return r.list
}

const { cfg } = defined(CONDITIONS[0])
const rr = generateRandom(cfg, 7)
const newA = defined(rr.plans[0])
// newB は newA と planKey が同じ（外形・アーキタイプが同じ）別の新案。候補（重複除去の後）から探す
const newB = defined(rr.candidates.map((c) => c.plan).find((p) => p !== newA && planKey(p) === planKey(newA) && p.sig !== newA.sig && p.sig !== newA.sigM))
// 旧エンジンの案の形にする案は、newA・newB と配置が別（同じ配置だとお気に入りの重複判定で同一扱いになる）ものにする
const oldPlan = asOldPlan(defined(rr.candidates.map((c) => c.plan).find((p) => ![newA, newB].some((q) => q.sig === p.sig || q.sigM === p.sig))))

describe('お気に入り: 新旧の key の混在', () => {
  it('新 key のお気に入りは key が r-…、保存・復元・重複判定・削除ができる', () => {
    const list = must(addFavorite([], cfg, newA, 1))
    expect(list[0]?.key).toBe(keyOfPlan(newA, cfg))
    expect(list[0]?.key.startsWith('r-')).toBe(true)
    expect(isFavorited(list, cfg, newA)).toBe(true)
    // 同じ外形・アーキタイプの別の新案は別物（planKey の衝突に引きずられない）
    expect(planKey(newA)).toBe(planKey(newB)) // 前提: 現行の planKey では衝突する組
    expect(isFavorited(list, cfg, newB)).toBe(false)
    expect(must(addFavorite(list, cfg, newA, 2))).toHaveLength(1)
    expect(removeFavorite(list, cfg, newA)).toHaveLength(0)
  })

  it('新旧が混在しても保存・読み込みで全部残り、旧版の印は v で決まる', () => {
    let list = must(addFavorite([], cfg, oldPlan, 1))
    list = must(addFavorite(list, cfg, newA, 2))
    list = must(addFavorite(list, cfg, newB, 3))
    // 旧版（GEN_VERSION 15 より前）に保存された旧 key のお気に入りを混ぜる
    list = [defined(list[0]), defined(list[1]), { ...defined(list[2]), v: GEN_VERSION - 1 }]
    expect(list[2]?.key).toBe(planKey(oldPlan))
    const st = memory()
    expect(saveFavorites(st, list)).toBe(true)
    const back = loadFavorites(st)
    expect(back).toHaveLength(3)
    expect(back.map((f) => f.key)).toEqual(list.map((f) => f.key))
    expect(back.some((f) => f.key.startsWith('r-'))).toBe(true)
    expect(back.some((f) => !f.key.startsWith('r-'))).toBe(true)
    expect(back.map(isOldVersion)).toEqual(list.map((f) => f.v !== GEN_VERSION))
    // 保存した案はそのまま表示できる（組み直さない）
    for (const f of back) expect(f.plan).toEqual(list.find((g) => g.key === f.key)?.plan)
  })

  it('key と案（試行）が食い違う・trial が壊れた新 key のデータは捨てる', () => {
    const good = defined(must(addFavorite([], cfg, newA, 1))[0])
    const st = memory()
    const put = (arr: unknown[]) => st.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(arr))
    put([{ ...good, key: keyOfPlan(newB, cfg) }])
    expect(loadFavorites(st)).toHaveLength(0)
    put([{ ...good, plan: { ...good.plan, trial: { seed: 'x', t: 1 } } }])
    expect(loadFavorites(st)).toHaveLength(0)
    put([{ ...good, cfg: { ...good.cfg, rooms: good.cfg.rooms + 1 } }])
    expect(loadFavorites(st)).toHaveLength(0)
    put([good])
    expect(loadFavorites(st)).toHaveLength(1)
  })
})

describe('URL ハッシュ: 新 key のリンク', () => {
  it('p に新 key を載せて往復でき、復元できる。旧 key も従来どおり', () => {
    const state = { ...cfg, seed: 7 }
    const key = keyOfPlan(newA, cfg)
    const parsed = parseHash(encodeHash(state, key))
    expect(parsed.planKey).toBe(key)
    expect(parsed.versionMismatch).toBe(false)
    expect(planFromKey(cfg, parsed.planKey)).toEqual(newA)
    const ok = planKey(oldPlan)
    expect(parseHash(encodeHash(state, ok)).planKey).toBe(ok)
    // 形式不正な r- は捨てる
    expect(parseHash('#c=' + encodeURIComponent(JSON.stringify({ ...cfg, seed: 7, v: GEN_VERSION })) + '&p=r-bad').planKey).toBeUndefined()
  })
})
