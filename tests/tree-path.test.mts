import assert from 'node:assert/strict'
import { buildTree, renderTree } from '../src/tree.js'

let pass = 0
const ok = (name: string, fn: () => void) => {
  try { fn(); pass++ } catch (e) { console.error('✗ ' + name); throw e }
}

const stats = [
  { level: 'fact' as const, path: '技术/DSH/记忆', status: 'active', n: 5 },
  { level: 'lesson' as const, path: '技术/DSH/记忆', status: 'active', n: 2 },
  { level: 'fact' as const, path: '技术/桌宠', status: 'active', n: 3 },
  { level: 'fact' as const, path: '聊天/QQ/私聊/某人(1)', status: 'active', n: 4 },
  { level: 'fact' as const, path: null, status: 'active', n: 6 },
  { level: 'fact' as const, path: '技术/DSH/会话', status: 'archived', n: 1 },
]

ok('只看一支：含子枝、不含别的顶层、不含未分类', () => {
  const t = buildTree(stats, { path: '技术/DSH' })
  assert.equal(t.total, 7)
  const paths = t.leaves.map((l) => l.path).sort()
  assert.deepEqual(paths, ['技术/DSH/记忆'])
  assert.equal(t.leaves[0].n, 7)
  // 未分类的条目路径为空，前缀过滤下不参与
  assert.deepEqual(t.unclassified, {})
})

ok('只看一支：末尾斜杠与层级前缀都归一', () => {
  assert.equal(buildTree(stats, { path: '技术/DSH/' }).total, 7)
  assert.equal(buildTree(stats, { path: '技术' }).total, 10)
})

ok('只看一支：默认仍排除 archived', () => {
  assert.equal(buildTree(stats, { path: '技术/DSH', includeArchived: true }).total, 8)
})

ok('只看一支：渲染带表头，命不中时合计 0', () => {
  assert.ok(renderTree(buildTree(stats, { path: '技术/桌宠' }), 20, '技术/桌宠').startsWith('只看 技术/桌宠 这一支'))
  assert.equal(buildTree(stats, { path: '不存在的枝' }).total, 0)
})

console.log(`通过 ${pass} 项`)
