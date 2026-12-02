/**
 * host 侧打包：src/index.ts → lib/index.js（自包含 ESM，零运行时依赖）。
 *
 * 客户端半边的 lib/client.js 由上游产物保留，不在本脚本里重建；本分支只改 host 代码。
 * 用法：`node build.mjs`（`pnpm build` / 安装时的 `prepare` 都会调用它）。
 */
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// 源码里按 ESM/NodeNext 惯例写 './db.js'，磁盘上是 db.ts：解析时回落到同名 .ts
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
  entryPoints: [`${here}/src/index.ts`],
  outfile: `${here}/lib/index.js`,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  // @deepseek-ai/schemastery 由宿主 profile 提供（peerDependency），不打进产物
  external: ['@deepseek-ai/schemastery'],
  plugins: [tsFromJs],
  logLevel: 'info',
})
