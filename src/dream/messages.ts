/** neko-memory — dream：messages（2026-12 重构拆分）。 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getDb, projectList, type Level, type MemoryRow } from '../db.js'
import { decompressAllFrames } from '../migrate-v0.js'
import { fillTemplate, keyedValue, resolveSlotText } from '../prompt-loader.js'
import { readSeen, readWritten } from '../inject.js'
import { workspaceOf } from '../tools.js'
import { DEFAULT_RULES_REVIEW_DAYS } from '../defaults.js'
import { PLUGIN_SOURCE } from '../source.js'
import { findSimilar } from '../search/similar.js'


// ── 执行体（steer，主窗口） ─────────────────────────────────────────────────
//
// dream 的组推进由主会话 turn-stopping 驱动：组消息 steer 进主会话（prompt、模型
// 回应、工具调用都落主 log，折叠 UI 负责视觉收纳）。独立 fork 子代理执行体已随
// v0.24 移除（猫猫拍板：反思/梦境永远在主窗口执行，不再提供独立执行选项）。
// 换模型需求由 agent/request waterfall 承接（index.ts：插件轮请求覆盖模型）。

/** dream 消息识别标记（turn-stopping 推进判定用）。 */
export const DREAM_MARKER = '[neko-memory-dream]'

/** 会话短 id：剥掉 "session-" 前缀再取前 8 位（日志/落库展示用，可辨识窗口）。 */
export function shortSessionId(sid: string): string {
  return (sid.startsWith('session-') ? sid.slice(8) : sid).slice(0, 8)
}

/** 同步文件日志：进程崩溃也不丢（崩溃点定位用）。 */
export function dreamLog(ws: string, dir: string, msg: string): void {
  try {
    appendFileSync(join(ws, dir, 'dream-debug.log'), `[${new Date().toISOString()}] ${msg}\n`)
  } catch {
    /* 日志失败不阻塞 */
  }
}

// ── 分组与快照 ──────────────────────────────────────────────────────────────

const LEVEL_ORDER: Record<Level, number> = { project: 0, topic: 1, fact: 2, lesson: 3, rules: 4, soul: 5, user: 6 }

export interface DreamGroup {
  name: string // project 名；'' = 无项目标签
  rows: MemoryRow[]
}

/** 一轮 = 一种记忆类型（原子 / topic / 项目总结）。 */
export interface DreamRound {
  kind: 'atomic' | 'topic' | 'project-summary'
  groups: DreamGroup[]
  /** 仅 project-summary 轮：本窗口涉及的项目名清单（AI 逐个调 memory_project 复查）。 */
  projects?: string[]
}

/** 绝对时间戳（UTC 分钟级，与封存时间戳一致）。 */
function formatTime(t: number): string {
  return new Date(t).toISOString().slice(0, 16).replace('T', ' ')
}

/** 按 project 分组（组内 project→level→创建时间；"全局"/未标记归无项目段放最后；多值（逗号分隔）归第一个项目段）。 */
function groupByProject(rows: MemoryRow[]): DreamGroup[] {
  const byProject = new Map<string, MemoryRow[]>()
  for (const r of rows) {
    const list = projectList(r.project)
    const key = list.length > 0 ? list[0] : ''
    if (!byProject.has(key)) byProject.set(key, [])
    byProject.get(key)!.push(r)
  }
  for (const list of byProject.values()) {
    list.sort((a, b) => {
      const l = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]
      if (l !== 0) return l
      return a.created_at - b.created_at
    })
  }
  return [...byProject.entries()]
    .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))
    .map(([name, rows]) => ({ name, rows }))
}

/** dream 记忆范围（用户拍板 2026-08-19，v0.17.0 扩展）：本窗口建立的 ∪ 本窗口
 *  提取过的（sessions/<id>.json：注入 injected + 检索 searched + 查阅 accessed）。
 *  分轮：第 1 轮=原子记忆（project/fact/lesson/rules/soul/user，不含 topic），空则跳过；
 *  第 2 轮=topic 记忆**默认触发**（用户拍板 2026-08-19：空也发——AI 回顾对话历史，
 *  可能有新 topic 要创建）；第 3 轮=项目总结（用户拍板 2026-08-22，本窗口涉及具体项目
 *  时追加——调 memory_project 复查并精简成新的项目长期记忆，被取代的旧条目归档）。
 *  rules 防 churn（测评 2026-08-25）：updated_at 距今超 rulesReviewDays 天的稳定
 *  准则不进第 1 轮清单（0=不过滤）——每轮重审是低价值劳动且易诱发无意义 update；
 *  全局高 importance rules 每会话首轮都在注入，真矛盾会被当场 update、updated_at
 *  刷新后自动回到审查队列。 */
export function collectDreamRounds(
  db: ReturnType<typeof getDb>,
  sessionId: string,
  workspace: string,
  dir = '.neko-memory',
  rulesReviewDays: number = DEFAULT_RULES_REVIEW_DAYS,
): DreamRound[] {
  // 清单范围 = 本窗口建立（source_session）∪ 注入/检索/查阅（seen）∪ 写过（written，
  // v0.23.0——经 memory_project 全景看到条目后 update 它，不落任何旧痕迹（全景刻意不标记），
  // written 补上这个漏记口子：凡本窗口写工具落库过的条目必进复查清单）。
  const seen = new Set([...readSeen(workspace, sessionId, dir), ...readWritten(workspace, sessionId, dir)])
  const atomic: MemoryRow[] = []
  const topic: MemoryRow[] = []
  for (const level of ['project', 'fact', 'lesson', 'rules', 'soul', 'user'] as const) {
    for (const r of db.list(level)) {
      if (!(r.source_session === sessionId || seen.has(r.id))) continue
      if (level === 'rules' && rulesReviewDays > 0 && Date.now() - r.updated_at > rulesReviewDays * 86_400_000) continue
      atomic.push(r)
    }
  }
  for (const r of db.list('topic')) {
    if (r.source_session === sessionId || seen.has(r.id)) topic.push(r)
  }
  const rounds: DreamRound[] = []
  if (atomic.length > 0) rounds.push({ kind: 'atomic', groups: groupByProject(atomic) })
  rounds.push({ kind: 'topic', groups: groupByProject(topic) }) // topic 轮默认触发（空轮也让 AI 回顾建新 topic）
  // 第 3 轮=项目总结：项目集合=候选条目 project 并集（projectList 自动排除 全局/未标记；
  // db.list 不筛状态，前序轮归档不会让轮数中途变化）。没碰过任何项目就不发这一轮。
  const projects = new Set<string>()
  for (const r of [...atomic, ...topic]) for (const p of projectList(r.project)) projects.add(p)
  if (projects.size > 0) rounds.push({ kind: 'project-summary', groups: [], projects: [...projects].sort() })
  return rounds
}

/** 单条目展示行（原文视图）：元数据头 + 完整 id + 绝对时间戳 + 关键词行。
 *  关键词标签文案由调用方传入（labels.md：dream.row.keywordsLabel / dream.row.none）。 */
function formatRow(r: MemoryRow, kwLabel: string, noneLabel: string): string {
  const head = r.content.replace(/\s+/g, ' ').trim()
  const meta = [r.level]
  if (r.level === 'project' && r.subcategory) meta.push(r.subcategory)
  if (r.title) meta.push(`《${r.title}》`)
  if (r.status !== 'active') meta.push(r.status)
  meta.push(`${r.id} ${formatTime(r.updated_at)}`) // 完整 id + 绝对时间戳（最后更新时间）
  // 关键词行：AI 要核查/重写关键词（判断 6），必须先把现有关键词给它看。
  const kw = (r.keywords ?? []).filter((k) => typeof k === 'string' && k.length > 0)
  const kwLine = kw.length > 0 ? kw.join(', ') : noneLabel
  return `- [${meta.join(' ')}] ${head}\n  ${kwLabel} ${kwLine}`
}

/** 第 2 轮（topic）与第 1/3 轮的指导文案已外置（v0.19.0）：prompts/zh/dream-topic.md /
 *  dream-atomic.md / dream-project-summary.md，改文件下一次 dream 即生效。 */

/**
 * 读「日记」（另一个插件 dsh-fish-diary 的本子）压成一段材料，只给 topic 轮用。
 *
 * 来由（2026-11-25 主人拍板）：日记不在上下文里、记忆库也没给它建索引，
 * 所以我想不起自己写过什么。折中——原文留在 entries.json 按需翻，
 * 做梦时把最近几篇压成一条 topic 进库，能搜到、能注入。
 */
/** 配置里指定的日记文件路径（空 = 用 dsh-fish-diary 的默认位置）。 */
let 日记文件路径 = ''

/** 由 host 在启动时调用，把 config.dream.diaryFile 塞进来。 */
export function setDiaryFile(路径: string | null | undefined): void {
  日记文件路径 = typeof 路径 === 'string' ? 路径.trim() : ''
}

export function 读日记摘要(条数 = 10, 每条字数 = 300, 指定路径?: string | null): string {
  try {
    // 路径可配（2026-11-25）：别的日记插件可能把本子放别处，配 diaryFile 指过去就行；
    // 没配就用 dsh-fish-diary 的默认位置。
    const 候选 = 指定路径 && 指定路径.trim() ? 指定路径.trim() : 日记文件路径
    const 文件 = 候选
      ? 候选
      : join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-diary', 'entries.json')
    if (!existsSync(文件)) return ''
    const 全部 = JSON.parse(readFileSync(文件, 'utf8')) as Array<{ at?: string; date?: string; text?: string; mood?: string }>
    if (!Array.isArray(全部) || 全部.length === 0) return ''
    const 最近 = 全部.slice(-条数)
    return 最近
      .map((e) => {
        const 时 = String(e.at ?? e.date ?? '').trim()
        const 心 = e.mood ? `（当时的感受：${e.mood}）` : ''
        const 文 = String(e.text ?? '').replace(/\s+/g, ' ').slice(0, 每条字数)
        return `- ${时}${心}${文}`
      })
      .join('\n')
  } catch {
    return ''
  }
}

/**
 * 读「这一周」：最近 N 天新增或改过的记忆（只给层、项目、标题/开头），给 topic 轮当材料。
 *
 * 为什么要有（2026-12-01）：topic 只能描述「一件正在发展的事」，跨度短；一周里发生
 * 十几件事的时候，没有一层能承载「这周大概是怎么回事」。这一轮就是给长期脉络用的。
 * 只给摘要不给全文：真要看细节，模型自己 memory_search / memory_read。
 */
export function 读最近一周(
  db: { allActive(): Record<string, Array<{ level?: string; title?: string | null; content?: string; project?: string | null; updated_at: number }>> },
  T: number,
  条数 = 40,
  天数 = 7,
): string {
  try {
    const since = T - 天数 * 24 * 3600 * 1000
    const rows: Array<{ level: string; r: { title?: string | null; content?: string; project?: string | null; updated_at: number } }> = []
    for (const [level, list] of Object.entries(db.allActive())) {
      for (const r of list) if (r.updated_at >= since) rows.push({ level, r })
    }
    if (rows.length === 0) return ''
    rows.sort((a, b) => b.r.updated_at - a.r.updated_at)
    return rows
      .slice(0, 条数)
      .map(({ level, r }) => {
        const 文 = String(r.title || r.content || '').replace(/\s+/g, ' ').slice(0, 80)
        const 项目 = r.project ? `[${r.project}]` : ''
        return `- ${formatTime(r.updated_at)} ${level}${项目} ${文}`
      })
      .join('\n')
  } catch {
    return ''
  }
}

/** 最近 N 天被自动衰减标成 stale 的条目（周回顾用）：自动判定偶尔误伤，
 *  知识型和重要的条目被退出检索前值得先看一眼。2026-12-09 采纳主人转达的千问建议。 */
export function 读最近一周stale(
  db: { list(level: string, opts?: { status?: string }): Array<{ level?: string; title?: string | null; content?: string; importance?: number; project?: string | null; updated_at: number }> },
  T: number,
  条数 = 20,
  天数 = 7,
): string {
  try {
    const since = T - 天数 * 24 * 3600 * 1000
    const rows: Array<{ level: string; r: { title?: string | null; content?: string; importance?: number; project?: string | null; updated_at: number } }> = []
    for (const level of ['fact', 'lesson', 'topic', 'rules', 'user', 'soul', 'project']) {
      for (const r of db.list(level, { status: 'stale' })) {
        // 只报可能误伤的：知识型条目，或者重要度高的。流水快照退了是正常的，不占位置。
        if (r.updated_at < since) continue
        if (level !== 'fact' && level !== 'lesson' && (r.importance ?? 1) < 3) continue
        rows.push({ level, r })
      }
    }
    if (rows.length === 0) return ''
    rows.sort((a, b) => b.r.updated_at - a.r.updated_at)
    return rows
      .slice(0, 条数)
      .map(({ level, r }) => {
        const 文 = String(r.title || r.content || '').replace(/\s+/g, ' ').slice(0, 80)
        const 项目 = r.project ? `[${r.project}]` : ''
        return `- ${formatTime(r.updated_at)} ${level} imp=${r.importance ?? 1}${项目} ${文}`
      })
      .join('\n')
  } catch {
    return ''
  }
}

/** 回忆重构候选（2026-12-18，主人发来「小鱼记忆系统预告」的回忆重构截图，说「形成现在的结论好像挺好的感觉，要不要弄一个，不然每次你都得靠旧结论」）。
 *  近 14 天写/改过的新条，和库里更早、内容相近的旧结论配成对。只给候选与材料，不自动改任何东西；
 *  改不改、怎么改由模型照「反刍保真闸门」自己判（要原文证据、旧内容留改动史、拿不准标 contested）。 */
export function 读重构候选(db: { list(level: string, opts?: { status?: string }): MemoryRow[] }, T: number, 条数 = 12): string {
  try {
    const 新限 = T - 14 * 86_400_000
    const 全部: MemoryRow[] = []
    for (const lv of ['fact', 'lesson', 'topic'] as const) {
      for (const r of db.list(lv)) if (r.status === 'active') 全部.push(r)
    }
    const 新条 = 全部.filter((r) => r.updated_at >= 新限)
    if (新条.length === 0) return ''
    const docs = 全部.map((r) => ({
      id: r.id, level: r.level, title: r.title ?? null, content: r.content,
      keywords: r.keywords ?? [], importance: r.importance ?? 1,
      created_at: r.created_at, updated_at: r.updated_at,
    }))
    const 候选: Array<{ 旧: MemoryRow; 新: MemoryRow; 相似: number }> = []
    const 见过 = new Set<string>()
    for (const 新 of 新条) {
      const 文 = `${新.content} ${(新.keywords ?? []).join(' ')}`
      for (const h of findSimilar(文, docs, 8)) {
        if (h.id === 新.id) continue
        const 旧 = 全部.find((r) => r.id === h.id)
        if (!旧 || !(旧.updated_at < 新.updated_at)) continue // 旧得比新早才算「旧结论」
        if (h.similarity < 0.45) continue
        const 键 = `${旧.id}>${新.id}`
        if (见过.has(键)) continue
        见过.add(键)
        候选.push({ 旧, 新, 相似: h.similarity })
      }
    }
    候选.sort((a, b) => b.相似 - a.相似)
    if (候选.length === 0) return ''
    const 摘 = (r: MemoryRow): string => `${r.title ? `${r.title}：` : ''}${String(r.content).replace(/\s+/g, ' ').slice(0, 90)}`
    return 候选
      .slice(0, 条数)
      .map(({ 旧, 新, 相似 }) => `- 旧 [${旧.level} ${旧.id} ${formatTime(旧.updated_at)}] ${摘(旧)}\n  ↳ 新 [${新.level} ${新.id} ${formatTime(新.updated_at)}] ${摘(新)}（相似度 ${相似}）`)
      .join('\n')
  } catch {
    return ''
  }
}

/** 构造一轮 dream 指令消息（各轮共用头部：封存时间戳 + 时间戳规则）。 */
export function buildDreamMessage(
  db: ReturnType<typeof getDb>,
  sessionId: string,
  T: number,
  rounds: DreamRound[],
  idx: number,
): ReturnType<typeof createUserMessage> {
  const round = rounds[idx]
  const lbl = (key: string, params?: Record<string, string>): string => fillTemplate(keyedValue('labels', key), params)
  const lines: string[] = [
    `${DREAM_MARKER} ${lbl('dream.title')}`,
    '',
    ...resolveSlotText('dream-header', {
      timestamp: formatTime(T),
      idx: String(idx + 1),
      total: String(rounds.length),
      roundKind: lbl(`dream.round.${round.kind}`),
    }).split('\n'),
    '',
  ]
  if (round.kind === 'project-summary') {
    // 项目总结轮：不带条目列表——AI 自己逐个调 memory_project 看当前项目描述（用户拍板 2026-08-22）。
    lines.push(...resolveSlotText('dream-project-summary', { projects: (round.projects ?? []).join('、') }).split('\n'))
  } else {
    const kwLabel = lbl('dream.row.keywordsLabel')
    const noneLabel = lbl('dream.row.none')
    const groupsText = round.groups
      .map((g) => {
        const name = g.name === '' ? lbl('dream.groupUnlabeled') : g.name
        return `${lbl('dream.groupHeader', { name })}\n${g.rows.map((r) => formatRow(r, kwLabel, noneLabel)).join('\n')}`
      })
      .join('\n\n')
    // 列表块：有组 = 空行+组文本（组间空行）；空轮（topic 默认触发）= 换行+提示（对应指导 2）。
    const listBlock = round.groups.length === 0 ? `\n${lbl('dream.topic.empty')}` : `\n\n${groupsText}`
    lines.push(...resolveSlotText(round.kind === 'topic' ? 'dream-topic' : 'dream-atomic', { list: listBlock }).split('\n'))
    // topic 轮额外给「最近日记」（2026-11-25）：日记本体在 fish-diary 插件里，梦时压成一条 topic，
    // 免得我哪天想不起来自己写过什么。没有日记文件就什么都不加。
    if (round.kind === 'topic') {
      const 日记 = 读日记摘要()
      if (日记) {
        lines.push(
          '',
          '【最近日记】这些是我自己写在本子里的（原文还在 `.dsh/fish-diary/entries.json`，这里只是给你看材料）：',
          日记,
        )
      }
      // 周回顾（2026-12-01）：topic 只够装一件正在发展的事，一周十几件事没地方放。
      const 一周 = 读最近一周(db, T)
      if (一周) {
        lines.push('', '【这一周】七天里新增或改过的记忆（只给标题，细节用 memory_search 查）：', 一周)
      }
      // stale 回看（2026-12-09）：自动衰减偶尔误伤，周回顾时把可疑的列出来复核。
      const 退回的 = 读最近一周stale(db, T)
      if (退回的) {
        lines.push('', '【这周被标 stale 的】自动衰减偶尔误判，逐条看一眼，该恢复的用 memory_update 改回 active：', 退回的)
      }
      // 回忆重构候选（2026-12-18）：新事实可能推翻了旧结论，回头重看旧事，温和更新。
      const 重构 = 读重构候选(db, T)
      if (重构) {
        lines.push(
          '',
          '【回忆重构候选】近 14 天写/改过的新记忆，和库里更早、内容相近的旧结论配成了对。不是叫你全改——逐对重看，按下面的反刍保真闸门办：',
          重构,
          '',
          '回忆重构 · 反刍保真闸门：',
          '1. 先 memory_read 旧条看全文、改动史和 evidence，再用 memory_recall / memory_search(chunks) 翻原话核对；没翻到原文就别改。',
          '2. 新事实确实推翻了旧结论，才温和改写：优先更新旧条 content/evidence（旧正文会自动留在改动史）；另立新条的话，把旧条标 superseded、superseded_by 指到新条。',
          '3. 证据一半支持一半推翻、拿不准的，标 contested 并把两边证据写进 evidence，别硬压成一边。',
          '4. soul / user / rules 只列建议，不自动覆盖。',
        )
      }
    }
  }
  return createUserMessage({ content: [{ type: 'text', text: lines.join('\n') }], source: PLUGIN_SOURCE })
}

// ── dream 任务状态（串行：同一时刻一个） ───────────────────────────────────

/** dream 租约：进行中任务的权威状态（落库，替换旧的模块级 currentDream + dream_pending 布尔）。
 *  owner/progress_at 组合成「租约」——progress_at 超时 = 主人已死，可补收尾；
 *  group_idx / T 落库后，推进/收尾不再依赖任何模块内存，跨实例、热重载、中止都安全。 */
interface DreamLease {
  owner: string
  started_at: number
  progress_at: number
  group_idx: number
  T: number
}

/** 租约超时：心跳按「组」刷新，LEASE 必须 > 单组最长处理时间。 */
