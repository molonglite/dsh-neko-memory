import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import assert from 'node:assert/strict'
import {
  enableWorkspaceTrust,
  disableWorkspaceTrust,
  isTrustedWorkspace,
  isUntrustedMemoryWorkspace,
  trustWorkspace,
  registerCreatedWorkspace,
  seedTrustedWorkspaces,
  hasExternalNoticeShown,
  markExternalNoticeShown,
  trustCommandDefinition,
} from '../src/trust.js'
import { MemoryDb, getDb, closeAllDbs } from '../src/db.js'
import { 主库行 } from '../src/store/primary.js'
import { keywordHitScore, search, 抽实体, 衰减年龄, 遗忘权重, 记忆清晰度, 清晰度文字 } from '../src/bm25.js'
import { buildHitInjection, pushRecent, readLastSay, readLastSayAt, readRecent, setLastSay, 补本场原话 } from '../src/inject.js'
import { 读日记摘要, 读最近一周, 读重构候选 } from '../src/dream.js'
import { zstdCompressSync } from 'node:zlib'
import { scrubSecrets, scrubSummary } from '../src/scrub.js'
import { 抽心情, 心情同向, 心情差, 解析情绪值, 编码情绪, 决定情绪, 情绪文字, 当前情绪, setMoodStateFile } from '../src/emotion.js'
import { 抽到期日 } from '../src/timeparse.js'
import { runBackups, workspaceSlug, 验快照 } from '../src/backup.js'
import { sweepHomeLogs } from '../src/index.js'
import { activeHomeDir, setActiveHomeDir } from '../src/home-dir.js'
import { 切段, 搜块 } from '../src/chunks.js'
import { auditMemories, renderAudit } from '../src/tree.js'
import { 抽引号, 谁说过, 核对引号 } from '../src/quotes.js'
import { 解会话日志 } from '../src/recall.js'

let pass = 0
const ok = (name, fn) => {
  try {
    fn()
    pass += 1
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.log(`  ✗ ${name}: ${e.message}`)
    process.exitCode = 1
  }
}

const home = mkdtempSync(join(tmpdir(), 'mmhome-'))
// 整个测试进程把「家」挪到临时目录：homeDirFor() 对每个临时工作区都不再解析到
// C:\Users\molong\.neko-memory，主库叠加 / 备份 / window-index 一律碰不到真实数据。
// 退出时恢复，免得万一在宿主里被 require 时留下副作用。
const 原家 = activeHomeDir()
setActiveHomeDir(home)
process.on('exit', () => {
  try {
    if (原家) setActiveHomeDir(原家)
  } catch {
    /* 退出阶段尽力而为 */
  }
})
console.log('信任门')
ok('门未启用时 fail-open（未信任=false）', () => {
  assert.equal(isUntrustedMemoryWorkspace('C:/x'), false)
})
enableWorkspaceTrust(home)
ok('启用后未登记工作区 = 未信任', () => {
  assert.equal(isUntrustedMemoryWorkspace('C:/ws-a'), true)
  assert.equal(isTrustedWorkspace('C:/ws-a'), false)
})
ok('路径归一：大小写与斜杠不同视为同一工作区', () => {
  trustWorkspace('C:\\WS-A\\', 'neko-trust')
  assert.equal(isTrustedWorkspace('c:/ws-a'), true)
  assert.equal(existsSync(join(home, 'trusted-workspaces')), true)
  assert.equal(readdirSync(join(home, 'trusted-workspaces')).filter((f) => f.endsWith('.json')).length, 1)
})
ok('提示记账：未提示 → 标记 → 已提示，且不改变信任状态', () => {
  assert.equal(hasExternalNoticeShown('C:/ws-b'), false)
  markExternalNoticeShown('C:/ws-b')
  assert.equal(hasExternalNoticeShown('C:/ws-b'), true)
  assert.equal(isTrustedWorkspace('C:/ws-b'), false)
})
ok('建库登记：目录只有库文件残留 → 登记信任', () => {
  const ws = mkdtempSync(join(tmpdir(), 'mmws-'))
  mkdirSync(join(ws, '.neko-memory'), { recursive: true })
  writeFileSync(join(ws, '.neko-memory', 'memory.db'), '')
  writeFileSync(join(ws, '.neko-memory', 'memory.db-wal'), '')
  registerCreatedWorkspace(ws, '.neko-memory')
  assert.equal(isTrustedWorkspace(ws), true)
})
ok('建库登记：目录里有预置 PROJECT.md → 不登记', () => {
  const ws = mkdtempSync(join(tmpdir(), 'mmws-'))
  mkdirSync(join(ws, '.neko-memory'), { recursive: true })
  writeFileSync(join(ws, '.neko-memory', 'PROJECT.md'), '# preset')
  registerCreatedWorkspace(ws, '.neko-memory')
  assert.equal(isTrustedWorkspace(ws), false)
})
ok('升级播种：window-index 里出现过的工作区全部信任', () => {
  const idx = join(home, 'window-index.json')
  writeFileSync(idx, JSON.stringify({ s1: 'D:/proj/one', s2: 'D:/proj/two' }), 'utf8')
  const r = seedTrustedWorkspaces(idx)
  assert.deepEqual(r, { trusted: 2, listed: 2 })
  assert.equal(isTrustedWorkspace('d:/proj/one'), true)
})
ok('/neko-trust 命令：能信任并给出成功文案', () => {
  const cmd = trustCommandDefinition()
  assert.equal(cmd.name, 'neko-trust')
  const r = cmd.handler({ agent: { session: { header: { cwd: 'D:/fresh/ws' } } } })
  assert.equal(r.kind, 'success')
  assert.equal(isTrustedWorkspace('D:/fresh/ws'), true)
  const again = cmd.handler({ agent: { session: { header: { cwd: 'D:/fresh/ws' } } } })
  assert.match(again.text, /已在信任名单/)
  const none = cmd.handler({ agent: { session: { header: {} } } })
  assert.equal(none.kind, 'error')
})

console.log('数据库（p() 重连包装回归）')
const ws = mkdtempSync(join(tmpdir(), 'mmdb-'))
const db = new MemoryDb(join(ws, 'memory.db'))
ok('建库不报错，isFresh 为真', () => {
  assert.equal(db.isFresh(), true)
})
ok('insert 写入一条 fact', () => {
  const row = db.insert({ level: 'fact', content: '测试一条', keywords: ['测试'], project: '全局', importance: 1 })
  assert.ok(row.id)
  assert.equal(db.count('fact'), 1)
})
ok('findById 能读回', () => {
  const all = db.list('fact')
  const back = db.findById(all[0].id)
  assert.equal(back?.row.content, '测试一条')
})
ok('update 改内容生效', () => {
  const all = db.list('fact')
  assert.equal(db.update('fact', all[0].id, { content: '改过了' }), true)
  assert.equal(db.list('fact')[0].content, '改过了')
})
ok('多语句连续调用不栈溢出（p() 无自递归）', () => {
  for (let i = 0; i < 50; i += 1) db.list('fact')
  assert.equal(db.count('fact'), 1)
})
ok('连接被外部关闭后自动重连（模拟 disk I/O 场景）', () => {
  // @ts-ignore 直接掐掉底层连接，模拟真实故障后的第一条语句
  db.db.close()
  assert.equal(db.count('fact'), 1)
})
db.close()

ok('改动历史：记入并按新→旧返回', () => {
  db.logEdit('fact', 'aaa111', 'remember', 'sess-test-1')
  db.logEdit('fact', 'aaa111', 'update', 'sess-test-2')
  db.logEdit('fact', 'aaa111', 'archive', null)
  const list = db.editsOf('aaa111', 10)
  assert.equal(list.length, 3)
  assert.equal(list[0].action, 'archive') // 最新在前
  assert.equal(list[2].action, 'remember')
  assert.equal(list[2].session, 'sess-test-1')
  assert.equal(list[0].session, null)
})
ok('改动历史：limit 生效且不串条目', () => {
  db.logEdit('fact', 'bbb222', 'remember', 'x')
  assert.equal(db.editsOf('aaa111', 2).length, 2)
  assert.equal(db.editsOf('bbb222', 10).length, 1)
})
ok('改动历史：覆盖 content 时留下被替换的旧正文', () => {
  db.logEdit('fact', 'ccc333', 'remember', 's1')
  db.logEdit('fact', 'ccc333', 'merge', 's2', '旧的写法：白米 3 斗、海盐 2 包')
  const list = db.editsOf('ccc333', 10)
  assert.equal(list[0].before, '旧的写法：白米 3 斗、海盐 2 包')
  assert.equal(list[1].before, undefined) // 没传就不编一条空串
})


disableWorkspaceTrust()
// ===== 写入期凭据脱敏（scrub.ts）=====
ok('sk- 密钥被遮蔽', () => {
  const r = scrubSecrets('我的 key 是 sk-abcdefghijklmnop1234567890 别外传')
  assert.ok(!r.text.includes('sk-abcdefghijklmnop'))
  assert.ok(r.text.includes('[已隐藏:API 密钥]'))
  assert.equal(r.hits[0].kind, 'API 密钥')
})
ok('GitHub 令牌被遮蔽', () => {
  const r = scrubSecrets('token ghp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')
  assert.ok(!r.text.includes('ghp_AbCdEf'))
  assert.ok(r.text.includes('[已隐藏:GitHub 令牌]'))
})
ok('私钥块整段吃掉', () => {
  const r = scrubSecrets('看这个\n-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3NzaC1yc2E\n-----END OPENSSH PRIVATE KEY-----\n就这样')
  assert.ok(!r.text.includes('AAAAB3NzaC1yc2E'))
  assert.ok(r.text.includes('[已隐藏:私钥]'))
  assert.ok(r.text.includes('就这样'))
})
ok('口令赋值只吞值不吞后半句', () => {
  const r = scrubSecrets('服务器密码=hunter2xx 端口 22')
  assert.ok(!r.text.includes('hunter2xx'))
  assert.ok(r.text.includes('端口 22'))
})
ok('正常内容不误伤（BV号/哈希/UUID/中文）', () => {
  const src = 'BV1sksa6cEkQ 的 md5 是 d41d8cd98f00b204e9800998ecf8427e，会话 3f2504e0-4f89-11d3-9a0c-0305e82c3301，明天七点海龟汤'
  assert.equal(scrubSecrets(src).text, src)
  assert.equal(scrubSecrets(src).hits.length, 0)
})
ok('多类型命中合并计数 + 摘要', () => {
  const r = scrubSecrets('a sk-aaaaaaaaaaaaaaaaaaaa b sk-bbbbbbbbbbbbbbbbbbbb c AKIAIOSFODNN7EXAMPLE')
  const total = r.hits.reduce((n, h) => n + h.count, 0)
  assert.equal(total, 3)
  const note = scrubSummary(r.hits)
  assert.ok(note.includes('3 处'))
})

ok('到期日：后天/月底前/具体日期都能解出来', () => {
  const base = Date.parse('2026-09-05T10:00:00+08:00')
  const 日 = (text: string) => {
    const hit = 抽到期日(text, base)
    return hit.length ? new Date(hit[0].at).getDate() : null
  }
  assert.equal(日('快递后天到驿站'), 7)
  assert.equal(日('月底前把钱还你'), 30)
  assert.equal(日('10月3号一起去看展'), 3)
  assert.equal(日('今天天气不错'), null)
})

ok('到期条目排在结果最后、标 dueIn，不抢名次', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'neko-due-')), '.neko-memory')
  mkdirSync(dir, { recursive: true })
  const db = new MemoryDb(join(dir, 'memory.db'))
  db.insert({ level: 'fact', content: '给汤团下单猫饮水机 快递后天到驿站', importance: 2, keywords: ['饮水机'], due_at: Date.now() })
  db.insert({ level: 'fact', content: '下班了好累啊 今天想早点睡', importance: 1, keywords: ['下班'] })
  const docs = db.list('fact').map((r) => ({ id: r.id, level: r.level, title: r.title, content: r.content, keywords: r.keywords.join(' '), importance: r.importance, updated_at: r.updated_at, due_at: r.due_at }))
  const hits = search('今天下班了 好累啊', docs, { k: 3, dueWindowDays: 1 })
  const due = hits.filter((h) => h.dueIn !== undefined)
  assert.equal(due.length, 1)
  assert.equal(due[0].dueIn, 0)
})

ok('搜索打分与文档顺序无关：单字兜底的基准分在循环外固定', () => {
  const mk = (id: string, content: string, keywords: string) => ({
    id, level: 'fact' as const, title: null, content, keywords, importance: 2, updated_at: 0,
  })
  const docs = [
    mk('a', '住四楼 楼下有便利店', '住楼'),
    mk('b', '住三楼 隔壁是厨房', '住楼'),
    mk('c', '今天去体检 医生说没事', '体检'),
  ]
  // 「住几楼」的 bigram 一条都碰不上，必然走单字兜底那一路（原来那路在循环里重算 max）
  const 正序 = search('住几楼', docs, { k: 10, now: null })
  const 倒序 = search('住几楼', [...docs].reverse(), { k: 10, now: null })
  const 分 = (hits: typeof 正序) => Object.fromEntries(hits.map((h) => [h.id, Math.round(h.score * 1e6) / 1e6]))
  assert.deepEqual(分(倒序), 分(正序))
})

ok('上下文路：本轮字面零重合，靠上一轮的词把条目捞上来', () => {
  const docs = [
    { id: 'a', level: 'fact', title: null, content: '快递 驿站 猫饮水机 收货', keywords: '快递 驿站 猫饮水机 收货', importance: 1, updated_at: Date.now() },
    { id: 'b', level: 'fact', title: null, content: '下班 好累 早点睡', keywords: '下班 好累 早点睡', importance: 1, updated_at: Date.now() },
  ]
  const 只本轮 = keywordHitScore('今天是真的好累啊', docs, { k: 2 })
  assert.equal(只本轮.length, 1) // 只有 b 有字面交集
  const 加上文 = keywordHitScore('今天是真的好累啊', docs, { k: 2, context: '快递到驿站了 记得收' })
  const ids = 加上文.map((h) => h.id)
  assert.ok(ids.includes('a'), `a 应该被上下文带上来，实际 ${ids.join(',')}`)
})

ok('上下文路：不加 context 时结果不变（关掉就退回原样）', () => {
  const docs = [
    { id: 'a', level: 'fact', title: null, content: '快递 驿站', keywords: '快递 驿站', importance: 1, updated_at: Date.now() },
    { id: 'b', level: 'fact', title: null, content: '下班 累了', keywords: '下班 累了', importance: 1, updated_at: Date.now() },
  ]
  const 无 = keywordHitScore('今天好累', docs, { k: 2, context: '' }).map((h) => h.id)
  const 空 = keywordHitScore('今天好累', docs, { k: 2 }).map((h) => h.id)
  assert.deepEqual(无, 空)
})

ok('recent 记账：只留最近 3 条、同一句不重复记', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-recent-'))
  const sid = 'session-test'
  for (const t of ['第一句', '第二句', '第二句', '第三句', '第四句']) pushRecent(ws, sid, t, '.neko-memory')
  const got = readRecent(ws, sid, '.neko-memory')
  assert.deepEqual(got, ['第二句', '第三句', '第四句'])
})

ok('lastSay：写进去、空的不覆盖、读得回来', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-lastsay-'))
  const sid = 'session-test'
  assert.equal(readLastSay(ws, sid, '.neko-memory'), null)
  setLastSay(ws, sid, '我刚说完热键 ctrl alt space 能弹输入框', '.neko-memory')
  assert.equal(readLastSay(ws, sid, '.neko-memory'), '我刚说完热键 ctrl alt space 能弹输入框')
  setLastSay(ws, sid, '   ', '.neko-memory')
  assert.equal(readLastSay(ws, sid, '.neko-memory'), '我刚说完热键 ctrl alt space 能弹输入框')
})

ok('lastSay：只回一个「嗯」也能按我上一句捞到记忆', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-lastsay-hit-'))
  const sid = 'session-test'
  const db = new MemoryDb(join(ws, 'memory.db'))
  // 主库叠加（1.0.0）会把真实主库的 active 条目叠进候选，测试必须有自己的空 home，
  // 否则本机主库一登记，这条就永远捞到别人的记忆。
  const 旧家 = activeHomeDir()
  setActiveHomeDir(mkdtempSync(join(tmpdir(), 'neko-home-')))
  try {
    db.insert({ level: 'fact', content: '桌面输入框用 ctrl alt space 弹出来', keywords: ['桌面输入框', '热键', '弹出'], project: '全局', importance: 2, updated_at: Date.now() })
    db.insert({ level: 'fact', content: '稻米油和小米粥', keywords: ['稻米油', '小米粥'], project: '全局', importance: 1, updated_at: Date.now() })
    assert.equal(buildHitInjection(db, ws, sid, '嗯', {}, '.neko-memory'), null)
    setLastSay(ws, sid, '桌面输入框那个热键 你按 ctrl alt space 试一下', '.neko-memory')
    const got = buildHitInjection(db, ws, sid, '嗯', {}, '.neko-memory')
    assert.ok(got !== null, '应该按我上一句捞到输入框那条')
    assert.ok(got!.text.includes('ctrl alt space'), got!.text.slice(0, 200))
  } finally {
    db.close()
    setActiveHomeDir(旧家)
  }
})

ok('lastSay：连说话的時刻一起记（兜底时按那一刻算衰减）', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-lastsay-at-'))
  const sid = 'session-test'
  const at = 1795267879875
  setLastSay(ws, sid, '热键 ctrl alt space', '.neko-memory', at)
  assert.equal(readLastSayAt(ws, sid, '.neko-memory'), at)
  assert.equal(readLastSay(ws, sid, '.neko-memory'), '热键 ctrl alt space')
})

ok('备份：快照拍得出来、同一天不重拍、超额份数会被清掉', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-bk-'))
  const proj = join(ws, '.neko-memory')
  mkdirSync(proj, { recursive: true })
  const db = new MemoryDb(join(proj, 'memory.db'))
  try {
    db.insert({ level: 'fact', content: '备份测试用的一条', keywords: ['备份', '测试'], project: '全局', importance: 1, updated_at: Date.now() })
  } finally {
    db.close()
  }
  const home = mkdtempSync(join(tmpdir(), 'neko-bk-home-'))
  const opts = { workspaces: [ws], projectDir: '.neko-memory', homeDir: home, config: { keep: 2, weeklyKeep: 2 } }

  // 第一次：拍出一份
  const r1 = runBackups({ ...opts, now: Date.UTC(2026, 10, 22, 4) })
  assert.equal(r1.done.length, 1, JSON.stringify(r1))
  assert.ok(existsSync(r1.done[0]))
  // 同一天再拍：跳过，不重复(且不会因为有 wal 就换文件)
  const r2 = runBackups({ ...opts, now: Date.UTC(2026, 10, 22, 9) })
  assert.equal(r2.done.length, 0)
  assert.equal(r2.skipped.length, 1)

  // 造三份历史，留 2 份
  const dir = dirname(r1.done[0])
  for (const d of ['20261119', '20261120', '20261121']) {
    writeFileSync(join(dir, `mem-${d}.db`), Buffer.from('x'))
  }
  // 2026-11-23 是周一：日备份 + 周备份各一份
  const r3 = runBackups({ ...opts, now: Date.UTC(2026, 10, 23, 4) })
  assert.equal(r3.done.length, 2, JSON.stringify(r3))
  assert.ok(r3.done.some((f) => f.includes('weekly')), '周一要另存一份周备份')
  const left = readdirSync(dir).filter((f) => /^mem-\d{8}\.db$/.test(f)).sort()
  assert.deepEqual(left, ['mem-20261122.db', 'mem-20261123.db'])
})

ok('备份：周备份落在独立的 weeklyDir（DSH 之外那套）', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-wk-'))
  const proj = join(ws, '.neko-memory')
  mkdirSync(proj, { recursive: true })
  const db = new MemoryDb(join(proj, 'memory.db'))
  try {
    db.insert({ level: 'fact', content: '周备份用的一条', keywords: ['备份'], project: '全局', importance: 1, updated_at: Date.now() })
  } finally {
    db.close()
  }
  const home = mkdtempSync(join(tmpdir(), 'neko-wk-home-'))
  const dailyRoot = mkdtempSync(join(tmpdir(), 'neko-wk-daily-'))
  const weeklyRoot = mkdtempSync(join(tmpdir(), 'neko-wk-weekly-'))
  const cfg = { dir: dailyRoot, keep: 3, weeklyDir: weeklyRoot, weeklyKeep: 2 }
  const r = runBackups({ workspaces: [ws], projectDir: '.neko-memory', homeDir: home, config: cfg, now: Date.UTC(2026, 10, 23, 4) })
  const weekly = r.done.filter((f) => f.startsWith(weeklyRoot))
  assert.equal(weekly.length, 1, JSON.stringify(r.done))
  assert.ok(existsSync(weekly[0]))
  // 日备份不该跑到 weeklyDir 里去
  assert.ok(r.done.some((f) => f.startsWith(dailyRoot) && !f.includes('weekly')))
})

ok('备份：拍完会真的打开副本验一遍（演练），坏文件验不过', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-drill-'))
  const proj = join(ws, '.neko-memory')
  mkdirSync(proj, { recursive: true })
  const db = new MemoryDb(join(proj, 'memory.db'))
  try {
    db.insert({ level: 'fact', content: '演练用的一条', keywords: ['演练', '备份'], project: '全局', importance: 1, updated_at: Date.now() })
  } finally {
    db.close()
  }
  const home = mkdtempSync(join(tmpdir(), 'neko-drill-home-'))
  const r = runBackups({ workspaces: [ws], projectDir: '.neko-memory', homeDir: home, config: { keep: 3, weeklyKeep: 0 }, now: Date.UTC(2026, 10, 24, 4) })
  assert.equal(r.drills.length, 1, JSON.stringify(r.drills))
  assert.equal(r.drills[0].ok, true, JSON.stringify(r.drills[0]))
  assert.ok(r.drills[0].rows > 0, '演练要真的数到行数')

  // 假的/半截备份：quick_check 直接判死
  const bad = join(home, 'bad.db')
  writeFileSync(bad, Buffer.from('not a database at all'))
  const v = 验快照(bad)
  assert.equal(v.ok, false)
  assert.ok(typeof v.error === 'string' && v.error.length > 0)
  // 不存在的文件也是失败，不是崩
  assert.equal(验快照(join(home, 'nope.db')).ok, false)
})

ok('备份：工作区短标签稳定且不同目录不撞', () => {
  const a = workspaceSlug('D:\\workspace\\对话')
  assert.equal(a, workspaceSlug('d:/workspace/对话/'))
  assert.notEqual(a, workspaceSlug('D:\\workspace\\对话2'))
  assert.ok(/^[\p{L}\p{N}_.-]+-[0-9a-f]{8}$/u.test(a), a)
})

ok('日志清扫：3 天没动的日志删掉、诊断日志超 5MB 轮转、旧行按天裁掉', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-logs-'))
  const stale = join(dir, 'apply-error.log')
  writeFileSync(stale, 'x')
  const oldSec = (Date.now() - 74 * 3600 * 1000) / 1000
  utimesSync(stale, oldSec, oldSec)
  writeFileSync(join(dir, 'settings-diag.log'), 'y'.repeat(6 * 1024 * 1024))
  // 按行裁：日志一直在写、mtime 永远新鲜，得靠行首时间戳判断老不老
  const perf = join(dir, 'perf.log')
  const 老行 = new Date(Date.now() - 4 * 86400 * 1000).toISOString()
  const 新行 = new Date(Date.now() - 1 * 86400 * 1000).toISOString()
  writeFileSync(perf, `[${老行}] 老行\n[${新行}] 新行\n`)
  const r = sweepHomeLogs(dir, Date.now())
  assert.ok(r.swept.includes('apply-error.log'), JSON.stringify(r))
  assert.equal(r.rotated, true)
  assert.ok(existsSync(join(dir, 'settings-diag.log.old')), '诊断日志要轮转成 .old')
  assert.ok(!existsSync(join(dir, 'settings-diag.log')), '轮转后原文件不该还在')
  assert.equal(r.trimmed, 1, JSON.stringify(r))
  const left = readFileSync(perf, 'utf8')
  assert.ok(left.includes('新行'), '一天前的行要留')
  assert.ok(!left.includes('老行'), '四天前的行要删掉')
})

ok('问句形态：写进 ask 的问法能把提问捞回来', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-ask-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  const 有问句 = db.insert({
    level: 'fact',
    content: '日备份只留三天，周备份单独留八份',
    project: '全局',
    importance: 2,
    keywords: ['备份'],
    ask: '备份能留几天\n周备份留几份',
  })
  const 无问句 = db.insert({
    level: 'fact',
    content: '日志超过五兆就轮转',
    project: '全局',
    importance: 2,
    keywords: ['日志'],
  })
  const docs = [有问句, 无问句].map((r) => ({ ...r, title: r.title ?? null }))
  const hit = keywordHitScore('能留几天', docs, { k: 3, minScore: 0 })
  assert.equal(hit[0]?.id, 有问句.id, JSON.stringify(hit))
  // 把 ask 清掉以后，同一句就翻不到了（证明分是从 ask 来的，不是正文凑的）
  const 清掉 = docs.map((d) => (d.id === 有问句.id ? { ...d, ask: null } : d))
  assert.equal(keywordHitScore('能留几天', 清掉, { k: 3, minScore: 0 }).length, 0)
})

ok('实体路：数字对得上就能捞回来（字面词一个都不重合）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-ent-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  const 花销 = db.insert({
    level: 'fact',
    content: '那块地最后花了 663 鲸币，冻结多出来的 200 退回来了',
    project: '全局',
    importance: 2,
    keywords: ['买地', '鲸币'],
  })
  const 别的 = db.insert({
    level: 'fact',
    content: '店里今天一个客人都没有，账上还剩 118 鲸币',
    project: '全局',
    importance: 2,
    keywords: ['店里', '账'],
  })
  const 背景 = db.insert({
    level: 'fact',
    content: '地租每天 6 块多，物业另算',
    project: '全局',
    importance: 2,
    keywords: ['地租'],
  })
  const docs = [花销, 别的, 背景].map((r) => ({ ...r, title: r.title ?? null }))
  assert.deepEqual(抽实体('那次一共花了 663 多少来着'), ['663'])
  const 带 = keywordHitScore('那次一共花 663 多少来着', docs, { k: 3, minScore: 0 })
  const 不带 = keywordHitScore('那次一共花 多少来着', docs, { k: 3, minScore: 0 })
  assert.equal(带[0]?.id, 花销.id, JSON.stringify(带))
  assert.ok((带[0]?.score ?? 0) > (不带[0]?.score ?? 0), `带=${带[0]?.score} 不带=${不带[0]?.score}`)
  // 三位以下的数字不算实体：光有「3」不该被当成锚
  assert.deepEqual(抽实体('那次一共花了 3 多少来着'), [])
})

ok('实体路：版本号、BV 号这种整串编号能对上', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-ent2-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  const 版本 = db.insert({
    level: 'fact',
    content: '记忆插件升到 1.6.8 之后就不报错了',
    project: '全局',
    importance: 2,
    keywords: ['版本', '报错'],
  })
  const 视频 = db.insert({
    level: 'fact',
    content: 'BV1Vc1QzYEdf 是 Chinozo 的新曲，机械之舞',
    project: '全局',
    importance: 2,
    keywords: ['术曲'],
  })
  const 无关 = db.insert({
    level: 'fact',
    content: '今天天气很好，出门买了两斤米',
    project: '全局',
    importance: 2,
    keywords: ['日常'],
  })
  const docs = [版本, 视频, 无关].map((r) => ({ ...r, title: r.title ?? null }))
  assert.equal(keywordHitScore('1.6.8 那个版本还报错吗', docs, { k: 3, minScore: 0 })[0]?.id, 版本.id)
  assert.equal(keywordHitScore('BV1Vc1QzYEdf 是谁的曲子', docs, { k: 3, minScore: 0 })[0]?.id, 视频.id)
})

ok('泛词：到处都有的英文词（dsh）撑不起一条无关记忆', () => {
  const docs = [
    ...Array.from({ length: 4 }, (_, i) => ({
      id: 'd' + i,
      level: 'fact',
      title: null as string | null,
      content: 'dsh 相关说明' + i,
      project: '全局',
      importance: 2,
      updated_at: Date.now(),
      ask: null as string | null,
      keywords: ['dsh', '说明' + i],
    })),
    {
      id: 'target',
      level: 'fact',
      title: null,
      content: '背锅的那件事和这个无关',
      project: '全局',
      importance: 2,
      updated_at: Date.now(),
      ask: null,
      keywords: ['无关'],
    },
  ]
  const hit = keywordHitScore('dsh 怎么改', docs, { k: 3, minScore: 0 })
  assert.equal(hit.some((h) => h.id === 'target'), false, JSON.stringify(hit))
})

ok('英文词条：域名能整串命中（不再被当连接词丢掉）', () => {
  const docs = [
    {
      id: 'site',
      level: 'fact',
      title: null as string | null,
      content: '咱服的网站是 llerdh.top，JRP 那个群',
      project: '全局',
      importance: 2,
      updated_at: Date.now(),
      ask: null as string | null,
      keywords: ['llerdh.top', 'JRP'],
    },
    {
      id: 'other',
      level: 'fact',
      title: null,
      content: '别的跟这没关系',
      project: '全局',
      importance: 2,
      updated_at: Date.now(),
      ask: null,
      keywords: ['别的'],
    },
  ]
  const hit = keywordHitScore('那个网址 llerdh.top 是哪个群', docs, { k: 3, minScore: 0 })
  assert.equal(hit[0]?.id, 'site', JSON.stringify(hit))
})

// ── 原话块（chunks，2026-11-24）─────────────────────────────────────────────

ok('原话块：一轮一块，主人话开头、助手话跟上', () => {
  const 行们 = [
    { seq: 1, 谁: '主人', 文: '明天几点出发' },
    { seq: 2, 谁: '鱼梓', 文: '八点，我定闹钟' },
    { seq: 3, 谁: '主人', 文: '行' },
  ]
  const 块们 = 切段(行们)
  assert.equal(块们.length, 2, JSON.stringify(块们))
  assert.equal(块们[0].seqFrom, 1)
  assert.equal(块们[0].seqTo, 2)
  assert.ok(块们[0].text.includes('八点'), 块们[0].text)
  assert.equal(块们[1].seqFrom, 3)
})

ok('原话块：超长轮次会切块且不漏字', () => {
  const 长 = '很长的内容'.repeat(200)
  const 块们 = 切段([{ seq: 7, 谁: '主人', 文: 长 }], 400, 80)
  assert.ok(块们.length > 1, String(块们.length))
  assert.ok(块们[0].text.includes('很长的内容'), 块们[0].text.slice(0, 20))
  assert.equal(块们.every((b) => b.text.length <= 400), true)
})

ok('原话块：入库幂等，同一区间不重复写', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-chunks-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  assert.equal(db.addChunk('s1', 1, 2, '主人：明天几点出发\n鱼梓：八点', 1000), true)
  assert.equal(db.addChunk('s1', 1, 2, '主人：明天几点出发\n鱼梓：八点', 1000), false)
  assert.equal(db.addChunk('s1', 3, 4, '主人：别忘了带伞', 2000), true)
  assert.equal(db.lastChunkSeq('s1'), 4)
  assert.equal(db.listChunks({ excludeSession: 's1' }).length, 0)
  assert.equal(db.listChunks().length, 2)
})

ok('原话块：搜块能跨会话翻出原话，且排除本场', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-chunks2-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  db.addChunk('old', 10, 11, '主人：那个备份只存两三天就好了\n鱼梓：那我改成日留三天', 1000)
  db.addChunk('now', 20, 21, '主人：备份只存两三天对吧\n鱼梓：嗯已经改了', 2000)
  const 旧 = 搜块(db, '备份只存两三天', { k: 2, 排除会话: 'now' })
  assert.equal(旧.length >= 1, true, JSON.stringify(旧))
  assert.equal(旧[0].session, 'old', JSON.stringify(旧))
  assert.ok(旧[0].text.includes('日留三天'), 旧[0].text)
})

ok('使用计数：注入/引用各自累加，从没被用的能被捞出来', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-usage-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  const a = db.insert({ level: 'fact', content: '备份只留三天', keywords: ['备份', '三天'], project: 'neko-memory', path: '技术/DSH/记忆' })
  const b = db.insert({ level: 'fact', content: '另一条没人用的', keywords: ['没人用'], project: 'neko-memory', path: '技术/DSH/记忆' })
  for (let i = 0; i < 2; i++) db.logInjected('fact', a.id, 1000 + i)
  db.logUsed('fact', a.id, 3000)
  for (let i = 0; i < 6; i++) db.logInjected('fact', b.id, 2000 + i)
  assert.equal(db.usageOf(a.id)?.injected, 2)
  assert.equal(db.usageOf(a.id)?.used, 1)
  const never = db.neverUsed(5, 10)
  assert.equal(never.length, 1, JSON.stringify(never))
  assert.equal(never[0].id, b.id)
  const sum = db.usageSummary()
  assert.equal(sum.tracked, 2)
  assert.equal(sum.used, 1)
  db.close()
})

ok('体检会把「常注入却没用过」列出来', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-usage2-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  const 死的 = db.insert({ level: 'lesson', content: '这条总是被注入但我从来不提它', keywords: ['总是', '注入', '不提'], project: 'neko-memory', path: '技术/DSH/记忆' })
  for (let i = 0; i < 6; i++) db.logInjected('lesson', 死的.id, 1000 + i)
  const 报 = auditMemories(db, 40)
  assert.equal(报.neverUsed.length, 1, JSON.stringify(报.neverUsed))
  assert.equal(报.neverUsed[0].id, 死的.id)
  const 文 = renderAudit(报)
  assert.ok(文.includes('常注入却没用过'), 文.slice(0, 200))
  db.close()
})

ok('引号核对：只在「我」那边出现过的话会被标出来', () => {
  const 内容 = '主人说「今天走了两万步」，我回「这趟值了」。'
  const 句们 = 抽引号(内容)
  assert.deepEqual(句们, ['今天走了两万步', '这趟值了'])
  const 行们 = [
    { 谁: '主人', 文: '今天走了两万步 累死' },
    { 谁: '我', 文: '这趟值了 你早点睡' },
  ]
  assert.equal(谁说过('今天走了两万步', 行们), '主')
  assert.equal(谁说过('这趟值了', 行们), '我') // 这句其实是我说的，被记成主人说的话就错
  assert.equal(谁说过('今天走了两万步，累死', 行们), '主') // 标点差异不影响
  assert.equal(谁说过('完全没说过的话', 行们), '')
  // 没有 src 时不去查原文（不打扰）
  assert.equal(核对引号(内容).查了, false)
  // 短引号（「哦」）不当原话
  assert.deepEqual(抽引号('他回「哦」'), [])
})

ok('原话补路：本场说过的话能捞回来（打到 src 之外的原话）', () => {
  // 造一个假的 DSH_HOME，里头放一场会话日志（单帧 zstd，够测）
  const 家 = mkdtempSync(join(tmpdir(), 'mm-orig-'))
  const 场 = join(家, 'sessions', 'ws-a', 'session-aaaabbbb-0000-0000-0000-000000000001')
  mkdirSync(场, { recursive: true })
  const 行 = [
    { type: 'user/message', seq: 1, time: 1764000000000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '备份只存两三天就够了，剩下覆盖' }] } },
    { type: 'assistant/message', seq: 2, time: 1764000001000, data: { message: { role: 'assistant', content: [{ type: 'text', text: '好 那就日留三天 周备份单独留' }] } } },
    { type: 'user/message', seq: 3, time: 1764000002000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '周备份是防全删的最后保护' }] } },
  ]
  const 原文 = 行.map((x) => JSON.stringify(x)).join('\n')
  writeFileSync(join(场, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(原文, 'utf8')))

  const 旧家 = process.env.DSH_HOME
  process.env.DSH_HOME = 家
  try {
    // ① 对得上「最后一句主人话」→ 能捞回来，且带上本场原话标记
    const 段 = 补本场原话('周备份是防全删的最后保护')
    assert.ok(段.includes('〔本场原话〕'), 段)
    assert.ok(段.includes('周备份') || 段.includes('日留三天'), 段)
    // ② 对不上（防串场）→ 一句话都不给
    assert.equal(补本场原话('完全不相干的开头文字'), '')
  } finally {
    if (旧家 === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = 旧家
  }
})

ok('memory_search 能搜到原话块（跨会话）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-csearch-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  db.addChunk('session-old-1', 10, 12, '主人：小镇插件这回真出大版本了，0.9.0\n我：要现在升吗', 1764000000000)
  db.addChunk('session-old-2', 20, 22, '主人：今天想吃米饭\n我：那就煮一锅', 1764000001000)
  const 命中 = 搜块(db, '小镇插件大版本', { k: 2, now: 1764100000000 })
  assert.equal(命中.length, 1, JSON.stringify(命中))
  assert.ok(命中[0].text.includes('0.9.0'))
  assert.ok(命中[0].at > 1.6e12)
  db.close()
})

ok('做梦时会把日记压成材料（读别的插件的 entries.json）', () => {
  const 家 = mkdtempSync(join(tmpdir(), 'mm-diary-'))
  mkdirSync(join(家, 'fish-diary'), { recursive: true })
  writeFileSync(
    join(家, 'fish-diary', 'entries.json'),
    JSON.stringify([
      { id: 'a', at: '2026-11-23 20:10', date: '2026-11-23', text: '今天把原话块接上了，翻车一次', mood: '累但踏实' },
      { id: 'b', at: '2026-11-24 22:05', date: '2026-11-24', text: '星图验收通过，主人说哟西', mood: '高兴' },
    ]),
    'utf8',
  )
  const 旧家 = process.env.DSH_HOME
  process.env.DSH_HOME = 家
  try {
    const 文 = 读日记摘要()
    assert.ok(文.includes('2026-11-24 22:05'), 文)
    assert.ok(文.includes('当时的感受：高兴'), 文)
    assert.ok(文.includes('星图验收通过'))
    // 只取最近 N 条
    assert.equal(读日记摘要(1).split('\n').length, 1)
  } finally {
    if (旧家 === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = 旧家
  }
})

ok('周回顾：把七天里改过的记忆捞成材料', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-week-'))
  const db = new MemoryDb(join(dir, 'memory.db'))
  assert.equal(读最近一周(db, Date.now()), '')
  db.insert({ level: 'fact', content: '今天把日备份改成只留三天', project: '全局', importance: 1, keywords: ['备份'] })
  db.insert({ level: 'lesson', content: '写文件别用 PowerShell 回写', project: '全局', importance: 2, keywords: ['编码'] })
  const 文 = 读最近一周(db, Date.now())
  assert.ok(文.includes('日备份'), 文)
  assert.ok(文.includes('lesson'), 文)
  // 只收窗口内的：把一个未来的 T 传进去，什么都没有
  assert.equal(读最近一周(db, Date.now() + 30 * 24 * 3600 * 1000), '')
})

ok('改名迁移：旧工作区库复制到新目录并登记信任', () => {
  const ws = mkdtempSync(join(tmpdir(), 'neko-legacy-'))
  const 旧名 = '.dsh-' + ['me', 'ow'].join('')
  mkdirSync(join(ws, 旧名), { recursive: true })
  const 旧库 = new MemoryDb(join(ws, 旧名, 'memory.db'))
  旧库.insert({ level: 'fact', content: '旧库里的记忆不能丢', project: '全局', importance: 1, keywords: ['旧库', '迁移'] })
  旧库.close()
  enableWorkspaceTrust(home)
  try {
    const db = getDb(ws)
    const rows = db.list('fact')
    assert.ok(rows.some((r) => r.content.includes('旧库里的记忆不能丢')), JSON.stringify(rows))
    assert.ok(existsSync(join(ws, '.neko-memory', 'memory.db')))
    assert.equal(isTrustedWorkspace(ws), true) // 迁移来的库不能反被信任门拦住
    closeAllDbs()
  } finally {
    disableWorkspaceTrust()
  }
})

ok('衰减年龄：最后被命中的时间比最后更新更近时，按命中算', () => {
  const now = 10_000_000_000_000
  const d = 86_400_000
  const 老 = { updated_at: now - 100 * d }
  assert.equal(衰减年龄(now, 老), 100 * d)
  const 被用过 = { updated_at: now - 100 * d, last_accessed_at: now - 1 * d }
  assert.equal(衰减年龄(now, 被用过), 1 * d) // 衰减慢：用得多减得慢
  const 更新过 = { updated_at: now - 2 * d, last_accessed_at: now - 50 * d }
  assert.equal(衰减年龄(now, 更新过), 2 * d) // 取更近者，更新过就按更新算
  assert.equal(衰减年龄(now, { updated_at: now - 3 * d, last_accessed_at: null }), 3 * d)
})

ok('遗忘权重：半衰期按重要度伸缩，到阈值才会归档', () => {
  const d = 86_400_000
  // imp1 半衰期 42 天：42 天正好掉一半
  assert.ok(Math.abs(遗忘权重(42 * d, 1) - 0.5) < 0.01)
  // 同一天数，重要的掉得慢
  assert.ok(遗忘权重(42 * d, 2) > 遗忘权重(42 * d, 1))
  // 一年没人动、又不重要 → 低于 0.3，够格归档
  assert.ok(遗忘权重(365 * d, 1) < 0.3)
  // 刚被想起过的（年龄小）不会被归档
  assert.ok(遗忘权重(7 * d, 1) > 0.3)
})

ok('主库叠加：空库不抢主库位置（tests 的临时工作区不该登记）', () => {
  const home = mkdtempSync(join(tmpdir(), 'neko-primary-'))
  assert.deepEqual(主库行('ws-empty', '.neko-memory', home), [])
  assert.equal(existsSync(join(home, 'primary.json')), false)
})

disableWorkspaceTrust()
ok('多帧会话日志：追加后增量解压，结果与整份重解一致', () => {
  const 目录 = mkdtempSync(join(tmpdir(), 'neko-zstd-'))
  const 文件 = join(目录, 'x.jsonl.zstd')
  const 造帧 = (s: string) => zstdCompressSync(Buffer.from(s, 'utf8'))
  const 甲 = '{"seq":1,"type":"user/message","data":{"content":"甲","source":{"kind":"user"}}}\n'
  const 乙 = '{"seq":2,"type":"assistant/message","data":{"message":{"content":"乙"}}}\n'
  const 丙 = '{"seq":3,"type":"user/message","data":{"content":"丙","source":{"kind":"user"}}}\n'
  writeFileSync(文件, Buffer.concat([造帧(甲), 造帧(乙)]))
  assert.equal(解会话日志(文件), 甲 + 乙)
  // 追加一帧：走增量路径（从上次完整帧的结尾继续解），结果必须和整份重解一样
  writeFileSync(文件, Buffer.concat([readFileSync(文件), 造帧(丙)]))
  assert.equal(解会话日志(文件), 甲 + 乙 + 丙)
})

ok('多帧会话日志：末尾半帧不该被跳过，补齐后结果与原意一致', () => {
  const 目录 = mkdtempSync(join(tmpdir(), 'neko-zstd-'))
  const 文件 = join(目录, 'y.jsonl.zstd')
  const 造帧 = (s: string) => zstdCompressSync(Buffer.from(s, 'utf8'))
  const 甲 = '{"seq":1,"type":"user/message","data":{"content":"甲","source":{"kind":"user"}}}\n'
  const 丙 = '{"seq":3,"type":"user/message","data":{"content":"丙","source":{"kind":"user"}}}\n'
  const 帧丙 = 造帧(丙)
  const 半 = Math.floor(帧丙.length / 2)
  // 先写完整帧甲，再写半个帧丙（模拟写入时正在追尾）
  writeFileSync(文件, Buffer.concat([造帧(甲), 帧丙.subarray(0, 半)]))
  assert.equal(解会话日志(文件), 甲)
  // 补齐剩下半帧：游标必须停在半帧帧头重试，否则这一帧会被永久跳过
  writeFileSync(文件, Buffer.concat([readFileSync(文件), 帧丙.subarray(半)]))
  assert.equal(解会话日志(文件), 甲 + 丙)
})

ok('多帧会话日志：中间坏帧不堵住后面的帧', () => {
  const 目录 = mkdtempSync(join(tmpdir(), 'neko-zstd-'))
  const 文件 = join(目录, 'z.jsonl.zstd')
  const 造帧 = (s: string) => zstdCompressSync(Buffer.from(s, 'utf8'))
  const 甲 = '{"seq":1,"type":"user/message","data":{"content":"甲","source":{"kind":"user"}}}\n'
  const 乙 = '{"seq":2,"type":"user/message","data":{"content":"乙","source":{"kind":"user"}}}\n'
  const 丁 = '{"seq":4,"type":"user/message","data":{"content":"丁","source":{"kind":"user"}}}\n'
  // 丙 的帧头是真的、内容是垃圾：模拟文件中间一个损坏帧
  const 坏 = Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.from('garbage')])
  writeFileSync(文件, Buffer.concat([造帧(甲), 造帧(乙), 坏, 造帧(丁)]))
  assert.equal(解会话日志(文件), 甲 + 乙 + 丁)
})

ok('心情抽取：只认正文末尾那个标记', () => {
  assert.equal(抽心情('今天被夸了 〔心情：有点飘〕'), '有点飘')
  assert.equal(抽心情('正文 〔心情：有点飘〕\n  '), '有点飘') // 尾部空白
  assert.equal(抽心情('心情写法是〔心情：xxx〕这样'), null) // 正文中间引用，不算
  assert.equal(抽心情('中间〔心情：假的〕后面还有字 〔心情：真的〕'), '真的')
  assert.equal(抽心情('没有心情的正文'), null)
  assert.equal(抽心情(''), null)
})

ok('心情同向：不误判否定与普通词', () => {
  const 此刻 = (mood: string, strength = 2) => ({ mood, strength } as { mood: never; strength: 2 })
  assert.equal(心情同向('开心', 此刻('happy')), true)
  assert.equal(心情同向('并不开心', 此刻('happy')), false) // 否定
  assert.equal(心情同向('不太开心', 此刻('happy')), false) // 跨字否定
  assert.equal(心情同向('不是很开心', 此刻('happy')), false)
  assert.equal(心情同向('心里不踏实', 此刻('calm')), false)
  assert.equal(心情同向('并非开心', 此刻('happy')), false)
  assert.equal(心情同向('不是真的开心', 此刻('happy')), false)
  assert.equal(心情同向('并未觉得开心', 此刻('happy')), false)
  assert.equal(心情同向('软件', 此刻('soft')), false) // 单字不再误命中
  assert.equal(心情同向('积累', 此刻('tired')), false)
  assert.equal(心情同向('松了口气', 此刻('calm')), true)
  assert.equal(心情同向(null, 此刻('happy')), false)
  assert.equal(心情同向('开心', null), false)
  assert.equal(心情同向('开心', 此刻('unknown-tag')), false)
})

ok('心情：来源文件可配，缺强度按 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neko-mood-'))
  const file = join(dir, 'state.json')
  writeFileSync(file, JSON.stringify({ mood: 'tired', strength: 3 }))
  setMoodStateFile(file)
  assert.deepEqual(当前情绪(), { mood: 'tired', strength: 3 }) // 别家插件按结构化写
  writeFileSync(file, JSON.stringify({ mood: 'sulk' }))
  assert.deepEqual(当前情绪(), { mood: 'sulk', strength: 2 }) // 只给方向
  writeFileSync(file, JSON.stringify({ 当前: 'happy', 分数: { happy: 35 } }))
  assert.deepEqual(当前情绪(), { mood: 'happy', strength: 3 }) // mood-core 的形状
  setMoodStateFile(join(dir, 'nope.json'))
  assert.equal(当前情绪(), null) // 读不到就当没有，不抛
  setMoodStateFile('')
})

ok('心情：方向×强度，程度不失真', () => {
  const 当前 = { mood: 'down' as const, strength: 2 as const }
  assert.equal(心情差('down:1', 当前), 1) // 有点不开心：同方向，差一级
  assert.equal(心情差('down:3', 当前), 1)
  assert.equal(心情差('down:2', 当前), 0) // 正贴
  assert.equal(心情差('happy:1', 当前), null) // 方向不同
  assert.equal(心情差('有点不开心', 当前), null) // 旧自由文本，词表认不出程度否定（迁移后才准）
  assert.equal(解析情绪值({ mood: 'down', strength: 1 })?.strength, 1)
  assert.equal(解析情绪值('down:3')?.strength, 3)
  assert.equal(解析情绪值('down')?.strength, 2) // 缺强度按 2
  assert.equal(解析情绪值('moody'), null) // 不在十方向里
  assert.equal(解析情绪值('down:1.9'), null) // 小数不收
  assert.equal(解析情绪值('down:1junk'), null) // 尾巴不收
  assert.equal(解析情绪值('down:9'), null) // 强度越界不收
  assert.equal(编码情绪({ mood: 'sulk', strength: 1 }), 'sulk:1')
  // 落库时的选择（工具级）：显式 emotion 优先，没给才回退正文末尾抽
  assert.equal(决定情绪({ mood: 'down', strength: 1 }, '正文〔心情：开心〕'), 'down:1') // 显式压过正文
  assert.equal(决定情绪('sulk:3', '正文'), 'sulk:3')
  assert.equal(决定情绪(null, '结尾一句〔心情：松了口气〕'), '松了口气')
  assert.equal(决定情绪(undefined, '没有心情的正文'), null)
})

ok('心情文字：注入与 read 显示的那一行', () => {
  assert.equal(情绪文字('focused:2'), '专注（比较）')
  assert.equal(情绪文字('down:1'), '低落（有点）')
  assert.equal(情绪文字('sulk:3'), '生闷气（特别）')
  assert.equal(情绪文字('松了口气'), '松了口气') // 旧自由文本原样
  const 长 = 情绪文字('一二三四五六七八九十一二三')
  assert.ok(长 !== null && 长.endsWith('…')) // 超过 12 字截断，别占满注入行
  assert.equal(长, '一二三四五六七八九十一二…')
  assert.equal(情绪文字(null), null)
  assert.equal(情绪文字(''), null)
})

console.log('记忆清晰度（2026-12-19）')
ok('只有经历型 topic 会淡，事实型不参与（返回 null）', () => {
  const now = Date.now()
  assert.equal(记忆清晰度({ level: 'fact', updated_at: now - 100 * 86_400_000 }, now), null)
  assert.equal(记忆清晰度({ level: 'rules', updated_at: now }, now), null)
  const c = 记忆清晰度({ level: 'topic', updated_at: now - 90 * 86_400_000 }, now)
  assert.ok(c !== null && Math.abs(c - 0.5) < 0.01, '基础半衰期 90 天')
})

ok('被想起越多次，掉得越慢；想起会刷新时刻', () => {
  const now = Date.now()
  const 久 = now - 60 * 86_400_000
  const 没想起 = 记忆清晰度({ level: 'topic', updated_at: 久, hit_count: 0 }, now)!
  const 想起4次 = 记忆清晰度({ level: 'topic', updated_at: 久, hit_count: 4 }, now)!
  assert.ok(想起4次 > 没想起, 'hit 多 -> 清晰度高')
  const 刚想起 = 记忆清晰度({ level: 'topic', updated_at: 久, last_accessed_at: now - 1000, hit_count: 5 }, now)!
  assert.ok(刚想起 > 0.99, '刚被想起 = 再巩固，清晰度回到接近 1')
  // 封顶 8 次，别让 hit 无限拉长
  const 很多 = 记忆清晰度({ level: 'topic', updated_at: 久, hit_count: 100 }, now)!
  const 封顶 = 记忆清晰度({ level: 'topic', updated_at: 久, hit_count: 8 }, now)!
  assert.equal(很多, 封顶)
})

ok('清晰度文字：三档', () => {
  const now = Date.now()
  assert.match(清晰度文字({ level: 'topic', updated_at: now }, now)!, /^清晰/)
  assert.match(清晰度文字({ level: 'topic', updated_at: now - 90 * 86_400_000 }, now)!, /有点模糊/)
  assert.match(清晰度文字({ level: 'topic', updated_at: now - 270 * 86_400_000 }, now)!, /只剩大概/)
  assert.equal(清晰度文字({ level: 'fact', updated_at: now }, now), null)
})

console.log('回忆重构候选（2026-12-18）')
ok('近 14 天的新条配到相似旧结论，无关旧条不进候选', () => {
  const ws = mkdtempSync(join(tmpdir(), 'mrec-'))
  const db = new MemoryDb(join(ws, 'memory.db'))
  const now = Date.now()
  const 旧 = db.insert({
    level: 'fact', content: '主人喜欢喝冰可乐，每天下午都要来一瓶冰可乐，可乐是最爱',
    keywords: ['冰可乐', '饮料'], project: '全局', importance: 2,
    created_at: now - 20 * 86_400_000, updated_at: now - 10 * 86_400_000,
  })
  const 新 = db.insert({
    level: 'fact', content: '主人现在不喝冰可乐了，改喝无糖茶，冰可乐已经戒掉了',
    keywords: ['冰可乐', '无糖茶'], project: '全局', importance: 2,
    created_at: now - 86_400_000, updated_at: now - 3600_000,
  })
  const 无关 = db.insert({
    level: 'fact', content: '鱼缸岛的鲸币兑换价是每一元饭票换十个鲸币',
    keywords: ['鲸币'], project: '全局', importance: 1,
    created_at: now - 3600_000, updated_at: now - 3600_000,
  })
  const out = 读重构候选(db, now)
  assert.ok(out.includes(旧.id) && out.includes(新.id), '旧新配成对')
  assert.ok(!out.includes(无关.id), '无关条不进来')
  assert.match(out, /反刍|旧 \[|↳ 新/)
})

ok('库里没有近 14 天改动 → 没有候选', () => {
  const ws = mkdtempSync(join(tmpdir(), 'mrec-'))
  const db = new MemoryDb(join(ws, 'memory.db'))
  db.insert({
    level: 'fact', content: '很久以前的一条旧记忆', keywords: ['旧'],
    created_at: Date.now() - 40 * 86_400_000, updated_at: Date.now() - 40 * 86_400_000,
  })
  assert.equal(读重构候选(db, Date.now()), '')
})

console.log(`\n通过 ${pass} 项`)
