/**
 * 本地测试打包：src/*.ts → tests/local.test.mjs（单文件，跑 `node tests/local.test.mjs`）。
 *
 * 源码按 ESM/NodeNext 惯例写 `./db.js`，磁盘上是 `db.ts`：解析时回落到同名 .ts。
 * esbuild 是 devDependency（`pnpm i` 后即可用）；产物不入库（见 .gitignore）。
 */
import { build } from 'esbuild'
import { cpSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

const tsFromJs = {
  name: 'ts-from-js',
  setup(b) {
    b.onResolve({ filter: /^\.{1,2}\/.*\.js$/ }, (args) => {
      const p = resolve(args.resolveDir, args.path)
      const ts = p.replace(/\.js$/, '.ts')
      if (existsSync(ts)) return { path: ts }
      return null
    })
  },
}

await build({
  entryPoints: [`${here}/local.test.mts`],
  outfile: `${here}/local.test.mjs`,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  external: ['@deepseek-ai/schemastery'],
  plugins: [tsFromJs],
  logLevel: 'warning',
})
console.log('tests bundled → tests/local.test.mjs')

// prompt 文案运行时按本文件所在目录找 prompts/：测试产物在 tests/ 下，
// 所以把 src/prompts 同步到 tests/prompts（不入库，见 .gitignore）。
cpSync(resolve(here, '..', 'lib', 'prompts'), resolve(here, 'prompts'), { recursive: true })
console.log('prompts 同步 → tests/prompts')
