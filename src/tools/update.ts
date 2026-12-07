/** neko-memory — 工具：update。 */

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
import { buildProjectSectionText, buildProjectBriefText, markProjectQueried, markWritten, readSeen, markAccessed, markSearched, setCurrentProject } from '../inject.js'
import { mergeHits, scrubSecrets, scrubSummary, type ScrubHit } from '../scrub.js'
import { 核对引号 } from '../quotes.js'
import { 抽到期日 } from '../timeparse.js'
import { 搜块 } from '../chunks.js'
import { T, L, refuseOrThrow, describeArg, normalizeKeywords, coerceNumber, coerceBoolean, filterSearchable, workspaceOf, sessionIdOf, extractKeywords, similarity, DEDUP_THRESHOLD } from './shared.js'

export function updateTool(dir: string): ToolDefinition {
  return {
    name: 'memory_update',
    description: T('memory_update.description'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: T('memory_update.param.id') },
        content: { type: 'string', description: T('memory_update.param.content') },
        status: { type: 'string', enum: ['active', 'archived', 'stale'], description: T('memory_update.param.status') },
        importance: { type: 'integer', description: T('memory_update.param.importance') },
        goal: { type: 'string', description: T('memory_update.param.goal') },
        project: { type: 'string', description: T('memory_update.param.project') },
        keywords: { type: 'array', items: { type: 'string' }, description: T('memory_update.param.keywords') },
        path: {
          type: 'string',
          description: '改这条记忆的分类树路径（形如「聊天/QQ/群聊/某群(群号)」）。传空字符串表示清成未分类。',
        },
        ask: {
          type: 'string',
          description: '补/改问句形态（这条记忆「人会怎么问」）。传空字符串清空。',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          id: { type: 'string' },
          level: { type: 'string' },
          scrubbed: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'count'],
              properties: { kind: { type: 'string' }, count: { type: 'integer' } },
            },
            description: '本次被遮蔽的凭据（写入期脱敏：密钥/令牌/私钥/口令原文不落库）',
          },
          scrubNote: { type: 'string' },
        },
      },
      render: (_args, value) => {
        const v = value as { ok?: boolean; level?: unknown; id?: unknown; scrubNote?: unknown }
        const note = typeof v.scrubNote === 'string' ? `（${v.scrubNote}）` : ''
        return [{ type: 'text' as const, text: v.ok ? `✅ 已更新（${String(v.level ?? '')} ${String(v.id ?? '').slice(0, 8)}）${note}。` : '更新失败：未找到该记忆。' }]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('write', exec)
      const parsed = args as { id?: unknown; content?: unknown; status?: unknown; importance?: unknown; goal?: unknown; project?: unknown; keywords?: unknown; path?: unknown }
      const id = typeof parsed.id === 'string' ? parsed.id.trim() : ''
      if (!id) throw new Error('memory_update: id 不能为空')
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_update: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const sessionId = sessionIdOf(exec)
      // 写路径必须歧义拒绝（#62）：findById 取首条 + 拿解析出的全 id 去 update，
      // 会绕过 db.update 内部的 LIKE 歧义守卫、静默改错条目。多命中 → 报错列候选。
      const matches = db.findByIdAll(id)
      if (matches.length > 1) {
        const list = matches
          .map((m) => `${m.level}:${m.row.id.slice(0, 8)} ${m.row.title || m.row.content.slice(0, 40)}`)
          .join('；')
        throw new Error(`memory_update: 短 id "${id}" 命中 ${matches.length} 条（${list}），请改用完整 id`)
      }
      const found = matches[0]
      if (!found) return { ok: false, id, level: '' }
      const patch: MemoryPatch = {}
      // 写入期凭据脱敏：update 也走同一道闸（改内容/目标/项目/关键词都要扫）。
      const updateHits: ScrubHit[] = []
      const scrubbedText = (v: string): string => {
        const r = scrubSecrets(v)
        updateHits.push(...r.hits)
        return r.text
      }
      if (typeof parsed.content === 'string' && parsed.content.trim()) patch.content = scrubbedText(parsed.content.trim())
      if (typeof parsed.status === 'string' && ['active', 'archived', 'stale'].includes(parsed.status)) patch.status = parsed.status as MemoryPatch['status']
      const importanceRaw = coerceNumber(parsed.importance)
      if (importanceRaw !== undefined) patch.importance = Math.round(importanceRaw)
      if (typeof parsed.goal === 'string' && parsed.goal.trim() && found.level === 'topic') patch.goal = scrubbedText(parsed.goal.trim())
      if (typeof parsed.project === 'string' && (found.level === 'project' || found.level === 'fact' || found.level === 'lesson' || found.level === 'rules' || found.level === 'topic')) {
        const cleared = parsed.project.trim() === ''
        patch.project = cleared ? null : scrubbedText(parsed.project.trim())
        // 锚定当前 project（命中检索限定"全局+当前项目"）；"全局"、清空归属、多项目（逗号分隔）不锚定。
        if (!cleared && !isGlobalProject(String(patch.project)) && !String(patch.project).includes(',')) setCurrentProject(workspace, sessionId ?? 'unknown', patch.project, dir)
      }
      {
        // 空数组 / 未提供 = 不更新（用户拍板：防 AI 幻觉"不想改关键词"却传 [] 把关键词全清空）；
        // 字符串形态经通道兜底归一后同样接受（issue #24）。
        const kw = normalizeKeywords(parsed.keywords)
        if (kw.length > 0) patch.keywords = kw.map((k) => scrubbedText(k))
      }
      // 分类路径：传空字符串=清成未分类；传了非空值=归一后覆盖。
      if (typeof parsed.path === 'string') patch.path = normalizePath(parsed.path)
      // 问句形态：传空字符串=清空；非空=按 remember 同一套规则归一。
      if (typeof parsed.ask === 'string') {
        const 句 = parsed.ask.split(/[\n；;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 3).join('\n').slice(0, 200)
        patch.ask = 句 || null
      }
      // 记忆时间戳 = 最后更新时间：db.update 内部自动刷新 updated_at（任何 update 都刷新）。
      // patch 为空（如只想传 keywords:[] 表达"不更新"）→ 视为调用成功、无字段变化。
      const ok = Object.keys(patch).length > 0 ? db.update(found.level, found.row.id, patch) : true
      if (ok && Object.keys(patch).length > 0) {
        // 改动历史（本地增强）：动作按 status 变更细分，其余算 update。
        const action = patch.status === 'archived' ? 'archive' : patch.status === 'stale' ? 'stale' : patch.status === 'active' ? 'restore' : 'update'
        // 覆盖 content 的改写，把旧正文一起留底（2026-12-07，别让改动不可逆）。
        db.logEdit(found.level, found.row.id, action, sessionId, patch.content != null ? found.row.content : null)
      }
      // 写痕迹（v0.23.0）：实际落库（patch 非空且 update 成功）才记——空 patch 无字段变化不算写。
      if (ok && Object.keys(patch).length > 0) markWritten(workspace, sessionId ?? 'unknown', [found.row.id], dir)
      const mergedHits = mergeHits(updateHits)
      return { ok, id: found.row.id, level: found.level, ...(mergedHits.length ? { scrubbed: mergedHits, scrubNote: scrubSummary(mergedHits) } : {}) }
    },
    presentCall(args: unknown): { card: 'generic'; title: string; kind: 'write' } {
      const parsed = args as { id?: unknown; status?: unknown }
      return { card: 'generic', title: `memory_update: ${String(parsed.id ?? '').slice(0, 8)}${parsed.status ? ` → ${String(parsed.status)}` : ''}`, kind: 'write' }
    },
  }
}

