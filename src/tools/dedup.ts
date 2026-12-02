/** neko-memory — 工具：dedup。 */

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

/**
 * memory_dedup：整库查重 + 合并（默认只报告，`.neko-memory` 干活的那一半交给人确认）。
 *
 * 为什么要有：`memory_remember` 有自动合并，但只对「刚刚写入的那一条」生效——历史上的
 * 重复（同一次经验在不同会话各记一遍）没人管，越积越多，检索时互相抢位。
 *
 * 判定：同 level 内两两算 bigram 余弦（和 memory_find_similar 同一套），≥ 阈值算一组。
 * 合并：留「更晚更新」的那条当主条，关键词取并集、importance 取大，另一条标 archived
 * （内容不动、只标状态，翻回去还能看到原文），并在改动史里记 merge。
 */
export function dedupTool(dir: string): ToolDefinition {
  return {
    name: 'memory_dedup',
    description: '给整个记忆库查重：把内容高度相似的条目分组列出来，确认后合并（留新的、旧条标 archived、关键词取并集）。默认只报告不动手，apply=true 才真的合并。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        apply: { type: 'boolean', default: false, description: '默认 false 只报告；true 才真的合并归档。' },
        threshold: { type: 'number', description: '相似度阈值（0.5~1），默认 0.92。调低会多报，调高更保守。' },
        level: { type: 'string', description: '只查某一层（fact/lesson/topic/rules/project），不填查全部。' },
        limit: { type: 'integer', description: '最多报几组，默认 30。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['groups', 'applied'],
        properties: {
          applied: { type: 'boolean' },
          scanned: { type: 'integer' },
          groups: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['level', 'keep', 'drop', 'similarity'],
              properties: {
                level: { type: 'string' },
                keep: { type: 'string' },
                drop: { type: 'string' },
                similarity: { type: 'number' },
                keepText: { type: 'string' },
                dropText: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const v = value as { applied?: boolean; scanned?: number; groups?: Array<{ level?: string; keep?: string; drop?: string; similarity?: number; keepText?: string; dropText?: string }> }
        const groups = v.groups ?? []
        if (groups.length === 0) return [{ type: 'text' as const, text: `没有到期要合并的重复（扫了 ${v.scanned ?? 0} 条）。` }]
        const head = v.applied ? `已合并 ${groups.length} 组（旧条标 archived）：` : `发现 ${groups.length} 组疑似重复（还没动，确认后加 apply=true）：`
        return [
          { type: 'text' as const, text: head },
          ...groups.map((g) => ({
            type: 'text' as const,
            text: `[${String(g.level ?? '')}] 相似 ${Number(g.similarity ?? 0).toFixed(3)}\n  留 ${String(g.keep ?? '').slice(0, 8)}：${String(g.keepText ?? '').slice(0, 70)}\n  并 ${String(g.drop ?? '').slice(0, 8)}：${String(g.dropText ?? '').slice(0, 70)}`,
          })),
        ]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('write', exec)
      const parsed = args as { apply?: unknown; threshold?: unknown; level?: unknown; limit?: unknown }
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_dedup: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const sessionId = sessionIdOf(exec)

      const thRaw = coerceNumber(parsed.threshold)
      const threshold = thRaw !== undefined ? Math.max(0.5, Math.min(1, thRaw)) : 0.92
      const limRaw = coerceNumber(parsed.limit)
      const limit = limRaw !== undefined ? Math.max(1, Math.min(200, Math.round(limRaw))) : 30
      const only = typeof parsed.level === 'string' ? parsed.level.trim() : ''
      const apply = parsed.apply === true

      const levels = (only ? [only] : [...LEVELS]) as Level[]
      const groups: Array<{ level: string; keep: string; drop: string; similarity: number; keepText: string; dropText: string }> = []
      let scanned = 0
      const used = new Set<string>()

      for (const lv of levels) {
        let rows: MemoryRow[]
        try {
          rows = db.listSearchable(lv)
        } catch {
          continue
        }
        scanned += rows.length
        for (let i = 0; i < rows.length && groups.length < limit; i++) {
          const a = rows[i]
          if (!a || used.has(a.id)) continue
          const rest = rows.slice(i + 1).filter((b) => !used.has(b.id))
          if (rest.length === 0) continue
          const docs = rest.map((r) => ({
            id: r.id,
            level: r.level,
            title: r.title,
            content: r.content,
            keywords: r.keywords,
            importance: r.importance,
            created_at: r.created_at,
            updated_at: r.updated_at,
          }))
          const hit = findSimilar(a.content, docs, 1)[0]
          if (!hit || hit.similarity < threshold) continue
          // 留更晚更新的那条（同为「最新状态优先」原则）；时间一样就留内容更长的那条。
          const b = rest.find((r) => r.id === hit.id)
          if (!b) continue
          const keepA = a.updated_at > b.updated_at || (a.updated_at === b.updated_at && a.content.length >= b.content.length)
          const keep = keepA ? a : b
          const drop = keepA ? b : a
          used.add(keep.id)
          used.add(drop.id)
          groups.push({
            level: String(lv),
            keep: keep.id,
            drop: drop.id,
            similarity: hit.similarity,
            keepText: keep.content,
            dropText: drop.content,
          })
          if (apply) {
            try {
              const kw = [...new Set([...(keep.keywords ?? []), ...(drop.keywords ?? [])])]
              db.update(lv, keep.id, {
                keywords: kw,
                importance: Math.max(keep.importance ?? 1, drop.importance ?? 1),
              })
              db.logEdit(lv, keep.id, 'merge', sessionId)
              db.update(lv, drop.id, { status: 'archived' })
              db.logEdit(lv, drop.id, 'archive', sessionId)
              markWritten(workspace, sessionId ?? 'unknown', [keep.id], dir)
            } catch {
              /* 单组失败不影响其余 */
            }
          }
        }
      }
      return { applied: apply, scanned, groups }
    },
    presentCall(args: unknown): { card: 'generic'; title: string; kind: 'write' } {
      const parsed = args as { apply?: unknown }
      return { card: 'generic', title: parsed.apply === true ? 'memory_dedup: 合并重复' : 'memory_dedup: 查重（只报告）', kind: 'write' }
    },
  }
}

