import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
const tsFromJs = {
  name: 'ts-from-js',
  setup(b) {
    b.onResolve({ filter: /^\.{1,2}\/.*\.js$/ }, (a) => {
      const p = resolve(a.resolveDir, a.path)
      const ts = p.replace(/\.js$/, '.ts')
      return existsSync(ts) ? { path: ts } : null
    })
  },
}
const here = process.argv[2]
const nodePaths = process.argv[3]
await build({
  entryPoints: [here + '/src/index.ts'],
  outfile: here + '/lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  external: ['@deepseek-ai/schemastery'],
  plugins: [tsFromJs],
  nodePaths: [nodePaths],
  logLevel: 'info',
})
console.log('built ' + here)
