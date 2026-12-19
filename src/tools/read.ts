/** neko-memory — 工具：read。 */

import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { isAbsolute, resolve } from 'node:path'
import { statSync } from 'node:fs'
import { findSimilar, looksLikeCorrection, search, tokenize, withLater, 清晰度文字, type RankedHit } from '../bm25.js'
import { getDb, getDreamWorkspace, globalProjectMarker, isGlobalProject, normalizePath, projectCovers, projectLabel, projectList, relativeTime, type Level, LEVELS, type MemoryPatch, type MemoryRow, type ProjectSubcategory, PROJECT_SUBCATEGORIES } from '../db.js'
import { auditMemories, buildTree, renderAudit, renderTree } from '../tree.js'
import { 找最近的会话, 抽行, 解会话日志, 检索原文, 渲染原文 } from '../recall.js'
import { fillTemplate, keyedValue } from '../prompt-loader.js'
import { activeHomeDir, homeDirPresets, resolveHomeDir, switchHomeDir } from '../home-dir.js'

/** tools.md 键值取用（prompt 文案外置 v0.19.0）：缺键时 keyedValue throw。 */
import { buildProjectSectionText, buildProjectBriefText, markProjectQueried, markWritten, readSeen, markAccessed, markSearched, setCurrentProject } from '../inject.js'
import { mergeHits, scrubSecrets, scrubSummary, type ScrubHit } from '../scrub.js'
import { 核对引号 } from '../quotes.js'
import { 抽到期日 } from '../timeparse.js'
import { 搜块 } from '../chunks.js'
import { T, L, refuseOrThrow, describeArg, normalizeKeywords, coerceNumber, coerceBoolean, filterSearchable, workspaceOf, sessionIdOf, extractKeywords, similarity, DEDUP_THRESHOLD } from './shared.js'
import { 情绪文字 } from '../emotion.js'

export function readTool(dir: string): ToolDefinition {
  return {
    name: 'memory_read',
    description: T('memory_read.description'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: T('memory_read.param.id') },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['found'],
        properties: {
          found: { type: 'boolean' },
          id: { type: 'string' },
          level: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
          importance: { type: 'number' },
          status: { type: 'string' },
          keywords: { type: 'array', items: { type: 'string' } },
          project: { type: 'string' },
          path: { type: 'string' },
          ask: { type: 'string' },
          goal: { type: 'string' },
          corrected: { type: 'boolean' },
          emotion: { type: 'string', description: '当时的心情（方向+强度，如 focused:2）' },
          clarity: { type: 'string', description: '记忆清晰度（只对经历型的 topic：清晰 / 有点模糊 / 只剩大概）' },
          valid_from: { type: 'number' },
          valid_until: { type: 'number' },
          superseded_by: { type: 'string' },
          evidence: { type: 'string' },
          created_at: { type: 'number' },
          updated_at: { type: 'number' },
          edits: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['action', 'at'],
              properties: { action: { type: 'string' }, session: { type: 'string' }, at: { type: 'number' }, before: { type: 'string' } },
            },
            description: '改动历史（新→旧）：哪次动作、哪个会话、什么时候',
          },
          injected: { type: 'number', description: '被注入进上下文的次数（反馈回路，只统计本地库）' },
          used: { type: 'number', description: '我的回复里字面撞上它的次数（下限估计，换了说法不算）' },
        },
      },
      render: (_args, value) => {
        const v = value as { found?: boolean; level?: unknown; title?: unknown; content?: unknown; status?: unknown; project?: unknown; goal?: unknown; path?: unknown; ask?: unknown; emotion?: unknown }
        const hint = '如果你确实需要更多细节，可以直接去聊天记录里搜索相关关键词。'
        if (typeof v.message === 'string' && v.message) return [{ type: 'text' as const, text: v.message }]
        if (!v.found) return [{ type: 'text' as const, text: `未找到该记忆。${hint}` }]
        const parts = [`[${String(v.level ?? '')}] ${String(v.title ?? '')}（${String(v.status ?? '')}）`]
        if (v.project) parts.push(`项目：${String(v.project)}`)
        if (v.path) parts.push(`分类：${String(v.path)}`)
        if (v.ask) parts.push(`问句：${String(v.ask).replace(/\n/g, ' / ')}`)
        if (v.goal) parts.push(`目标：${String(v.goal)}`)
        if (typeof v.injected === 'number' && v.injected > 0) {
          parts.push(`被注入 ${v.injected} 次 / 被引用 ${Number(v.used ?? 0)} 次（引用只认字面撞上，是下限）`)
        }
        // 演化信息（2026-12-08）：这条什么时候算数、被谁接管、凭什么。
        if (typeof v.valid_until === 'number' || typeof v.valid_from === 'number') {
          const d = (ms: number): string => {
            const x = new Date(ms)
            const pad = (n: number): string => String(n).padStart(2, '0')
            return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`
          }
          const 起 = typeof v.valid_from === 'number' ? d(v.valid_from) : '创建时'
          const 止 = typeof v.valid_until === 'number' ? d(v.valid_until) : '长期'
          const 过期 = typeof v.valid_until === 'number' && v.valid_until <= Date.now() ? '（已过期，不再注入/检索）' : ''
          parts.push(`有效期：${起} → ${止}${过期}`)
        }
        if (typeof v.superseded_by === 'string' && v.superseded_by) parts.push(`被接管：${v.superseded_by.slice(0, 8)}（这条已被它取代）`)
        if (typeof v.evidence === 'string' && v.evidence) parts.push(`证据：${v.evidence.replace(/\n/g, ' / ')}`)
        // 当时心情（2026-12-12）：只在渲染层露出来，不进关键词、不进分数。
        const 情 = 情绪文字(typeof v.emotion === 'string' ? v.emotion : null)
        if (情) parts.push(`当时心情：${情}`)
        // 清晰度（2026-12-19）：只给经历型 topic；淡了只是细节模糊，原文还能翻。
        if (typeof v.clarity === 'string' && v.clarity) parts.push(`清晰度：${v.clarity}`)
        parts.push(String(v.content ?? ''))
        if (Array.isArray(v.edits) && v.edits.length > 0) {
          const lines = v.edits.slice(0, 5).map((e) => {
            const x = e as { action?: unknown; session?: unknown; at?: unknown; before?: unknown }
            const d = typeof x.at === 'number' ? new Date(x.at) : null
            const pad = (n: number): string => String(n).padStart(2, '0')
            const when = d === null ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
            const sid = typeof x.session === 'string' && x.session ? x.session.replace(/^session-/, '').slice(0, 8) : ''
            const who = sid ? ` ${sid}` : ''
            // 覆盖前旧正文（2026-12-07）：被盖掉的细节不用再翻会话原文，截 60 字够认出是哪版。
            const 旧 = typeof x.before === 'string' && x.before ? `（旧：${x.before.slice(0, 60)}${x.before.length > 60 ? '…' : ''}）` : ''
            return `${String(x.action ?? '')}${who} ${when}${旧}`.trim()
          })
          parts.push(`改动史：${lines.join(' / ')}`)
        }
        parts.push(hint)
        return [{ type: 'text' as const, text: parts.join('\n') }]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('read', exec)
      const parsed = args as { id?: unknown }
      const id = typeof parsed.id === 'string' ? parsed.id.trim() : ''
      if (!id) throw new Error('memory_read: id 不能为空')
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_read: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      // 短 id 前缀可能命中多条（同毫秒创建的条目前 8 位相同）：只读路径也不能静默取第一条，
      // 否则会读错条目。多命中时把候选完整 id 列出来让调用方重读。
      const matches = db.findByIdAll(id)
      if (matches.length === 0) return { found: false }
      if (matches.length > 1) {
        const list = matches.slice(0, 5).map((m) => `- ${m.row.id}（${m.level}）${(m.row.title || m.row.content).slice(0, 40)}`)
        return { found: false, ambiguous: true, message: `短 id「${id}」命中 ${matches.length} 条，请用完整 id 再读：\n${list.join('\n')}` }
      }
      const { row } = matches[0]
      // 查阅留痕（v0.17.0）：dream 第一轮清单的"查阅过"源（memory_project 全景不标记，第三轮专门复查）。
      markAccessed(workspace, sessionIdOf(exec) ?? 'unknown', [row.id], dir)
      const 用量 = getDb(workspace, dir).usageOf(row.id)
      return {
        found: true,
        id: row.id,
        level: row.level,
        title: row.title ?? '',
        content: row.content,
        importance: row.importance,
        status: row.status,
        keywords: row.keywords,
        project: row.project ?? '',
        path: row.path ?? '',
        ask: row.ask ?? '',
        goal: row.goal ?? '',
        corrected: row.corrected === 1,
        ...(row.emotion == null ? {} : { emotion: row.emotion }),
        ...(() => { const c = 清晰度文字(row); return c === null ? {} : { clarity: c } })(),
        ...(row.valid_from == null ? {} : { valid_from: row.valid_from }),
        ...(row.valid_until == null ? {} : { valid_until: row.valid_until }),
        ...(row.superseded_by == null ? {} : { superseded_by: row.superseded_by }),
        ...(row.evidence == null ? {} : { evidence: row.evidence }),
        created_at: row.created_at,
        updated_at: row.updated_at,
        edits: getDb(workspace, dir).editsOf(row.id, 10),
        injected: 用量?.injected ?? 0,
        used: 用量?.used ?? 0,
      }
    },
    presentCall(args: unknown): { card: 'generic'; title: string; kind: 'read' } {
      const parsed = args as { id?: unknown }
      return { card: 'generic', title: `memory_read: ${String(parsed.id ?? '').slice(0, 16)}`, kind: 'read' }
    },
  }
}

