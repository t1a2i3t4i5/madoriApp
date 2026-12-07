/**
 * 人気条件の提示案を SVG に書き出す（目視確認用。計測スクリプトで、テストではない）。
 * 実行: npx vite-node scripts/render.tsx <出力ディレクトリ> [seed=1]
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { CONDITIONS, PARTIAL_CONDITIONS } from '../src/core/testing'
import { generateRandom } from '../src/core/random/engine'
import { FloorSvg } from '../src/components/FloorSvg'

const [, , dir = '/tmp/madori-svg', seedArg = '1'] = process.argv
mkdirSync(dir, { recursive: true })
const seed = Number(seedArg)
const idx: string[] = []
for (const { name, cfg } of [...CONDITIONS.slice(0, 3), ...PARTIAL_CONDITIONS.slice(0, 3)]) {
  const r = generateRandom(cfg, seed)
  r.plans.forEach((plan, i) => {
    plan.floors.forEach((_, f) => {
      const svg = renderToStaticMarkup(<FloorSvg plan={plan} floorIdx={f} uid={`u${i}f${f}`} kitchenFace={cfg.feats.includes('kitchenFace')} sweepWindows={cfg.garden > 0} showFurniture />)
      const file = `${name.replace(/[^\w぀-鿿]+/g, '_')}-案${i + 1}-${plan.floors[f]?.label}.svg`
      writeFileSync(`${dir}/${file}`, svg)
      idx.push(file)
    })
  })
}
console.log(idx.length + ' files in ' + dir)
