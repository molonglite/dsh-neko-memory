/**
 * 分类树（path）与每天体检的单测。
 *
 * 跑法：`node tests/build-paths.mjs && node tests/path.test.mjs`
 * （打包脚本把 src/*.ts 打进 tests/path.test.mjs，源码里 `./db.js` 回落到 `db.ts`）
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { MemoryDb, normalizePath } from '../src/db.js'
import { buildTree, renderTree, auditMemories, renderAudit, 熟顶层 } from '../src/tree.js'

let pass = 0
const ok = (name: string, fn: () => void): void => {
  try {
    fn()
    pass += 1
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.log(`  ✗ ${name}: ${(e as Error).message}`)
    process.exitCode = 1
  }
}

console.log('分类路径')

ok('normalizePath：斜杠归一、去首尾、层级超 4 截断、空→null', () => {
  assert.equal(normalizePath('聊天\\QQ\\私聊\\阿潜'), '聊天/QQ/私聊/阿潜')
  assert.equal(normalizePath('/技术//插件/'), '技术/插件')
  assert.equal(normalizePath('   '), null)
  assert.equal(normalizePath(undefined), null)
  assert.equal(normalizePath('a/b/c/d/e/f'), 'a/b/c/d')
})

ok('写入/更新 path 能存能读（fromRow 同步了列）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-path-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  try {
    const row = db.insert({ level: 'fact', content: '阿潜住在小镇东边', keywords: ['阿潜', '小镇'], project: '鱼缸小镇', path: '小镇/朋友' })
    assert.equal(row.path, '小镇/朋友')
    const back = db.findById(row.id)!.row
    assert.equal(back.path, '小镇/朋友')
    db.update('fact', row.id, { path: '小镇/朋友/阿潜' })
    assert.equal(db.findById(row.id)!.row.path, '小镇/朋友/阿潜')
    // 传空 = 清成未分类
    db.update('fact', row.id, { path: null })
    assert.equal(db.findById(row.id)!.row.path, null)
  } finally {
    db.close()
  }
})

ok('pathStats 按 level+path+status 分组计数', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-pathstats-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  try {
    db.insert({ level: 'fact', content: '一', keywords: ['一'], project: '全局', path: '技术/插件' })
    db.insert({ level: 'fact', content: '二', keywords: ['二'], project: '全局', path: '技术/插件' })
    db.insert({ level: 'lesson', content: '三', keywords: ['三'], project: '全局', path: '技术/插件' })
    db.insert({ level: 'fact', content: '四', keywords: ['四'], project: '全局', path: null })
    const stats = db.pathStats()
    const techFact = stats.find((s) => s.level === 'fact' && s.path === '技术/插件' && s.status === 'active')
    assert.equal(techFact?.n, 2)
    const none = stats.find((s) => s.level === 'fact' && s.path === null)
    assert.equal(none?.n, 1)
  } finally {
    db.close()
  }
})

ok('老库没有 path 列时自动补列（upgrade 幂等）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-pathup-'))
  const file = join(dir, 'memory.db')
  // 造一个「没有 path 列」的旧库
  const raw = new DatabaseSync(file)
  raw.exec(`CREATE TABLE fact (id TEXT PRIMARY KEY, title TEXT, content TEXT NOT NULL, importance INTEGER NOT NULL DEFAULT 1,
    keywords TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'active', source_session TEXT,
    hit_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    last_accessed_at INTEGER, due_at INTEGER, project TEXT)`)
  raw.close()
  const db = new MemoryDb(file)
  try {
    const cols = db.pathStats().length
    assert.equal(typeof cols, 'number')
    const row = db.insert({ level: 'fact', content: '补列后还能写 path', keywords: ['补列'], project: '全局', path: '技术/本机' })
    assert.equal(db.findById(row.id)!.row.path, '技术/本机')
  } finally {
    db.close()
  }
})

console.log('分类树视图')

ok('buildTree：未分类按层拆开、archived 不计入、新顶层单独列出', () => {
  const stats = [
    { level: 'fact' as const, path: '技术/插件', status: 'active', n: 3 },
    { level: 'fact' as const, path: null, status: 'active', n: 2 },
    { level: 'lesson' as const, path: '技术/插件', status: 'active', n: 1 },
    { level: 'fact' as const, path: '技术/插件', status: 'archived', n: 5 },
    { level: 'fact' as const, path: '新世界/岛屿', status: 'active', n: 1 },
  ]
  const tree = buildTree(stats)
  assert.equal(tree.total, 7)
  assert.equal(tree.unclassified.fact, 2)
  assert.deepEqual(tree.newTops, ['新世界'])
  const tech = tree.leaves.find((l) => l.path === '技术/插件')
  assert.equal(tech?.n, 4)
  const text = renderTree(tree)
  assert.ok(text.includes('未分类：2 条'), text)
  assert.ok(text.includes('🆕 新世界/'), text)
})

ok('includeArchived 时 archived 也进树', () => {
  const stats = [{ level: 'fact' as const, path: '技术/插件', status: 'archived', n: 5 }]
  assert.equal(buildTree(stats).total, 0)
  assert.equal(buildTree(stats, { includeArchived: true }).total, 5)
})

console.log('分类体检')

ok('auditMemories：聊天记录挂到 rules 会被标「分类可疑」', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-audit-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  try {
    db.insert({
      level: 'rules',
      content: '主人说别乱花鲸币',
      keywords: ['鲸币', '花钱', '小镇', '规则', '克制', '别乱花', '预算', '钱包'],
      project: '全局',
      path: '聊天/QQ/群聊/某群(123)',
    })
    const report = auditMemories(db)
    assert.ok(report.issues.some((i) => i.kind === '分类可疑'), JSON.stringify(report.issues))
  } finally {
    db.close()
  }
})

ok('auditMemories：关键词不足 8 个会被提醒，够 8 个不报', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-audit-kw-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  try {
    db.insert({ level: 'fact', content: '热键是 ctrl alt space', keywords: ['热键', '输入框'], project: '桌宠', path: '技术/桌宠' })
    db.insert({
      level: 'fact',
      content: '热键也能弹输入框',
      keywords: ['热键', '输入框', '桌面', '打字', '聊天', '弹窗', '快捷键', '桌宠'],
      project: '桌宠',
      path: '技术/桌宠',
    })
    const report = auditMemories(db)
    const kw = report.issues.filter((i) => i.kind === '关键词偏少')
    assert.equal(kw.length, 1)
  } finally {
    db.close()
  }
})

ok('auditMemories：新开的顶层不报（可能真是新枝），未分类会进清单', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-audit-top-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  try {
    db.insert({
      level: 'fact',
      content: '新枝里的东西',
      keywords: ['新枝', '一', '二', '三', '四', '五', '六', '七'],
      project: '全局',
      path: '新世界/岛屿',
    })
    db.insert({ level: 'fact', content: '没分类的一条', keywords: ['没分类'], project: '全局' })
    const report = auditMemories(db)
    assert.equal(report.issues.some((i) => i.path === '新世界/岛屿'), false)
    assert.equal(report.unclassified, 1)
    assert.ok(renderAudit(report).includes('【未分类】'))
  } finally {
    db.close()
  }
})

ok('熟顶层是主人定的那几支（改这里要同步 system prompt 的 path 准则）', () => {
  assert.ok(熟顶层.includes('聊天'))
  assert.ok(熟顶层.includes('自己应该改的'))
})

console.log(`\n通过 ${pass} 项`)
