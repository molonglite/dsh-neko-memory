/** 分类树单测打包：tests/path.test.mts → tests/path.test.mjs */
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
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
  entryPoints: [`${here}/path.test.mts`],
  outfile: `${here}/path.test.mjs`,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  external: ['@deepseek-ai/schemastery'],
  plugins: [tsFromJs],
  logLevel: 'warning',
})
console.log('tests bundled → tests/path.test.mjs')
