/** neko-memory — 工具：tree。 */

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

export function treeTool(dir: string): ToolDefinition {
  return {
    name: 'memory_tree',
    description: '看记忆的分类树：有哪些枝、每条枝上有几条、还有多少条没分类。想按分类找东西时先看它，再用 memory_search 带 path 只搜那一支。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        includeArchived: { type: 'boolean', default: false, description: '是否把 archived（已删）的也算进计数，默认不算。' },
        path: { type: 'string', description: '只看某一支（前缀闭包，含子枝），例如「技术/DSH」。不传就是整棵树。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['total'],
        properties: {
          total: { type: 'number' },
          unclassified: { type: 'number' },
          newTops: { type: 'array', items: { type: 'string' } },
          text: { type: 'string', description: '树的可读渲染' },
        },
      },
      render: (_args, value) => {
        const v = value as { text?: unknown }
        return [{ type: 'text' as const, text: typeof v.text === 'string' ? v.text : '（空）' }]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('read', exec)
      const parsed = args as { includeArchived?: unknown; path?: unknown }
      const 只看 = normalizePath(typeof parsed.path === 'string' ? parsed.path : '') ?? undefined
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_tree: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const report = buildTree(db.pathStats(), { includeArchived: parsed.includeArchived === true, path: 只看 })
      const unclassified = Object.values(report.unclassified).reduce((s, v) => s + (v ?? 0), 0)
      return {
        total: report.total,
        unclassified,
        newTops: report.newTops,
        text: renderTree(report, 20, 只看),
      }
    },
    presentCall(): { card: 'generic'; title: string; kind: 'read' } {
      return { card: 'generic', title: 'memory_tree', kind: 'read' }
    },
  }
}

