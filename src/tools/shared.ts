/**
 * neko-memory — 工具共享层：memory_remember / memory_search / memory_read / memory_update。
 *
 * 写规则（进 description 给模型看）：
 * - fact/lesson 一句话直陈 ≤60 字（短是关键词命中注入的前提）；
 * - 用户介绍项目设计思路/框架/决策理由的原话必须保留措辞，不转述（project/lesson）；
 * - project 必填项目名（femo / neko-memory / neko-eyes / dsh …）；
 * - topic 必填标题（对象+动作，禁宽泛名）+ 建议目标句。
 */

import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { isAbsolute, resolve } from 'node:path'
import { statSync } from 'node:fs'
import { findSimilar, looksLikeCorrection, search, tokenize, withLater, type RankedHit } from '../bm25.js'
import { getDb, getDreamWorkspace, globalProjectMarker, isGlobalProject, normalizePath, projectCovers, projectLabel, projectList, relativeTime, type Level, LEVELS, type MemoryPatch, type MemoryRow, type ProjectSubcategory, PROJECT_SUBCATEGORIES } from '../db.js'
import { auditMemories, buildTree, renderAudit, renderTree } from '../tree.js'
import { 找最近的会话, 抽行, 解会话日志, 检索原文, 渲染原文 } from '../recall.js'
import { fillTemplate, keyedValue } from '../prompt-loader.js'
import { activeHomeDir, homeDirPresets, resolveHomeDir, switchHomeDir } from '../home-dir.js'

/** tools.md 键值取用（prompt 文案外置 v0.19.0）：缺键时 keyedValue throw。 */
export const T = (key: string): string => keyedValue('tools', key)
/** 框架词/报错文案（labels.md）：与工具描述同源，随语言包走。 */
export const L = (key: string, params?: Record<string, string>): string => fillTemplate(keyedValue('labels', key), params)
import { buildProjectSectionText, buildProjectBriefText, markProjectQueried, markWritten, readSeen, markAccessed, markSearched, setCurrentProject } from '../inject.js'
import { mergeHits, scrubSecrets, scrubSummary, type ScrubHit } from '../scrub.js'
import { 核对引号 } from '../quotes.js'
import { 抽到期日 } from '../timeparse.js'
import { 搜块 } from '../chunks.js'

export type { Level }

// ── 记忆门控（issue #38/#28）：host 注册工具时注入判定器 ─────────────────────
// 读档 = skip_inject / disabledWorkspaces → search/read/findSimilar/project 拒绝；
// 写档 = skip_write / disabledWorkspaces → remember/update 拒绝（整理轮豁免由 host
// 侧的 refuseWrite 闭包判定——工具层不感知轮次语义）。refusal 文案随既有工具错误
// 通道（throw new Error）走，模型可直接读到原因。
export interface MemoryToolGate {
  refuseRead?: (workspace: string, sessionId: string | null) => string | null
  refuseWrite?: (workspace: string, sessionId: string | null) => string | null
}

let toolGate: MemoryToolGate | undefined
/** host 在 apply 时注入门控判定器（活配置闭包；随插件重载重建）。 */
export function setMemoryToolGate(gate: MemoryToolGate | undefined): void {
  toolGate = gate
}

/** 门控检查：拒绝时抛出带理由的 Error（工具错误的既有通道）。 */
export function refuseOrThrow(kind: 'read' | 'write', exec: ToolRunContext): void {
  if (toolGate === undefined) return
  const workspace = workspaceOf(exec)
  if (workspace === undefined) return
  const sessionId = sessionIdOf(exec)
  const refusal = kind === 'read' ? toolGate.refuseRead?.(workspace, sessionId) : toolGate.refuseWrite?.(workspace, sessionId)
  if (refusal !== null && refusal !== undefined) throw new Error(refusal)
}

// ── 参数通道兜底（issue #24）────────────────────────────────────────────────
// 部分宿主/模型走 XML 参数通道时，schema 声明为 array/number/boolean 的值会以
// **字符串**形态到达 execute（用户实测：keywords 变成 '["代码审计","静态扫描"]'
// 这类 JSON 文本，50 余次调用只有 1 次成功）。旧实现只认 Array.isArray，其余一律
// 判「必填」清空 → memory_remember 在该类宿主上完全不可用，逼得用户绕过插件直接写
// sqlite。这里统一做「能救就救」的归一：形态不对但语义可解析就照收，绝不因为通道
// 差异丢参数；只有真的解析不出才报错。

/** 参数形态描述（报错文案用，帮用户/模型定位通道问题）。 */
export function describeArg(value: unknown): string {
  if (typeof value === 'string') return `string("${value.slice(0, 40)}")`
  if (Array.isArray(value)) return `array(${value.length})`
  if (value === null) return 'null'
  return typeof value
}

/**
 * 关键词归一：数组 / JSON 数组文本 / 「a, b」分隔文本 → string[]（去空白、丢空串、保持顺序）。
 * 递归处理「数组里套 JSON 文本」的形态（如 ['["a","b"]']）。
 */
export function normalizeKeywords(raw: unknown): string[] {
  const out: string[] = []
  const push = (v: string): void => {
    const t = v.trim()
    if (t.length > 0) out.push(t)
  }
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      for (const item of v) walk(item)
      return
    }
    if (typeof v !== 'string') return
    const text = v.trim()
    if (text.length === 0) return
    if (text.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(text)
        if (Array.isArray(parsed)) {
          walk(parsed)
          return
        }
      } catch { /* 非法 JSON（如 '[a, b]'）：剥掉方括号按分隔文本处理 */ }
      walk(text.replace(/^\[+|\]+$/g, ''))
      return
    }
    if (/[,，、;；\n]/.test(text)) {
      for (const part of text.split(/[,，、;；\n]+/)) push(part)
      return
    }
    push(text)
  }
  walk(raw)
  return out
}

/** 数值归一：number 原样（非有限值视为未提供）；纯数字字符串（'2' / '2.0'）→ number；其余 undefined。 */
export function coerceNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (t.length === 0) return undefined
    const n = Number(t)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

/** 布尔归一：true / 'true' / '1' / 'yes' / 'y' / 1 → true；其余 false。 */
export function coerceBoolean(raw: unknown): boolean {
  if (raw === true) return true
  if (typeof raw === 'number') return raw === 1
  if (typeof raw === 'string') return ['true', '1', 'yes', 'y'].includes(raw.trim().toLowerCase())
  return false
}

/** 检索范围过滤（查询参数）：只按 project/status/days 过滤。
 *  已见（injected+searched）与本 session 建立的记忆不再预排除——search 先全量排名，
 *  前 5 条无脑取（不排除任何记忆），第 6 名起绕开已见补齐（用户拍板 2026-08-19）。 */
export function filterSearchable(
  rows: MemoryRow[],
  opts: { project?: string[] | null; status?: string[] | null; days?: number | null; path?: string | null },
): MemoryRow[] {
  return rows.filter((r) => {
    // 分类路径：按前缀闭包匹配（传「聊天/QQ」= 该枝下所有层级都算）。
    if (opts.path && opts.path.length > 0) {
      const p = r.path ?? ''
      if (p !== opts.path && !p.startsWith(opts.path + '/')) return false
    }
    // project 多选（OR 语义）：任一项目覆盖即通过；"全局"/未标记天然覆盖。
    if (opts.project && opts.project.length > 0 && !opts.project.some((p) => projectCovers(r.project, p))) return false
    // status 多选（OR 语义）：'all' 表示不过滤。
    const statuses = opts.status?.filter((s) => s !== 'all') ?? []
    if (statuses.length > 0 && !statuses.includes(r.status)) return false
    if (opts.days && Date.now() - r.created_at > opts.days * 86_400_000) return false
    return true
  })
}

export function workspaceOf(exec: ToolRunContext): string | undefined {
  const cwd = exec.agent?.session?.header?.cwd
  if (typeof cwd === 'string' && cwd.length > 0) return cwd
  return getDreamWorkspace() ?? undefined
}

export function sessionIdOf(exec: ToolRunContext): string | null {
  const header = (exec.agent?.session?.header ?? {}) as { id?: unknown; parentSession?: unknown; origin?: unknown }
  const id = typeof header.id === 'string' && header.id.length > 0 ? header.id : null
  // 子 agent（origin='subagent'）：source_session 继承母窗口（用户拍板：子 agent 写记忆归属父窗口）。
  // 注意：GUI fork/续写的主会话也有 parentSession 但 origin 无——不继承（它是独立主会话）。
  if (header.origin === 'subagent' && header.parentSession !== undefined) {
    const p = header.parentSession
    if (typeof p === 'string' && p.length > 0) return p
    if (p !== null && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string') {
      return (p as { id: string }).id
    }
  }
  return id
}

/** 自动提取关键词：bigram 词频 top N（去重、去纯数字）。 */
export function extractKeywords(content: string, n = 10): string[] {
  const freq = new Map<string, number>()
  for (const t of tokenize(content)) {
    if (/^[0-9]+$/.test(t)) continue
    freq.set(t, (freq.get(t) ?? 0) + 1)
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([t]) => t)
}

/** bigram Jaccard 相似度（去重用）。 */
export function similarity(a: string, b: string): number {
  const sa = new Set(tokenize(a))
  const sb = new Set(tokenize(b))
  if (sa.size === 0 || sb.size === 0) return 0
  let inter = 0
  for (const t of sa) if (sb.has(t)) inter++
  return inter / (sa.size + sb.size - inter)
}

export const DEDUP_THRESHOLD = 0.8

