/** neko-memory - inject/hit (split 2026-12). */

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Doc } from '../bm25.js'
import { keywordHitScore, search, tokenize, 太常见 } from '../bm25.js'
import { isGlobalProject, isGlobalScope, memoryDbPath, projectCovers, projectLabel, projectList, relativeTime, PROJECT_SUBCATEGORIES, type Level, type MemoryDb, type MemoryRow, type ProjectSubcategory } from '../db.js'
import { 主库行 } from '../store/primary.js'
import { fillTemplate, keyedValue } from '../prompt-loader.js'
import { 抽行, 找会话文件, 找最近的会话, 检索原文, 渲染原文, 解会话日志 } from '../recall.js'
import { 搜块 } from '../chunks.js'
import { 情绪文字 } from '../emotion.js'
// 检索链路上的门槛/权重全部集中在 tuning.ts，改数只改那一处（2026-11-23 收拢）。
import {
  日常门槛,
  问记忆门槛,
  兜底门槛 as 兜底门槛值,
  正文路加成,
  确认门槛_问记忆,
  确认门槛_日常,
  正文命中加分,
  正文命中加分上限,
  正文零命中扣分,
  注入摘要字数,
  注入总字数预算,
  原话块数,
  原话块字数,
  原话命中门槛,
} from '../tuning.js'
import { InjectOptions, DEFAULT_OPTS, MAX_REINJECT_WRITTEN, readSeenFile, markInjected, markPending, readWritten } from './state.js'
import { toDocs, buildInjectionBody, buildInjection, lbl, fmtProjectRow, buildProjectSection } from './build.js'

export function buildWrittenSection(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  dir: string,
  exclude: ReadonlySet<string>,
): { text: string; ids: string[] } | null {
  const ordered: string[] = [...readWritten(workspace, sessionId, dir)]
  for (const { id } of db.idsBySession(sessionId)) {
    if (!ordered.includes(id)) ordered.push(id)
  }
  const rows: MemoryRow[] = []
  for (const id of ordered) {
    if (exclude.has(id)) continue
    const found = db.findById(id)
    if (!found || found.row.status !== 'active') continue
    rows.push(found.row)
  }
  const kept = rows.slice(-MAX_REINJECT_WRITTEN)
  if (kept.length === 0) return null
  return {
    text: [
      lbl('inject.sectionFormat', { label: lbl('inject.writtenSection') }),
      lbl('inject.writtenIntro'),
      ...kept.map(fmtProjectRow),
    ].join('\n'),
    ids: kept.map((r) => r.id),
  }
}

/**
 * 构造压缩重注入块（v0.21.0 三块制，v0.23.0 增第三块）：
 * ① 长期记忆快照正文（与首轮 buildInjection 同款）；
 * ② 【会话已压缩】说明 + 本会话此前查阅过的项目全景（按当前库最新数据重新构造，
 *    空项目跳过；项目全景条目按现行原则不标记已见）；
 * ③ 【本会话写过的记忆】+ 本会话写工具落库过的条目原文（见 buildWrittenSection）。
 * 不拼尾注（PR #10 起）：正文作为独立 plugin snapshot 消息插在真实用户消息前，
 * 用户 prompt 保持原样。
 * 快照条目 id 与回放的 written id 重新记入 injected——压缩后内容重新进入上下文，
 * 去重语义随之恢复（合并更新过的他窗条目不再被关键词命中重复注入）。
 * @returns null = 无任何可注入内容（库无快照正文、项目全空且无写入条目）；调用方仍应
 *          清除 reinjectPending，避免每个用户消息轮空转重查。
 */
export function buildReinjection(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  projects: readonly string[],
  opts: Partial<InjectOptions> = {},
  dir = '.neko-memory',
): { text: string; injectedIds: string[] } | null {
  const o = { ...DEFAULT_OPTS, ...opts }
  const snapshot = buildInjectionBody(db, o)
  const projectTexts: string[] = []
  const projectIds = new Set<string>()
  for (const project of projects) {
    const built = buildProjectSection(db, workspace, project, dir)
    if (built !== null) {
      projectTexts.push(built.text)
      for (const id of built.ids) projectIds.add(id)
    }
  }
  // 第三块：本会话写过的记忆（排除快照与项目全景已展示的 id，防同块重复）。
  const written = buildWrittenSection(db, workspace, sessionId, dir, new Set([...(snapshot?.injectedIds ?? []), ...projectIds]))
  if (snapshot === null && projectTexts.length === 0 && written === null) return null
  const lines: string[] = []
  if (snapshot !== null) {
    lines.push(snapshot.body)
    lines.push('')
  }
  if (projectTexts.length > 0 || written !== null) {
    lines.push(lbl('inject.sectionFormat', { label: lbl('inject.reinjectSection') }))
    lines.push(lbl('inject.reinjectIntro'))
    lines.push('')
    if (projectTexts.length > 0) {
      lines.push(projectTexts.join('\n\n'))
      lines.push('')
    }
  }
  if (written !== null) {
    lines.push(written.text)
    lines.push('')
  }
  const text = lines.join('\n').trimEnd()
  const replayedIds = [...(snapshot?.injectedIds ?? []), ...(written?.ids ?? [])]
  if (replayedIds.length > 0) markInjected(workspace, sessionId, replayedIds, dir)
  return { text, injectedIds: replayedIds }
}

/** 上一次 hitQuery 的分段耗时（毫秒）。只给 perf.log 看，不参与任何逻辑。 */
export const hitPerf = { list: 0, pre: 0, docs: 0, score: 0, confirm: 0, total: 0 }

/** 关键词命中查询（首轮与每条消息链路共用）：active 的 fact/lesson/rules/topic，
 *  范围=全局 或 当前 project 锚定；排除本会话已见（injected+searched）；
 *  不检索本 session 建立的记忆（它们就在上下文里，AI 最清楚，无需命中）。
 *  命中打分基于条目关键词（keywords，+title）而非全文——全文匹配噪音大
 *  （常见 bigram 如"的时"每条消息都有，长条目一碰词就整条注入）。 */
export function hitQuery(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  userText: string,
  o: InjectOptions,
  dir: string,
): Array<{ id: string; level: string; content: string; updated_at: number | null; emotion?: string | null; score?: number }> {
  const t0 = Date.now()
  const seenState = readSeenFile(workspace, sessionId, dir)
  const currentProject = seenState.currentProject
  const hitRows = [
    ...db.list('fact', { status: 'active' }),
    ...db.list('lesson', { status: 'active' }),
    // rules 不进命中面：全局 rules（importance≥2）开头已全量注入，项目 rules 也在项目段里，
    // 它们含「记忆」「整理」这种大词，一命中就是纯噪声（2026-11-23 真机会话回归实测：
    // 30 条消息里 9 条都掺进了「记忆写作新规」那条）。
    ...db.list('topic', { status: 'active' }),
    // project 也进命中面：备份/检索这类「项目里怎么定的」都在 project 层，
    // 只查 fact/lesson/topic 会让「备份只存两三天」这种问句翻不到（2026-11-23 实测）。
    ...db.list('project', { status: 'active' }),
    // 主库叠加（2026-12-05 方案 2）：小镇/网校这些库里的碎事各写各的，
    // 但检索时也翻得到主库里的正经记忆；同 workspace 时这里是空数组。
    ...主库行(workspace, dir),
  ].filter((r) =>
    // ⚠ 2026-11-23 真机实测发现的坑：currentProject 要等这次会话里真调过
    // memory_project 才会被写上，所以开会话头几轮它一定是 null——原来这里要求
    // 「必须是全局记忆或当前项目」，等于把九成项目记忆全关在门外：问「备份只存
    // 两三天」能命中的那条明明是 neko-memory 项目的，却一条都进不来，反倒捞了
    // 一条全局的无关 lesson。现在：还没认项目就全放行，认了才按项目筛。
    (currentProject === null ||
      isGlobalScope(r.project) ||
      projectCovers(r.project, currentProject))
    && r.source_session !== sessionId // 本 session 建立的记忆在上下文里，不命中
    && !seenState.injected.includes(r.id) // 已注入先排除再截断（#67）：先 hitTopK 后过滤，
    // 遗忘的不进候选（照 dsh-agent-soul 的 forgotten 档）：一年没被碰过、又不重要的，
    // 平时聊天不会问起它；留着只是给全表扫描加宽——`归档过期` 只管 180 天的
    // importance≤1，这一道把「老但 importance=2」也挡在自动注入之外。
    && !(r.importance <= 2 && Date.now() - Math.max(r.updated_at ?? 0, r.last_accessed_at ?? 0) > 365 * 86400000),
  ) // top-K 被旧命中占满时本轮会颗粒无收，注入数恒低于上限
  if (hitRows.length === 0) {
    // 早退也要刷新打点，否则 perf.log 里显示的是上一轮的耗时（Codex 审查指出）。
    const t = Date.now()
    hitPerf.list = t - t0
    hitPerf.pre = hitPerf.docs = hitPerf.score = hitPerf.confirm = 0
    hitPerf.total = t - t0
    return []
  }
  const tList = Date.now()
  const query = userText.slice(0, 500)
  // 「嗯」「行」「这样，可以」这种没有实词的回复：他要接着的是我刚说的那件事，
  // 用我上一条回话当检索句（他原话：「这个的话应该得靠你记你当时说了什么来解决」）。
  const 有实词 = tokenize(query).some((t) => !太常见(t))
  const 检索句 = 有实词 ? query : (seenState.lastSay ?? '')
  const tPre = Date.now()
  // toDocs 只算一次，关键词面和正文面共用：原来两条 map 各调一次 toDocs，等于
  // 把同一批 ~1000 条候选的对象构造做了两遍（内容一样，只是 content 字段不同）。
  const base = toDocs(hitRows)
  const docs = base.map((d) => ({
    ...d,
    // 匹配面 = 条目关键词（LLM 提取或自动 bigram；无关键词的旧条目回退内容前 100 字）。
    content: d.keywords.length > 0 ? d.keywords.join(' ') : d.content.slice(0, 100),
  }))
  // 正文路（只在「明确在问记忆」时开）：关键词常漏掉只写在正文里的词
  // （「生日」「胃」），拿正文前 120 字再召一路，和关键词路取并集。
  // 平时不开——正文面太宽，一条长 rules 会变成什么都沾的磁铁（2026-11-22 实测）。
  const docsFull = base.map((d) => ({
    ...d,
    content: [d.keywords.join(' '), d.content.slice(0, 120)].filter((s) => s.length > 0).join(' '),
  }))
  const tDocs = Date.now()
  // 命中专用打分：交集×覆盖率×艾宾浩斯(updated_at)×importance×title 加成（艾宾浩斯开着）。
  // 上下文路：最近几轮用户消息当暗号叠 0.4 权重（不含本轮，本轮就是 query 本身）。
  // minScore：注入链路宁缺勿滥——0.8 以下的都是靠「已经/这样/记忆」这种常见词蹭上来的。
  // 走 lastSay 兜底时门槛提到 2：我上一句往往是长段汇报，面太宽，0.8 会捞进一堆
  // 挨边的（2026-11-22 真机：只回一个「行」，注入了「白丝怎么拒绝」「DNS 配置」两条）。
  // 兜底门槛：有实词时按「是不是在问我记得的事」分两档——
  // 说了「还记得/上次/之前/那天」这类话，说明他真要翻记忆，门槛放低（0.8）；
  // 只是正常聊天，门槛抬到 3.5 —— 2026-11-23 真机回归实测：聊日常时蹭上来的都是 2~3.3 分
  // （「已经/这样/记忆/插件」这类词凑出来的），真在问旧事时分数是 5 以上，3.5 正好把噪声关在门外。
  const 触发词 = ['还记得', '记得', '上次', '之前', '以前', '那次', '那天', '当时', '曾经', '想起来', '想起', '说过', '提过', '聊过', '记忆', '回顾']
  const 在问记忆 = 触发词.some((w) => query.includes(w))
  const 兜底门槛 = 有实词 ? (在问记忆 ? 问记忆门槛 : 日常门槛) : 兜底门槛值
  // 「当时那条」：走兜底时衰减按我说那句话的时刻算，而不是此刻——
  // 主人隔一阵只回个「嗯」，该翻出来的是那时候在聊的，不是刚写的。
  const 参考时刻 = 有实词 ? Date.now() : (seenState.lastSayAt ?? Date.now())
  const hits = keywordHitScore(检索句, docs, {
    k: o.hitTopK,
    context: seenState.recent.join(' '),
    minScore: 兜底门槛,
    now: 参考时刻,
    // 明确在问记忆时放宽筛选：漏检比误检糟。不这么做「记忆/插件/优化/生日」这类
    // 由常用字组成的内容词会被整体丢掉，query 变空、一条都翻不到（2026-11-22 实测）。
    relax: 在问记忆,
  })
  const tScore = Date.now()
  // 正文路并入（只在他明确翻记忆时）：关键词没覆盖、但正文里写着的词也能撞上。
  // 门槛比关键词路高一点（+0.6），免得太容易把正文里顺带提一句的条目拽过来。
  if (在问记忆) {
    const 正文hits = keywordHitScore(检索句, docsFull, {
      k: o.hitTopK,
      context: seenState.recent.join(' '),
      minScore: 兜底门槛 + 正文路加成,
      now: 参考时刻,
      relax: true,
    })
    for (const h of 正文hits) if (!hits.some((x) => x.id === h.id)) hits.push(h)
    hits.sort((a, b) => b.score - a.score)
    hits.length = Math.min(hits.length, o.hitTopK)
  }
  const byId = new Map(hitRows.map((r) => [r.id, r]))
  // ── 第二道门：确认（主人 2026-11-23 提的两层命中：先宽着捞，再严着筛）
  // 第一道门只看关键词——关键词命中只说明「这条谈过这个话题」，不代表「说的就是这件事」。
  // 这一道回到正文，但**不否决，只加减分**：记忆正文天生是转述（「只存两三天」会写成
  // 「日留 3 天」），拿逐字去卡等于逼它一字不改——2026-11-23 实测硬否决会把
  // 「备份只存两三天」「周备份是最后保护」这类真该翻出来的也一起砍掉（12/30 → 5/30）。
  const 确认词 = [...new Set(tokenize(检索句).filter((t) => !太常见(t)))]
  const 门槛 = 在问记忆 ? 确认门槛_问记忆 : 确认门槛_日常
  const scored = hits
    .map((h) => {
      const row = byId.get(h.id)
      const 正文词 = new Set(tokenize(row?.content ?? ''))
      const 关键词词 = new Set(tokenize((row?.keywords ?? []).join(' ')))
      const 正文命中 = 确认词.filter((t) => 正文词.has(t)).length
      const 关键命中 = 确认词.filter((t) => 关键词词.has(t)).length
      // 加了括号：正文对上越多越硬；只在关键词里对上、正文一字没有的，扣掉一档
      const 确认分 = h.score + Math.min(正文命中加分上限, 正文命中加分 * 正文命中) - (正文命中 === 0 ? 正文零命中扣分 : 0)
      return { ...h, score: 确认分, _正文命中: 正文命中, _关键命中: 关键命中 }
    })
    .filter((h) => h.score >= 门槛)
    .sort((a, b) => b.score - a.score)
  // 展示/注入用原文 content（docs 的 content 只是 keywords 匹配面，不能当正文）。
  // 已注入的进入本函数前就排掉了（#67），这里不再二次过滤。
  const out = scored
    .map((h) => {
      const row = byId.get(h.id)
      return {
        id: h.id,
        level: h.level,
        content: row?.content ?? h.content,
        project: row?.project ?? null,
        updated_at: row?.updated_at ?? null,
        emotion: row?.emotion ?? null,
        score: h.score,
      }
    })
  // 注入命中不再直接算「被想起」（2026-12-05 主人指出）：每轮 top-K 都 bump 的话，
  // 一条老被关键词撞上、却从没用上的琐碎记忆会永远续命、永不归档。
  // 现在只记账（markPending），等这一轮我的话真撞上它的标题/关键词再 bumpHit（见 index.ts）。
  const tEnd = Date.now()
  hitPerf.list = tList - t0
  hitPerf.pre = tPre - tList
  hitPerf.docs = tDocs - tPre
  hitPerf.score = tScore - tDocs
  hitPerf.confirm = tEnd - tScore
  hitPerf.total = tEnd - t0
  return out
}

// ── 原话补路（2026-11-24 起）────────────────────────────────────────────────
// 为什么要有：记忆是「压过的摘要」，关系与不可推导的细节常被压掉（BV1Nyx764E5W：
// 「加工是路标，原文才是路本身」）。所以命中之后，再从本场会话原文里捞一句原话附上，
// 字数单独封顶（原话块字数），不跟记忆摘要抢那 900 字预算。
// 只捞「本场会话」——跨会话要 chunks 表，还没做（见 project todo）。
export let 原话缓存: { 键: string; 长度: number; 行们: { seq: number; 谁: string; 文: string }[] } | null = null

export function 取本场原话(userText: string): { seq: number; 谁: string; 文: string }[] | null {
  const 文件 = 找最近的会话()
  if (!文件) return null
  try {
    // 解会话日志 已经是增量的（只解新增的帧）；这里把「抽行」也做成增量，
    // 否则每轮都要对三十几 MB 文本 split + JSON.parse 一遍（本机实测 270ms 量级）。
    const 全 = 解会话日志(文件)
    if (!原话缓存 || 原话缓存.键 !== 文件 || 原话缓存.长度 > 全.length) {
      原话缓存 = { 键: 文件, 长度: 全.length, 行们: 抽行(全) }
    } else if (原话缓存.长度 < 全.length) {
      const 新 = 全.slice(原话缓存.长度)
      const 切 = 新.indexOf('\n')
      // 新增这一段可能从半行开始（上一轮末尾那行还没写完），丢掉第一段残行。
      const 行们 = 切 >= 0 ? 抽行(新.slice(切 + 1)) : []
      原话缓存 = { 键: 文件, 长度: 全.length, 行们: [...原话缓存.行们, ...行们] }
    }
    const 行们 = 原话缓存.行们
    const 末 = [...行们].reverse().find((r) => r.谁 === '主人')
    const 头 = userText.replace(/\s+/g, ' ').trim().slice(0, 12)
    if (!末 || !头 || !末.文.includes(头)) return null
    return 行们
  } catch {
    return null
  }
}

/** 捞本场原话片段（命中行 ±1 句，最多 原话块数 段）。没有就返回空串。 */
export function 补本场原话(userText: string): string {
  const 行们 = 取本场原话(userText)
  if (!行们 || 行们.length < 3) return ''
  const 命中 = 检索原文(行们, userText, 原话块数 + 2).filter((h) => h.分 >= 原话命中门槛)
  // 只取「不是眼前这句」的旧话：当前这句自己不需要再回显一遍。
  const 旧 = 命中.filter((h) => h.原下标 < 行们.length - 1)
  if (!旧.length) return ''
  const 段 = 渲染原文(行们, 旧.slice(0, 原话块数), 原话块字数)
  if (!段) return ''
  return `\n〔本场原话〕${段}`
}

/** 捞跨会话的旧原话块（chunks 表）。命中就给一段，带日期。 */
export function 补旧原话(db: MemoryDb, userText: string, sessionId: string, now = Date.now()): string {
  if (!userText || userText.length < 4) return ''
  let 命中: Array<{ text: string; at: number; 分: number }>
  try {
    命中 = 搜块(db, userText, { k: 1, 最少命中: 原话命中门槛, 排除会话: sessionId, now })
  } catch {
    return ''
  }
  const 头 = 命中[0]
  if (!头 || !头.text) return ''
  // at 可能缺、也可能是旧数据里的 seq（< 2020 年）——两种情况都不打日期，
  // 免得显示成 1970-01-01，也免得 toISOString 抛错把整条注入链带崩。
  const 天 = Number.isFinite(头.at) && 头.at > 1.6e12 ? new Date(头.at).toISOString().slice(0, 10) : ''
  const 文 = 头.text.length > 原话块字数 ? `${头.text.slice(0, 原话块字数)}…` : 头.text
  return 天 ? `\n〔旧会话原话 ${天}〕${文}` : `\n〔旧会话原话〕${文}`
}

/**
 * 每条用户消息的关键词命中注入（独立于首轮注入的链路）：
 * 检索 active 的 fact/lesson/rules/topic（全局+当前锚定项目），top-K 命中注入，
 * 命中 id 记入本会话已见（之后不再命中；压缩释放 seen 后恢复）。
 * 格式：顶格「可能相关的记忆，仅供参考：」→ 条目（- [id] 换行接内容、
 * 条目间空行）。返回文本作为独立 plugin snapshot 消息的正文。
 * @returns 命中注入块；无命中返回 null。
 */
export function buildHitInjection(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  userText: string,
  opts: Partial<InjectOptions> = {},
  dir = '.neko-memory',
): { text: string; injectedIds: string[] } | null {
  const o = { ...DEFAULT_OPTS, ...opts }
  const fresh = hitQuery(db, workspace, sessionId, userText, o, dir)
  if (fresh.length === 0) return null
  // 注入的是「路标」不是原文（2026-11-24 定）：每条只给开头 注入摘要字数 字，
  // 后面挂一句「要细节用 memory_read」。以前注入全文，每命中轮 500~800 token；
  // 砍成摘要 + 总字数预算后约 250~400，需要细节我自己去读。
  const lines = [keyedValue('labels', 'inject.hitHeader')]
  const 用上: typeof fresh = []
  let 已用 = 0
  for (const h of fresh) {
    const 摘要 = h.content.length > 注入摘要字数
      ? `${h.content.slice(0, 注入摘要字数)}…（细节用 memory_read ${h.id.slice(0, 12)}）`
      : h.content
    // 总预算：按分数从高到低填，填满就停。第一条无论多长都要进，否则会「一条都不注」。
    if (用上.length > 0 && 已用 + 摘要.length > 注入总字数预算) break
    已用 += 摘要.length
    用上.push(h)
    // 原文视图：归属 + 完整 id + 绝对/相对时间戳（记忆时间戳=updated_at 最后更新时间；无时间戳不显示），第二行摘要。
    const proj = projectLabel(h.project)
    const time = h.updated_at
      ? ` ${new Date(h.updated_at).toISOString().slice(0, 16).replace('T', ' ')} [${relativeTime(h.updated_at)}]`
      : ''
    // 当时心情（2026-12-12 主人：注入里也要带上）：只做展示，不参与命中与打分。
    const 情 = 情绪文字(h.emotion ?? null)
    lines.push(`[${proj} : ${h.level}] [${h.id}]${time}${情 ? ` 〔当时：${情}〕` : ''}`)
    lines.push(摘要)
    lines.push('')
  }
  const text = lines.join('\n').trimEnd()
  const 原话 = 补本场原话(userText)
  const 旧原话 = 补旧原话(db, userText, sessionId)
  const 正文 = [text, 原话, 旧原话].filter(Boolean).join('\n')
  const ids = 用上.map((h) => h.id)
  markInjected(workspace, sessionId, ids, dir)
  // 反馈回路（2026-11-24）：记「这次注入了它」，并留下待核对清单——等我的回复落盘后，
  // 用回复里的实词去撞这些条目的标题/关键词，撞上就记一次「被用过」。
  const 现在 = Date.now()
  try {
    for (const h of 用上) db.logInjected(h.level as Level, h.id, 现在)
    markPending(workspace, sessionId, 用上.map((h) => ({ id: h.id, level: h.level })), dir)
  } catch {
    // 计数失败不影响注入本身
  }
  return { text: 正文, injectedIds: ids }
}

/** 只为评测/调试：拿本轮命中的 id、分数与内容，不动「已注入」账本。 */
export function debugHits(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  userText: string,
  opts: Partial<InjectOptions> = {},
  dir = '.neko-memory',
): Array<{ id: string; level: string; content: string; score?: number }> {
  return hitQuery(db, workspace, sessionId, userText, { ...DEFAULT_OPTS, ...opts }, dir)
}

// 导出 tokenize 供索引/测试复用
export { tokenize }

