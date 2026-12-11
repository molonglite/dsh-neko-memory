/** neko-memory - db/schema (split 2026-12). */

import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fillTemplate, getPromptLang, keyedValue } from '../prompt-loader.js'
import { registerCreatedWorkspace, trustWorkspace } from '../trust.js'

export type Level = 'soul' | 'user' | 'project' | 'fact' | 'lesson' | 'topic' | 'rules'
/** 状态（2026-12-08 扩）：active/stale/archived 是旧三态，新增四态来自 Mnemosyne 的六状态模型——
 *  区分「还没实锤」「有争议」「已被别的条目接管」「明确作废」。只有前三个进检索，
 *  candidate/contested 可被查到但不会被当真；superseded/rejected 直接不参与。
 *  语义分工：stale = 事情做完了/不新鲜了（保留数据）；rejected = 这条本身是错的（别再用）。 */
export type Status = 'active' | 'stale' | 'archived' | 'candidate' | 'contested' | 'superseded' | 'rejected'

export const STATUSES: readonly Status[] = ['active', 'stale', 'archived', 'candidate', 'contested', 'superseded', 'rejected']

export const LEVELS: readonly Level[] = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']

/** project 子类（用户拍板）：目标概述/项目结构/技术决策/用户原话/部署与数据/进行中。 */
export const PROJECT_SUBCATEGORIES = ['overview', 'structure', 'decisions', 'quotes', 'ops', 'todo'] as const
export type ProjectSubcategory = (typeof PROJECT_SUBCATEGORIES)[number]

/** topic 之外的 level 不强制 title；project 需 project 名；lesson 用 corrected。 */
export const LEVEL_LABELS: Record<Level, string> = {
  soul: 'AI 自身',
  user: '用户基本信息与基础偏好',
  project: '项目',
  fact: '原子事实',
  lesson: '错误与教训',
  topic: '话题',
  rules: '设计原则与行为准则',
}

/** 框架词（labels.md）：注入块与 memory_project 正文里的短词随语言包走。 */
export const lbl = (key: string, params?: Record<string, string>): string => fillTemplate(keyedValue('labels', key), params)

/** 相对时间显示（"记忆时间戳"人性化）。文案外置：labels.md 的 time.*。 */
export function relativeTime(ms: number | null | undefined): string {
  if (!ms) return lbl('time.none')
  const diff = Date.now() - ms
  if (diff < 60_000) return lbl('time.justNow')
  if (diff < 3600_000) return lbl('time.minutes', { n: String(Math.floor(diff / 60_000)) })
  if (diff < 86_400_000) return lbl('time.hours', { n: String(Math.floor(diff / 3600_000)) })
  if (diff < 30 * 86_400_000) return lbl('time.days', { n: String(Math.floor(diff / 86_400_000)) })
  return new Date(ms).toISOString().slice(0, 10)
}

/** 全局标记的历史真值（zh 语言包的写法）。语言包切换后老库里存的仍是它，永远认。 */
export const GLOBAL_PROJECT_CANON = '全局'

/** 语言 → 全局标记的进程级缓存。此值走 projectCovers/projectList，命中链路每条
 *  用户消息都要按它过滤整库（几百条），逐条读文件解析会把热路径拖到 10ms 量级——
 *  这一个键按语言缓存（切语言即失效）。代价：改 labels.md 的 project.global 需要
 *  切一次语言或重启才生效；它是语义标记不是可随手改的文案，这个取舍是划算的。 */
export let markerCache: { lang: string; marker: string } | null = null

/** 当前语言包的全局标记（labels.md 的 project.global；en = "global"）。
 *  这是模型按 prompt 写进 project 字段的字面值，所以必须随语言走——否则
 *  英文包里模型写的 "global" 会被当成一个叫 global 的项目：全局 rules 不再
 *  注入、项目列表里凭空多出一个项目。
 *  取不到（实例覆盖层的 labels.md 是老版本、缺键）时回退真值：全局判定是检索
 *  热路径的语义，不能因为一个文案文件过期就 throw 掉整条注入链路。 */
export function globalProjectMarker(): string {
  const lang = getPromptLang()
  if (markerCache !== null && markerCache.lang === lang) return markerCache.marker
  let marker: string
  try {
    marker = lbl('project.global')
  } catch {
    marker = GLOBAL_PROJECT_CANON
  }
  markerCache = { lang, marker }
  return marker
}

/** 全局标记的英文真值（en 语言包 labels.md 的 project.global 写法）。与中文真值一样
 *  永久认——中英混写的历史库里 "global" 曾按字面值落库，不认它就会退化成一条叫
 *  global 的假项目。2026-09-19 用户拍板：全局 / global / null 都要当全局。 */
export const GLOBAL_PROJECT_CANON_EN = 'global'

/** 是否全局标记（中文真值 + 英文真值 + 当前语言包写法：跨语言切换后新旧条目都要认）。
 *  容忍首尾空白与大小写：模型照 prompt 写字面值，英文里 "Global"/"global " 都会出现，
 *  漏认一次就是一条本该全局的记忆退化成一个假项目——宁可宽。 */
export function isGlobalProject(field: string | null): boolean {
  if (field === null) return false
  const trimmed = field.trim()
  if (trimmed === GLOBAL_PROJECT_CANON) return true
  if (trimmed.toLowerCase() === GLOBAL_PROJECT_CANON_EN) return true
  return trimmed.toLowerCase() === globalProjectMarker().toLowerCase()
}

/** 是否「全局适用」：未标记（null）、空串、任何全局标记（全局 / global / 当前语言写法）都算。
 *  首轮 rules 注入与关键词命中链路共用这一口径——2026-09-19 用户拍板「全局、global、null
 *  都注入」；修前 inject.ts 首轮过滤只认 project === null，于是按文档写"全局"的准则反而
 *  永不注入（口径 bug：父级库 15 条标"全局"的 rules 含 push 红线一直没进过首轮）。 */
export function isGlobalScope(field: string | null): boolean {
  if (field === null) return true
  const trimmed = field.trim()
  return trimmed === '' || isGlobalProject(trimmed)
}

/** project 字段 → 项目名列表（逗号分隔多值，兼容单值；全局标记/空 = 无具体项目）。 */
export function projectList(field: string | null): string[] {
  if (!field || isGlobalProject(field)) return []
  return field.split(',').map((s) => s.trim()).filter((s) => s.length > 0)
}

/** project 字段是否覆盖某项目名（多值包含判断；null/全局标记 = 全局适用任何项目）。 */
export function projectCovers(field: string | null, name: string): boolean {
  if (field === null || isGlobalProject(field)) return true
  return projectList(field).includes(name)
}

/** project 字段的展示标签：全局标记=真全局（按当前语言显示）；null/''=未标记；多值 join '/'（如 dsh/femo）。 */
export function projectLabel(field: string | null): string {
  if (isGlobalProject(field)) return globalProjectMarker()
  if (field === null || field === '') return lbl('project.unlabeled')
  return projectList(field).join('/')
}

export interface MemoryRow {
  id: string
  level: Level
  title: string | null
  content: string
  importance: number // 数字即可不设上限（软引导 1-4；高 importance 豁免遗忘权重）
  keywords: string[] // JSON 数组，写入时 bigram 自动提取
  status: Status
  corrected: number // lesson 专用：来自用户纠正
  project: string | null // project 必填；fact/lesson 可选
  subcategory: ProjectSubcategory | null // project 专用
  goal: string | null // topic 专用：目标句
  source_session: string | null
  hit_count: number
  created_at: number
  updated_at: number // 记忆时间戳 = 最后更新时间（dream 封存或 memory_update 刷新）
  last_accessed_at: number | null
  /** 事件到期日（从内容里的「后天/月底前/N 天后」按记忆时间算出的绝对日期）；null=没有到期说法。 */
  due_at: number | null
  /** 分类树路径（形如「聊天/QQ/私聊」）；null=未分类。只能有一条，不为了好找复制几份。 */
  path: string | null
  /** 问句形态：这条记忆「人会怎么问」（最多三句，换行分隔）；null=没写。 */
  ask: string | null
  /** 从什么时候开始算数（毫秒）；null = 从 created_at 算起。 */
  valid_from: number | null
  /** 什么时候起不再算数；null = 没说（长期有效）。过期后不注入、不参与检索，但数据还在。 */
  valid_until: number | null
  /** 被哪条记忆接管（那条的 id）；status=superseded 时指向新的那条。 */
  superseded_by: string | null
  /** 证据：支持/推翻这条的原文或来源，一行一条。只存文本，不伪造结构化关系。 */
  evidence: string | null
  /** 写这条时的心情（从正文末尾〔心情：…〕抽出来存一份索引）；null=没写心情。
   *  不参与 BM25 打分，只在检索重排时跟当前心情对一下、对得上的往前挪；
   *  dream 整理时带它的条目不动正文和 importance（2026-12-10 主人要的「别磨平有感觉的那些事」）。 */
  emotion: string | null
}

export interface MemoryPatch {
  content?: string
  title?: string | null
  importance?: number
  keywords?: string[]
  status?: Status
  corrected?: number
  project?: string | null
  subcategory?: ProjectSubcategory | null
  goal?: string | null
  due_at?: number | null
  path?: string | null
  ask?: string | null
  valid_from?: number | null
  valid_until?: number | null
  superseded_by?: string | null
  evidence?: string | null
  emotion?: string | null
}

/** 分类树路径归一：斜杠统一成 `/`、去掉首尾与重复斜杠、层级＞4 截断；空→null（未分类）。
 *  只做形状校验，不认识任何具体分类名（分类树是主人定的，随时会长新枝）。 */
export function normalizePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const parts = raw.trim().replace(/\\/g, '/').split('/').map((s) => s.trim()).filter(Boolean)
  if (parts.length === 0) return null
  return parts.slice(0, 4).join('/')
}

/** 时间前缀 id：base36(毫秒,9位) + '-' + 26 位随机 = 36 字符，id 排序 ≈ 创建顺序。 */export function newId(now = Date.now()): string {
  const t = now.toString(36).padStart(9, '0')
  return t + '-' + randomUUID().replace(/-/g, '').slice(0, 26)
}

export const COMMON_COLS = `
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER,
  due_at INTEGER,
  path TEXT,
  ask TEXT,
  valid_from INTEGER,
  valid_until INTEGER,
  superseded_by TEXT,
  emotion TEXT,
  evidence TEXT
`

/** level → 建表语句（差异列按层特化）。表名来自 LEVELS 枚举，不拼外部输入。 */
export const SCHEMAS: Record<Level, string> = {
  soul: `CREATE TABLE IF NOT EXISTS soul (${COMMON_COLS})`,
  user: `CREATE TABLE IF NOT EXISTS user (${COMMON_COLS})`,
  project: `CREATE TABLE IF NOT EXISTS project (${COMMON_COLS},
    project TEXT NOT NULL,
    subcategory TEXT)`,
  fact: `CREATE TABLE IF NOT EXISTS fact (${COMMON_COLS},
    project TEXT)`,
  lesson: `CREATE TABLE IF NOT EXISTS lesson (${COMMON_COLS},
    corrected INTEGER NOT NULL DEFAULT 0,
    project TEXT)`,
  topic: `CREATE TABLE IF NOT EXISTS topic (${COMMON_COLS},
    goal TEXT,
    project TEXT)`,
  rules: `CREATE TABLE IF NOT EXISTS rules (${COMMON_COLS},
    project TEXT)`, // project 可空：null=全局准则（高 importance 全量注入），非空=项目特定（memory_project 注入）
}

/** 记忆库路径：workspace 是项目根（cwd），目录名单独传（防双拼）。 */
export function memoryDbPath(workspace: string, dir = '.neko-memory'): string {
  return join(workspace, dir, 'memory.db')
}

