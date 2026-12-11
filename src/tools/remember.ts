/** neko-memory — 工具：remember。 */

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
import { 决定情绪, 情绪方向 } from '../emotion.js'
import { 搜块 } from '../chunks.js'
import { T, L, refuseOrThrow, describeArg, normalizeKeywords, coerceNumber, coerceBoolean, filterSearchable, workspaceOf, sessionIdOf, extractKeywords, similarity, DEDUP_THRESHOLD } from './shared.js'

export function rememberTool(dir: string): ToolDefinition {
  return {
    name: 'memory_remember',
    description: T('memory_remember.description'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['content', 'project', 'keywords', 'importance'],
      properties: {
        content: { type: 'string', description: T('memory_remember.param.content') },
        level: {
          type: 'string',
          enum: [...LEVELS],
          default: 'fact',
          description: T('memory_remember.param.level'),
        },
        project: { type: 'string', description: T('memory_remember.param.project') },
        subcategory: { type: 'string', enum: [...PROJECT_SUBCATEGORIES], description: T('memory_remember.param.subcategory') },
        goal: { type: 'string', description: T('memory_remember.param.goal') },
        importance: { type: 'integer', default: 1, description: T('memory_remember.param.importance') },
        corrected: { type: 'boolean', default: false, description: T('memory_remember.param.corrected') },
        keywords: { type: 'array', items: { type: 'string' }, description: T('memory_remember.param.keywords') },
        path: {
          type: 'string',
          description: '分类树路径，形如「聊天/QQ/私聊/<对方>」「技术/插件」。一条只挂一个，别为了好找复制几份；拿不准就留空（未分类）。可用 memory_tree 看现有树枝。',
        },
        ask: {
          type: 'string',
          description: '问句形态：这条记忆「人会怎么问」（1~3 句，换行分隔），例如「备份留几天」「哪个文件管插件加载」。用户提问多用疑问句的词，正文是陈述句，两边天然对不上；写了这一项，检索多一份索引。很短，不要复述整条。',
        },
        emotion: {
          type: 'object',
          additionalProperties: false,
          required: ['mood'],
          description: '这条记忆当时的心情（可选）。给了就按方向+强度存，"有点不开心" = {mood:"down",strength:1}，"比较不开心" = {mood:"down",strength:2}。不参与检索打分，只决定检索时同心情的条目排多前。也可以继续在正文末尾写〔心情：…〕，两种都认。',
          properties: {
            mood: { type: 'string', enum: [...情绪方向], description: '方向：calm 平静 / happy 开心 / curious 好奇 / focused 专注 / tired 累 / annoyed 烦 / down 低落 / lonely 想人 / soft 心软 / sulk 生闷气' },
            strength: { type: 'integer', minimum: 1, maximum: 3, default: 2, description: '深浅：1 有点、2 比较、3 特别' },
          },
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
          merged: { type: 'boolean' },
          keywords: { type: 'array', items: { type: 'string' }, description: T('memory_remember.out.keywords') },
          project: { type: 'string', description: T('memory_remember.out.project') },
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
          quoteWarning: { type: 'string', description: '引号核对：这条记忆里带引号的原话只在你自己说过的话里找到（不拦写入，但请确认不是主人的话）' },
        },
      },
      render: (_args, value) => {
        const v = value as { level?: unknown; merged?: unknown; id?: unknown; keywords?: unknown; project?: unknown; scrubNote?: unknown; quoteWarning?: unknown }
        const kw = Array.isArray(v.keywords) && v.keywords.length > 0 ? `关键词：${v.keywords.join(' / ')}。` : ''
        const proj = typeof v.project === 'string' ? `项目：${v.project}。` : ''
        const head = v.merged ? '✅ 已合并到已有条目' : '✅ 记忆已写入'
        const note = typeof v.scrubNote === 'string' ? `（${v.scrubNote}）` : ''
        const warn = typeof v.quoteWarning === 'string' ? `\n${v.quoteWarning}` : ''
        return [{
          type: 'text' as const,
          text: `${head}（${String(v.level ?? 'fact')}${typeof v.id === 'string' ? `，id=${v.id.slice(0, 8)}` : ''}）。${proj}${kw}${note}无需重复调用本工具。${warn}`,
        }]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('write', exec)
      const parsed = args as { content?: unknown; level?: unknown; project?: unknown; subcategory?: unknown; goal?: unknown; importance?: unknown; corrected?: unknown; keywords?: unknown; path?: unknown; ask?: unknown; emotion?: unknown }
      const rawContent = typeof parsed.content === 'string' ? parsed.content.trim() : ''
      // 写入期凭据脱敏（本地增强）：落库前把 sk-/ghp_/AKIA/私钥块/口令赋值换掉，
      // 其余照常记录。这里是**真闸门**，不是上游 privacy 那句 prompt 提示。
      const scrub = scrubSecrets(rawContent)
      const content = scrub.text
      // 四必填：缺失逐个报错并引导重填（用户拍板 2026-08-19）。
      if (rawContent.length === 0) throw new Error(L('remember.error.content'))
      const projectRaw = typeof parsed.project === 'string' && parsed.project.trim() ? parsed.project.trim() : null
      const project = projectRaw === null ? null : scrubSecrets(projectRaw).text
      if (project === null) throw new Error(L('remember.error.project', { global: globalProjectMarker() }))
      const keywords = normalizeKeywords(parsed.keywords).map((k) => scrubSecrets(k).text)
      if (keywords.length === 0) {
        // 区分「压根没传」与「传了但解析不出任何关键词」（issue #24）：旧实现两者都
        // 报「必填」，用户明明带了 8-13 个关键词却被告知没填，排查方向被带偏。
        const missing = parsed.keywords === undefined || parsed.keywords === null
          || (typeof parsed.keywords === 'string' && parsed.keywords.trim() === '')
          || (Array.isArray(parsed.keywords) && parsed.keywords.length === 0)
        throw new Error(missing
          ? L('remember.error.keywords')
          : L('remember.error.keywordsEmpty', { received: describeArg(parsed.keywords) }))
      }
      const importanceRaw = coerceNumber(parsed.importance)
      if (importanceRaw === undefined) throw new Error(L('remember.error.importance'))
      const level: Level = typeof parsed.level === 'string' && (LEVELS as readonly string[]).includes(parsed.level)
        ? (parsed.level as Level)
        : 'fact'
      const importance = Math.round(importanceRaw)
      const subcategory =
        level === 'project' && typeof parsed.subcategory === 'string' && (PROJECT_SUBCATEGORIES as readonly string[]).includes(parsed.subcategory)
          ? (parsed.subcategory as ProjectSubcategory)
          : null
      const goalRaw = typeof parsed.goal === 'string' && parsed.goal.trim() ? parsed.goal.trim() : null
      const goalScrub = goalRaw === null ? null : scrubSecrets(goalRaw)
      const goal = goalScrub === null ? null : goalScrub.text
      const corrected = coerceBoolean(parsed.corrected) ? 1 : 0
      const path = normalizePath(parsed.path)
      // 问句形态（2026-11-23）：最多三句、压空白、总长截 200 字；空→null。
      const ask = typeof parsed.ask === 'string'
        ? parsed.ask.split(/[\n；;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 3).join('\n').slice(0, 200) || null
        : null
      // 命中统计合并（content/project/keyword/goal 都算），返回给模型看遮了几处。
      const scrubHits: ScrubHit[] = mergeHits([...scrub.hits, ...(goalScrub?.hits ?? [])])
      // 引号核对（2026-11-24，借 BV1hQsg6yET4 第一道关）：content 里带引号的原话，回 src
      // 那场会话里查是谁说的；只在「我」那边出现、主人没说过 → 给一条警告，不拦写入。
      const 引号 = 核对引号(content)
      // 心情索引（2026-12-10）：显式给了 emotion 就按方向+强度存（`down:2`），
      // 没给才回退到正文末尾抽〔心情：…〕。结构化之后，程度不用再从句子猜。
      const emotion = 决定情绪(parsed.emotion, content)
      const quoteWarning = 引号.疑点.length
        ? `⚠️ 引号里这句只在你自己说过的话里找到，确认不是主人说的：${引号.疑点.map((q) => `「${q.句.slice(0, 40)}${q.句.length > 40 ? '…' : ''}」`).join('、')}`
        : undefined

      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_remember: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const source_session = sessionIdOf(exec)
      // 锚定当前 project：带 project 参数的 memory 调用更新会话状态（命中检索用它）；"全局"与多项目（逗号分隔）不锚定。
      if (project && !isGlobalProject(project) && !project.includes(',')) setCurrentProject(workspace, source_session ?? 'unknown', project, dir)

      // 去重：同 level 找相似条目 → 合并更新
      const existing = db.list(level)
      let merged: MemoryRow | undefined
      for (const r of existing) {
        if (similarity(r.content, content) >= DEDUP_THRESHOLD) {
          merged = r
          break
        }
      }
      if (merged) {
        const patch: MemoryPatch = {
          content,
          importance: Math.max(merged.importance, importance),
        }
        if (project && (level === 'project' || level === 'fact' || level === 'lesson' || level === 'topic' || level === 'rules')) patch.project = project
        if (subcategory && level === 'project') patch.subcategory = subcategory
        if (goal && level === 'topic') patch.goal = goal
        if (level === 'lesson' && corrected) patch.corrected = 1
        if (path) patch.path = path
        if (ask) patch.ask = ask
        patch.emotion = emotion // 正文换了，心情索引跟着换（没写心情就是 null）
        patch.keywords = keywords // 显式关键词才覆盖合并目标（能走到这里说明关键词非空）
        db.update(level, merged.id, patch)
        db.logEdit(level, merged.id, 'merge', source_session, merged.content)
        // 写痕迹（v0.23.0）：合并落库也记入 written——压缩重注入第三块回放本会话写过的记忆。
        markWritten(workspace, source_session ?? 'unknown', [merged.id], dir)
        // 读回合并后的实际存储结果（关键词等），让模型知道最终落库形态。
        const after = db.findById(merged.id)?.row
        return {
          ok: true,
          id: merged.id,
          level,
          merged: true,
          keywords: after?.keywords ?? merged.keywords,
          ...(after?.project ? { project: after.project } : {}),
          ...(scrubHits.length ? { scrubbed: scrubHits, scrubNote: scrubSummary(scrubHits) } : {}),
          ...(quoteWarning ? { quoteWarning } : {}),
        }
      }

      // 到期日：内容里写了「后天/月底前/10月3号」这类说法时，记下它指的是哪一天。
      // 到那天，检索会把它单独追加在结果后面（不抢名次），提醒「今天到点」。
      const 到期 = 抽到期日(content, Date.now())
      const row = db.insert({
        level,
        content,
        project,
        subcategory,
        goal,
        importance,
        corrected,
        keywords,
        source_session,
        path,
        due_at: 到期.length ? 到期[0].at : null,
        ask,
        emotion,
      })
      db.logEdit(level, row.id, 'remember', source_session)
      // 写痕迹（v0.23.0）：新建落库记入 written——压缩重注入第三块回放本会话写过的记忆。
      markWritten(workspace, source_session ?? 'unknown', [row.id], dir)
      return {
        ok: true,
        id: row.id,
        level,
        merged: false,
        keywords: row.keywords,
        ...(row.project ? { project: row.project } : {}),
        ...(scrubHits.length ? { scrubbed: scrubHits, scrubNote: scrubSummary(scrubHits) } : {}),
          ...(quoteWarning ? { quoteWarning } : {}),
      }
    },
    presentCall(args: unknown): { card: 'generic'; title: string; kind: 'write' } {
      const parsed = args as { content?: unknown }
      const preview = typeof parsed.content === 'string' ? parsed.content.slice(0, 40) : ''
      return { card: 'generic', title: `memory_remember: ${preview}`, kind: 'write' }
    },
  }
}

