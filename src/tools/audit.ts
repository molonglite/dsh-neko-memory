/** neko-memory — 工具：audit。 */

import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { isAbsolute, resolve } from 'node:path'
import { statSync } from 'node:fs'
import { findSimilar, looksLikeCorrection, search, tokenize, withLater, type RankedHit } from '../bm25.js'
import { getDb, getDreamWorkspace, globalProjectMarker, isGlobalProject, normalizePath, projectCovers, projectLabel, projectList, relativeTime, type Level, LEVELS, type MemoryPatch, type MemoryRow, type ProjectSubcategory, PROJECT_SUBCATEGORIES } from '../db.js'
import { auditMemories, buildTree, renderAudit, renderTree } from '../tree.js'
import type { MemoryDb } from '../store/memory-db.js'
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

/**
 * 到期归档（2026-12-05 主人拍板）：importance=1 的 fact/lesson，180 天没被注入过也没被搜到过
 * → 标 stale。为什么：遗忘曲线只扣分不搬走，候选池会一直涨，每轮检索都得多翻一遍。
 * 为什么是 stale 而不是删：stale 只是退出候选池，memory_search 传 status:all 还能翻回来。
 * ponytail: 阈值写死 180 天/importance=1，等候选池真到几千条再考虑按 level 分档。
 */
export function 归档过期(db: MemoryDb, 天 = 180): number {
  const 线 = Date.now() - 天 * 86400000
  let n = 0
  for (const level of ['fact', 'lesson'] as const) {
    let rows: MemoryRow[] = []
    try {
      rows = db.list(level, { status: 'active' })
    } catch {
      continue
    }
    for (const r of rows) {
      if ((r.importance ?? 1) > 1) continue
      const 最近 = Math.max(r.updated_at ?? 0, r.last_accessed_at ?? 0)
      if (最近 === 0 || 最近 >= 线) continue
      try {
        if (db.update(level, r.id, { status: 'stale' })) n++
      } catch {
        // 单条失败不影响其余
      }
    }
  }
  return n
}

export function auditTool(dir: string): ToolDefinition {
  return {
    name: 'memory_audit',
    description: '记忆分类体检（只读为主）：列出没分类的条目、层和枝明显对不上的、只挂顶层没细分的、关键词太少的；顺手把 importance=1 且 180 天没被想起的 fact/lesson 标成 stale（退出检索候选池，不是删除）。每天早上自动提醒一次，看到清单再逐条 memory_update 修。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['total'],
        properties: {
          total: { type: 'number' },
          unclassified: { type: 'number' },
          issueCount: { type: 'number' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => {
        const v = value as { text?: unknown }
        return [{ type: 'text' as const, text: typeof v.text === 'string' ? v.text : '（空）' }]
      },
    },
    async execute(_args: unknown, exec: ToolRunContext) {
      refuseOrThrow('read', exec)
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_audit: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const report = auditMemories(db)
      const 归档数 = 归档过期(db)
      return {
        total: report.total,
        unclassified: report.unclassified,
        issueCount: report.issues.length,
        text:
          renderAudit(report) +
          (归档数 > 0
            ? `\n\n——\n顺手归档了 ${归档数} 条：importance=1、180 天没被注入也没被搜到过的 fact/lesson，已标成 stale。不是删除，要翻回来用 memory_search 传 status:all。`
            : ''),
      }
    },
    presentCall(): { card: 'generic'; title: string; kind: 'read' } {
      return { card: 'generic', title: 'memory_audit', kind: 'read' }
    },
  }
}

// 会话日志解码缓存：按「文件路径 + mtime + size」记住，避免每次翻都重解 4000 多帧。
let 会话缓存: { 键: string; 行们: { seq: number; 谁: string; 文: string }[] } | null = null

