/** neko-memory - inject/state (split 2026-12). */

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Doc } from '../bm25.js'
import { keywordHitScore, search, tokenize, 太常见 } from '../bm25.js'
import { isGlobalProject, isGlobalScope, memoryDbPath, projectCovers, projectLabel, projectList, relativeTime, PROJECT_SUBCATEGORIES, type Level, type MemoryDb, type MemoryRow, type ProjectSubcategory } from '../db.js'
import { fillTemplate, keyedValue } from '../prompt-loader.js'
import { 抽行, 找会话文件, 找最近的会话, 检索原文, 渲染原文, 解会话日志 } from '../recall.js'
import { 搜块 } from '../chunks.js'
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
import { buildReinjection } from './hit.js'

export interface InjectOptions {
  /** 关键词命中条数上限（fact/lesson 短条目）。 */
  hitTopK: number
  /** 导引里 project/topic 标题超长截断长度。 */
  titleMax: number
}

export const DEFAULT_OPTS: InjectOptions = { hitTopK: 2, titleMax: 40 }

export function sessionsFile(workspace: string, sessionId: string, dir = '.neko-memory'): string {
  // 会话 id 可能含 Windows 文件名非法字符（#56：飞书桥 lark-link:dm:…:0 的冒号）——
  // 读写全部 ENOENT。非安全字符做百分号编码：确定性（跨重启同 id 同文件）、无碰撞
  // （% 编码与原字符不重叠）、安全字符原样（既有会话文件不失效）。
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
  return join(workspace, dir, 'sessions', `${safe}.json`)
}

/** 会话记忆可见集：injected=注入过的，searched=search/find_similar 返回过的，
 *  accessed=memory_read 读过的（v0.17.0，dream 第一轮清单的"查阅"源）。
 *  前两者是"本会话上下文里已经出现过的记忆"，检索时应排除（省 token、扩大检索面）；
 *  accessed 只服务 dream 扫尾范围（读过的条目该被复查），不参与命中去重。 */
export interface SessionSeen {
  injected: string[]
  searched: string[]
  accessed: string[]
  /** 本会话写工具落库过的记忆 id（v0.23.0）：memory_remember（新建/合并）与
   *  memory_update（实际写入）成功后记录，子代理代写归父窗口文件（source_session 同源）。
   *  压缩重注入第三块数据源；releaseSeen 不清（同 projectsQueried，正是重注入数据源）。 */
  written: string[]
  /** 本会话 AI 调 memory_project 查阅过的项目名（v0.21.0，按查询顺序、去重、
   *  最多保留 MAX_REINJECT_PROJECTS 个最近项）：会话压缩后重注入项目全景的清单。
   *  '全局' 不记（全局 soul/user/rules 已在快照层，非项目）；多项目参数按逗号拆开记。 */
  projectsQueried: string[]
  /** 压缩成功落地后置 true（v0.21.0）：下一个含真实用户消息的 pre-step 注入
   *  压缩重注入块（长期记忆快照 + 项目全景），随后清回 false。 */
  reinjectPending: boolean
  /** 当前 project 锚定（最近一次带 project 参数的 memory 工具调用）：命中检索限定"全局+当前项目"。 */
  currentProject: string | null
  /** 最近几轮真实用户消息（v0.33 上下文路）：命中检索时当「暗号」一起算分，
   *  「今天下班好累啊」跟「快递后天到驿站」字面零重合，靠上一轮的词把它捞上来。
   *  只存用户侧、每条截 120 字、最多 MAX_RECENT 条（不存助手回复：太长且噪音多）。 */
  recent: string[]
  /** 我上一条回话（截 300 字）：主人回一句「嗯」「这样，可以」时，他说的是"同意/收到"，
   *  真正该被翻出来的是我刚说过什么——所以这种没有实词的回复，用它当检索句（v0.33.1）。 */
  lastSay?: string | null
  /** 我说那句话的时间（毫秒）。短回复兜底时，艾宾浩斯按这个时刻算——
   *  「当时那条」比「现在这条」更该被翻出来。 */
  lastSayAt?: number | null
  /** 本轮刚注入的记忆（v0.34 反馈回路的下限版）：等我说完话，拿我的回复文本去撞它们的
   *  标题/关键词，撞上就记一次「被用过」。assistant/message 落盘后立刻清空，
   *  免得下一轮再撞一遍。只记 id + level（查库拿全文，不往会话文件里塞正文）。 */
  pending: Array<{ id: string; level: string }>
}

/** recent 保留条数：最近 3 轮（实测 3 轮与更多轮同档，多了反而误伤）。 */
export const MAX_RECENT = 3
/** recent 单条截断长度。 */
export const RECENT_PER_MSG = 120

/** projectsQueried 保留上限：压缩重注入的项目全景个数上限（防极端会话注入膨胀）。 */
export const MAX_REINJECT_PROJECTS = 8

/** written 保留上限：压缩重注入"本会话写过的记忆"条数上限（防极端会话注入膨胀）。 */
export const MAX_REINJECT_WRITTEN = 20

export function readSeenFile(workspace: string, sessionId: string, dir: string): SessionSeen {
  try {
    const text = readFileSync(sessionsFile(workspace, sessionId, dir), 'utf8')
    const parsed = JSON.parse(text) as Record<string, unknown>
    return {
      injected: Array.isArray(parsed.injected) ? parsed.injected.filter((x): x is string => typeof x === 'string') : [],
      searched: Array.isArray(parsed.searched) ? parsed.searched.filter((x): x is string => typeof x === 'string') : [],
      accessed: Array.isArray(parsed.accessed) ? parsed.accessed.filter((x): x is string => typeof x === 'string') : [],
      written: Array.isArray(parsed.written) ? parsed.written.filter((x): x is string => typeof x === 'string') : [],
      projectsQueried: Array.isArray(parsed.projectsQueried) ? parsed.projectsQueried.filter((x): x is string => typeof x === 'string') : [],
      reinjectPending: parsed.reinjectPending === true,
      currentProject: typeof parsed.currentProject === 'string' && parsed.currentProject.length > 0 ? parsed.currentProject : null,
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((x): x is string => typeof x === 'string').slice(-MAX_RECENT) : [],
      lastSay: typeof parsed.lastSay === 'string' ? parsed.lastSay : null,
      lastSayAt: typeof parsed.lastSayAt === 'number' ? parsed.lastSayAt : null,
      pending: Array.isArray(parsed.pending)
        ? (parsed.pending as Array<Record<string, unknown>>)
          .filter((x) => x && typeof x.id === 'string' && typeof x.level === 'string')
          .map((x) => ({ id: x.id as string, level: x.level as string }))
        : [],
    }
  } catch {
    // 文件存在却读不出来 = 损坏（半截 JSON / 空文件）。改名留存，别让下一轮的
    // 「空状态」原样写回去把它抹掉——否则待重注入标记、已注入去重全部无声丢失。
    const 文件 = sessionsFile(workspace, sessionId, dir)
    if (existsSync(文件)) {
      try { renameSync(文件, `${文件}.corrupt-${Date.now()}`) } catch { /* 改名失败就下次再撞 */ }
    }
    return { injected: [], searched: [], accessed: [], written: [], projectsQueried: [], reinjectPending: false, currentProject: null, recent: [], lastSay: null, lastSayAt: null, pending: [] }
  }
}

/** 统一写 sessions/<id>.json（全部字段一次写全——新增字段只改这里，防散落漏写）。
 *  原子写：tmp+rename（与 trust.ts 同款）。进程在写盘中途被杀时，下一轮读到的仍是
 *  上一个完整版本，不会读到半个 JSON 后静默回退成空状态（那会让整轮记忆重复注入）。 */
export function writeSeenFile(workspace: string, sessionId: string, seen: SessionSeen, dir: string): void {
  const file = sessionsFile(workspace, sessionId, dir)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({
    injected: seen.injected,
    searched: seen.searched,
    accessed: seen.accessed,
    written: seen.written,
    projectsQueried: seen.projectsQueried,
    reinjectPending: seen.reinjectPending,
    currentProject: seen.currentProject,
    recent: seen.recent,
    lastSay: seen.lastSay ?? null,
    lastSayAt: seen.lastSayAt ?? null,
    pending: seen.pending ?? [],
  }), 'utf8')
  renameSync(tmp, file)
}

/** 读本会话已注入 id 列表（文件不存在返回空数组）。 */
export function readInjected(workspace: string, sessionId: string, dir = '.neko-memory'): string[] {
  return readSeenFile(workspace, sessionId, dir).injected
}

/** 追加写入已注入 id。 */
export function markInjected(workspace: string, sessionId: string, ids: string[], dir = '.neko-memory'): void {
  if (ids.length === 0) return
  const seen = readSeenFile(workspace, sessionId, dir)
  const set = new Set(seen.injected)
  for (const id of ids) set.add(id)
  seen.injected = [...set]
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 记本轮注入了哪些条（反馈回路）：等我说完话再用回复去撞。
 *  只保留最近一轮——每轮覆盖，不做累积（累积会把上一轮的命中算到这一轮头上）。 */
export function markPending(workspace: string, sessionId: string, rows: Array<{ id: string; level: string }>, dir = '.neko-memory'): void {
  const seen = readSeenFile(workspace, sessionId, dir)
  seen.pending = rows
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 取走本轮待核对的注入清单（读完即清空，防一条被算两次）。 */
export function takePending(workspace: string, sessionId: string, dir = '.neko-memory'): Array<{ id: string; level: string }> {
  const seen = readSeenFile(workspace, sessionId, dir)
  const rows = seen.pending
  if (rows.length > 0) {
    seen.pending = []
    writeSeenFile(workspace, sessionId, seen, dir)
  }
  return rows
}

/** 本会话全部"已见" id（注入 + 检索 + 查阅），dream 第一轮清单范围 + 检索排除用。 */
export function readSeen(workspace: string, sessionId: string, dir = '.neko-memory'): Set<string> {
  const s = readSeenFile(workspace, sessionId, dir)
  return new Set([...s.injected, ...s.searched, ...s.accessed])
}

/** 追加已检索返回的 id（memory_search / memory_find_similar 命中后调用）。 */
export function markSearched(workspace: string, sessionId: string, ids: string[], dir = '.neko-memory'): void {
  if (ids.length === 0) return
  const seen = readSeenFile(workspace, sessionId, dir)
  const set = new Set(seen.searched)
  for (const id of ids) set.add(id)
  seen.searched = [...set]
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 追加 memory_read 读过的 id（v0.17.0）：dream 第一轮"查阅过"源。
 *  只由 memory_read 单条读取触发；memory_project 全景不标记（第三轮项目总结专门复查）。 */
export function markAccessed(workspace: string, sessionId: string, ids: string[], dir = '.neko-memory'): void {
  if (ids.length === 0) return
  const seen = readSeenFile(workspace, sessionId, dir)
  const set = new Set(seen.accessed)
  for (const id of ids) set.add(id)
  seen.accessed = [...set]
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 记一轮真实用户消息（v0.33 上下文路）：pre-step 里在检索之前调用。
 *  只留最近 MAX_RECENT 条、每条截 RECENT_PER_MSG 字；同一句重复不重复记。 */
export function pushRecent(workspace: string, sessionId: string, text: string, dir = '.neko-memory'): void {
  const one = text.replace(/\s+/g, ' ').trim().slice(0, RECENT_PER_MSG)
  if (one.length === 0) return
  const seen = readSeenFile(workspace, sessionId, dir)
  if (seen.recent[seen.recent.length - 1] === one) return
  seen.recent = [...seen.recent, one].slice(-MAX_RECENT)
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 读最近几轮（上下文路用）。 */
export function readRecent(workspace: string, sessionId: string, dir = '.neko-memory'): string[] {
  return readSeenFile(workspace, sessionId, dir).recent
}

/** 记我上一条回话（v0.33.1）：主人下一句要是「嗯」这种没实词的回复，
 *  拿它当检索句——他要接着聊的是我刚说的那件事，不是「嗯」本身。 */
export function setLastSay(workspace: string, sessionId: string, text: string, dir = '.neko-memory', at = Date.now()): void {
  const one = text.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (one.length === 0) return
  const seen = readSeenFile(workspace, sessionId, dir)
  if (seen.lastSay === one) return
  seen.lastSay = one
  seen.lastSayAt = at
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 读我上一条回话。 */
export function readLastSay(workspace: string, sessionId: string, dir = '.neko-memory'): string | null {
  return readSeenFile(workspace, sessionId, dir).lastSay ?? null
}

/** 读我上一条回话说出口的时刻（毫秒）。 */
export function readLastSayAt(workspace: string, sessionId: string, dir = '.neko-memory'): number | null {
  return readSeenFile(workspace, sessionId, dir).lastSayAt ?? null
}

/** 追加本会话写工具落库过的 id（v0.23.0）：memory_remember（新建/合并）与
 *  memory_update（实际写入）成功后调用。重复写入移到末尾（最近优先），
 *  超过 MAX_REINJECT_WRITTEN 淘汰最旧的。 */
export function markWritten(workspace: string, sessionId: string, ids: string[], dir = '.neko-memory'): void {
  if (ids.length === 0) return
  const seen = readSeenFile(workspace, sessionId, dir)
  const ordered = seen.written.filter((id) => !ids.includes(id))
  ordered.push(...ids)
  seen.written = ordered.slice(-MAX_REINJECT_WRITTEN)
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 读本会话写过的记忆 id 清单（压缩重注入第三块 + dream 第一轮清单用）。 */
export function readWritten(workspace: string, sessionId: string, dir = '.neko-memory'): string[] {
  return readSeenFile(workspace, sessionId, dir).written
}

/** 记录 memory_project 查阅过的项目（v0.21.0）：压缩重注入清单。
 *  全局标记（isGlobalProject，语言感知）/空串跳过；多项目参数按逗号拆开逐个记；
 *  重复查询移到末尾（最近优先）；超过 MAX_REINJECT_PROJECTS 淘汰最旧的。 */
export function markProjectQueried(workspace: string, sessionId: string, project: string, dir = '.neko-memory'): void {
  const names = project.split(',').map((p) => p.trim()).filter((p) => p.length > 0 && !isGlobalProject(p))
  if (names.length === 0) return
  const seen = readSeenFile(workspace, sessionId, dir)
  const ordered = seen.projectsQueried.filter((p) => !names.includes(p))
  ordered.push(...names)
  seen.projectsQueried = ordered.slice(-MAX_REINJECT_PROJECTS)
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 读本会话查阅过的项目清单（压缩重注入用；文件不存在返回空数组）。 */
export function readProjectQueried(workspace: string, sessionId: string, dir = '.neko-memory'): string[] {
  return readSeenFile(workspace, sessionId, dir).projectsQueried
}

/** 压缩成功落地后置位（compaction/end 无 error 时调用）：下一个含真实用户消息的
 *  pre-step 注入压缩重注入块。 */
export function markReinjectPending(workspace: string, sessionId: string, dir = '.neko-memory'): void {
  const seen = readSeenFile(workspace, sessionId, dir)
  if (seen.reinjectPending) return
  seen.reinjectPending = true
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 清除重注入待办（重注入块注入完成后调用；幂等）。 */
export function clearReinjectPending(workspace: string, sessionId: string, dir = '.neko-memory'): void {
  const seen = readSeenFile(workspace, sessionId, dir)
  if (!seen.reinjectPending) return
  seen.reinjectPending = false
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 读重注入待办标记。 */
export function isReinjectPending(workspace: string, sessionId: string, dir = '.neko-memory'): boolean {
  return readSeenFile(workspace, sessionId, dir).reinjectPending
}

/** 释放本会话已见记录（收到会话压缩信号后调用）：清空 injected/searched，
 *  允许之前注入/检索过的记忆被再次命中提取——压缩后它们的内容已不在上下文里。
 *  accessed 不清（用户拍板 2026-08-25）：它只服务 dream 扫尾范围、没有去重功能，
 *  清掉纯丢信息——长窗口压缩前读过的条目恰恰最该被 dream 复查。
 *  当前 project 锚定保留（与可见性无关）；projectsQueried/written/reinjectPending 保留
 *  （它们正是压缩重注入的数据源，见 buildReinjection）。 */
export function releaseSeen(workspace: string, sessionId: string, dir = '.neko-memory'): void {
  const seen = readSeenFile(workspace, sessionId, dir)
  seen.injected = []
  seen.searched = []
  writeSeenFile(workspace, sessionId, seen, dir)
}

/** 读当前 project 锚定（最近一次带 project 参数的 memory 工具调用）；未锚定返回 null。 */
export function getCurrentProject(workspace: string, sessionId: string, dir = '.neko-memory'): string | null {
  return readSeenFile(workspace, sessionId, dir).currentProject
}

/** 锚定当前 project：memory 工具调用带 project 参数时更新会话状态（命中检索用它，免扫历史）。 */
export function setCurrentProject(workspace: string, sessionId: string, project: string, dir = '.neko-memory'): void {
  const seen = readSeenFile(workspace, sessionId, dir)
  seen.currentProject = project
  writeSeenFile(workspace, sessionId, seen, dir)
}
