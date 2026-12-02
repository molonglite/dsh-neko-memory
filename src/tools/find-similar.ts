/** neko-memory — 工具：findSimilar。 */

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

export function findSimilarTool(dir: string): ToolDefinition {
  return {
    name: 'memory_find_similar',
    description: T('memory_find_similar.description'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: T('memory_find_similar.param.id') },
        k: { type: 'integer', minimum: 1, maximum: 20, default: 5, description: T('memory_find_similar.param.k') },
        content_max: { type: 'integer', minimum: 0, maximum: 5000, default: 200, description: T('memory_find_similar.param.content_max') },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['hits'],
        properties: {
          hits: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'level', 'similarity'],
              properties: {
                id: { type: 'string' },
                level: { type: 'string' },
                title: { type: 'string' },
                content: { type: 'string' },
                similarity: { type: 'number', description: T('memory_find_similar.out.hits.similarity') },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const v = value as { hits?: Array<{ id?: string; level?: string; title?: string; content?: string; similarity?: number }> }
        return (v.hits ?? []).map((h) => ({
          type: 'text' as const,
          text: `[${String(h.level ?? '')} ${String(h.id ?? '').slice(0, 12)}] 相似度 ${Number(h.similarity ?? 0).toFixed(3)} ${String(h.title ?? '')} ${String(h.content ?? '').slice(0, 80)}`,
        }))
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('read', exec)
      const parsed = args as { id?: unknown; k?: unknown; content_max?: unknown }
      const id = typeof parsed.id === 'string' ? parsed.id.trim() : ''
      if (!id) throw new Error('memory_find_similar: id 不能为空')
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_find_similar: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const found = db.findById(id)
      if (!found) throw new Error(`memory_find_similar: 未找到记忆 ${id.slice(0, 12)}`)
      const sessionId = sessionIdOf(exec)
      const seen = readSeen(workspace, sessionId ?? 'unknown', dir)
      const kRaw = coerceNumber(parsed.k)
      const k = kRaw !== undefined ? Math.max(1, Math.min(20, Math.round(kRaw))) : 5
      const cmRaw = coerceNumber(parsed.content_max)
      const contentMax = cmRaw !== undefined ? Math.max(0, Math.min(5000, Math.round(cmRaw))) : 200

      const rows = LEVELS.flatMap((lv) => (lv === 'soul' || lv === 'user' ? [] : db.listSearchable(lv)))
      const candidates = rows.filter((r) => r.id !== found.row.id && !seen.has(r.id) && r.source_session !== sessionId)
      const docs = candidates.map((r) => ({
        id: r.id,
        level: r.level,
        title: r.title,
        content: r.content,
        keywords: r.keywords,
        importance: r.importance,
        created_at: r.created_at,
        updated_at: r.updated_at,
      }))
      const hits = findSimilar(found.row.content, docs, k)
      markSearched(workspace, sessionId ?? 'unknown', hits.map((h) => h.id), dir)
      return {
        hits: hits.map((h) => ({
          id: h.id,
          level: h.level,
          title: h.title ?? '',
          content: contentMax > 0 ? h.content.slice(0, contentMax) : h.content,
          similarity: h.similarity,
        })),
      }
    },
    presentCall(args: unknown): { card: 'generic'; title: string; kind: 'read' } {
      const parsed = args as { id?: unknown }
      return { card: 'generic', title: `memory_find_similar: ${String(parsed.id ?? '').slice(0, 12)}`, kind: 'read' }
    },
  }
}

