/** neko-memory — 工具：recall。 */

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

/** 会话日志解码缓存：按「文件路径 + mtime + size」记住，避免每次翻都重解上万帧。 */
let 会话缓存: { 键: string; 行们: { seq: number; 谁: string; 文: string }[] } | null = null

export function recallTool(): ToolDefinition {
  return {
    name: 'memory_recall',
    description:
      '翻这一场会话的原文（不是记忆库）：给几个关键词，在最近被写过的会话日志里找命中句，返回带轮次的短片段（命中句前后各一句，最多 3 段、总长不超过 800 字）。上下文被压缩掉、想不起当初原话/细节时用它；记忆库里的存的是结论，这里是逐字原话。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: '要找的词或短句（用你记得的实词，别用「嗯」「这样」这类空词）' },
        k: { type: 'number', description: '要几段，默认 3，最大 5' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['found'],
        properties: {
          found: { type: 'boolean' },
          segments: { type: 'number' },
          chars: { type: 'number' },
          file: { type: 'string' },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => {
        const v = value as { text?: unknown }
        return [{ type: 'text' as const, text: typeof v.text === 'string' ? v.text : '（空）' }]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('read', exec)
      const a = (args ?? {}) as { query?: unknown; k?: unknown }
      const query = typeof a.query === 'string' ? a.query.trim() : ''
      if (!query) throw new Error('memory_recall: 要给 query')
      const k = Math.max(1, Math.min(5, Number(a.k ?? 3) || 3))
      const 文件 = 找最近的会话()
      if (!文件) {
        return { found: false, segments: 0, chars: 0, text: '找不到这一场会话的日志文件（sessions/*/*/session.v4.jsonl.zstd）。' }
      }
      let 键 = 文件
      try {
        const st = statSync(文件)
        键 = `${文件}|${st.mtimeMs}|${st.size}`
      } catch {
        // 拿不到 stat 就用路径当键（下次重解）
      }
      if (!会话缓存 || 会话缓存.键 !== 键) {
        会话缓存 = { 键, 行们: 抽行(解会话日志(文件)) }
      }
      const 命中 = 检索原文(会话缓存.行们, query, k)
      if (!命中.length) {
        return { found: false, segments: 0, chars: 0, file: 文件, text: `会话原文里没找到「${query}」。` }
      }
      const 文本 = 渲染原文(会话缓存.行们, 命中, 800)
      const 头 = `会话原文（共 ${会话缓存.行们.length} 句，命中 ${命中.length} 段）：`
      return { found: true, segments: 命中.length, chars: 文本.length, file: 文件, text: `${头}\n${文本}` }
    },
    presentCall(): { card: 'generic'; title: string; kind: 'read' } {
      return { card: 'generic', title: 'memory_recall', kind: 'read' }
    },
  }
}

