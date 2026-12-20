// neko-memory 记忆召回回归台（2026-12-20 起，参考 dsh-nebula-mind 的 python/bench.py）
//
// 为什么要有：改检索/衰减参数时，单看某一句话「好像更准了」很容易自我说服。
// 固定一批题 + 一条固定判据（金句出现在 recall 前 5 条之一就算命中），
// 改完跑一遍就知道是真变好还是嘴硬——跟的是「我的库」，不是别人的。
//
// 用法（在仓库根目录）：
//   node bench.mjs                 # 跑练习题，打印 hit@5 与 MRR
//   node bench.mjs --show          # 逐题显示名次与前 3 条
//   node bench.mjs --holdout       # 跑留出题（平时别拿它调参，验收才看）
//   node bench.mjs --db <path>     # 指定库；默认是对话工作区的 memory.db
//
// 判据：题 → search(query, docs, k=5) → 命中条 content 里包含「金句」。
// 题与金句都是照当前真实记忆库写的；库里哪天把金句改了/删了，这题会掉，记得顺手改题。
// ⚠️ 首版建台时练习题与留出题都试跑过一遍（只改过金句错字，没调检索参数）；
//    以后调参数只准看练习题，留出题只在验收时跑。

import { existsSync } from 'node:fs'
import { search, MemoryDb } from './lib/index.js'

const DEFAULT_DB = 'D:/deepseekHARDNESS/对话/.neko-memory/memory.db'

// 固定「现在」：search 里的 recencyWeight 跟 now 有关，固定住才能前后可比。
const NOW = Date.UTC(2026, 11, 20, 7, 0, 0) // 2026-12-20 15:00 北京
const TOPK = 5
const LEVELS = ['fact', 'lesson', 'rules', 'topic'] // 按命中注入链路的四级（不含 soul/user/project）

// (查询, 金句, 备注)
const PRACTICE = [
  ['十种心情节点是哪十个', '成就感', 'mood-core 十节点'],
  ['五条慢变底色的名字', '余裕', 'mood-core 底色'],
  ['neko-memory 1.3.0 加了什么', '记忆清晰度', '版本'],
  ['记忆清晰度基础半衰期多久', '90 天', '记忆清晰度'],
  ['回忆重构候选看最近多少天的新条', '近 14 天', '回忆重构'],
  ['为什么 1.2.6 改成了 1.3.0', 'VERSIONING.md', '版本号规则'],
  ['什么时候才上向量 RAG', '3000', '检索决策'],
  ['主人的 QQ 号', '3639511324', '主人'],
  ['猪油炒饭里有什么', '煎蛋+腊肠', '吃的'],
  ['星邮 botId', '11435', '星邮'],
  ['B-0703 租给谁', '小汐·茶', '鱼缸小镇'],
  ['MIMI 和原神联动的歌', 'BV1WgmUz2EgT', '术曲'],
  ['洛天依《忙》谁写的', '蓝色粉刺', '术曲'],
  ['1.3.0 发布包多大', '551,688', '发版'],
]

const HOLDOUT = [
  ['主人嫌我发呆后我去了哪', '折角书咖', '主动时间'],
  ['白毛衣立绘谁画的', '豆包', '我的新衣服'],
  ['主人胃不好吃油要提醒什么', '别吃太多油', '主人健康'],
  ['星图空白的真因是什么', 'WAL', '星图'],
  ['记忆改动史旧正文存在哪张表', 'memory_edits', '改动史'],
  ['小鱼新衣服是什么样的', '白色毛衣', '我的新衣服'],
  ['mood-core 十节点是哪天换的', '2026-12-18', 'mood-core'],
  ['记忆清晰度被想起一次半衰期乘多少', '1.375', '记忆清晰度'],
]

const args = process.argv.slice(2)
const show = args.includes('--show')
const holdout = args.includes('--holdout')
const dbIdx = args.indexOf('--db')
const dbPath = dbIdx >= 0 && args[dbIdx + 1] ? args[dbIdx + 1] : (process.env.NEKO_BENCH_DB || DEFAULT_DB)
if (!existsSync(dbPath)) {
  console.error(`找不到记忆库：${dbPath}（用 --db 指定）`)
  process.exit(2)
}

const db = new MemoryDb(dbPath)
const docs = []
for (const lv of LEVELS) {
  for (const r of db.list(lv, { status: 'active' })) {
    docs.push({
      id: r.id, level: r.level, title: r.title ?? null, content: r.content,
      keywords: r.keywords ?? [], importance: r.importance ?? 1,
      created_at: r.created_at, updated_at: r.updated_at, last_accessed_at: r.last_accessed_at ?? null,
    })
  }
}

const qs = holdout ? HOLDOUT : PRACTICE
console.log(`== ${holdout ? '留出题' : '练习题'}（${qs.length} 道）· 库 ${dbPath} · active doc ${docs.length} 条 ==`)
let hit = 0
let rr = 0
for (const [q, gold, note] of qs) {
  const rows = search(q, docs, { k: TOPK, now: NOW })
  let rank = 0
  rows.forEach((r, i) => { if (!rank && String(r.content).includes(gold)) rank = i + 1 })
  if (rank) { hit += 1; rr += 1 / rank }
  if (show) {
    const top = rows.slice(0, 3).map((r) => `${r.id.slice(0, 8)}:${String(r.content).replace(/\s+/g, ' ').slice(0, 26)}`).join(' / ')
    console.log(`${rank ? '✓' : '✗'} #${rank || '-'} | ${q} → ${gold}（${note}） | ${top}`)
  } else if (!rank) {
    console.log(`✗ ${q} → 金句「${gold}」没进前 ${TOPK}`)
  }
}
console.log(`hit@${TOPK} = ${hit}/${qs.length}（${((hit / qs.length) * 100).toFixed(1)}%）  MRR = ${(rr / qs.length).toFixed(3)}`)
