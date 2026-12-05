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
import { 衰减年龄, 遗忘权重 } from '../search/score.js'

/**
 * 到期归档（2026-12-05 主人拍板「按衰减到最低才归档」）：fact/lesson 的遗忘权重
 *  低于阈值（默认 0.3）→ 标 stale。权重用真曲线 `遗忘权重`（半衰期 42/67/107 天，
 *  按 importance 伸缩），年龄取「最后更新」与「最后被想起」里更近的那个——被想起过就
 *  重新衰老。importance>=4 的红线条目不自动归档。
 * 为什么是 stale 而不是删：stale 只是退出候选池，memory_search 传 status:all 还能翻回来。
 * ponytail: 阈值写死 0.3，等候选池真到几千条再考虑按 level 分档。
 */
export function 归档过期(db: MemoryDb, 遗忘线 = 0.3): number {
  const now = Date.now()
  let n = 0
  for (const level of ['fact', 'lesson'] as const) {
    let rows: MemoryRow[] = []
    try {
      rows = db.list(level, { status: 'active' })
    } catch {
      continue
    }
    for (const r of rows) {
      const imp = r.importance ?? 1
      if (imp >= 4) continue
      const age = 衰减年龄(now, r)
      if (age <= 0) continue
      if (遗忘权重(age, imp) >= 遗忘线) continue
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
    description: '记忆分类体检（只读为主）：列出没分类的条目、层和枝明显对不上的、只挂顶层没细分的、关键词太少的；顺手把遗忘权重跌到 0.3 以下的 fact/lesson 标成 stale（退出检索候选池，不是删除；importance>=4 不动）。每天早上自动提醒一次，看到清单再逐条 memory_update 修。',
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
            ? `\n\n——\n顺手归档了 ${归档数} 条：遗忘权重跌到 0.3 以下的 fact/lesson（importance>=4 不动）已标成 stale。不是删除，要翻回来用 memory_search 传 status:all。`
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

